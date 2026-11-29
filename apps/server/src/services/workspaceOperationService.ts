import { randomUUID } from 'node:crypto';
import type { Kysely } from 'kysely';
import { isSeatType } from '@team-manager/shared';
import type {
  AccountWorkspaceInvitationAcceptanceResult,
  AccountWorkspaceJoinRequestResult,
  AdminPortalSessionCheckResult,
  EditableMemberRole,
  PromotionLookupView,
  SeatType,
  WorkspaceMemberRemovalResult,
  WorkspacePromotionApplyResultView,
  WorkspacePromotionPreviewView,
  WorkspacePromotionSubscriptionView,
  WorkspaceSeatAdjustPreviewView,
  WorkspaceSeatAdjustUpdateResultView,
  WorkspaceSeatAmountBreakdownView,
  WorkspaceSeatRecurringSummaryView,
  WorkspaceSettingMutationInput
} from '@team-manager/shared';
import {
  AdminPortalApi,
  AdminPortalApiError,
  type AdminPortalBillingBundle,
  type AdminPortalBillingOverviewResponse,
  type AdminPortalBillingScheduleResponse,
  type AdminPortalBillingSubscriptionResponse,
  type AdminPortalSeatPreviewResponse,
  type AdminPortalSeatRecurringSummary
} from '../adminPortalApi.js';
import type {
  ChatGptAccountCheckEntry,
  ChatGptMemberRemovalResponse,
  ChatGptPromotionEligibilityResponse,
  ChatGptPromotionMetadataResponse,
  ChatGptSubscriptionResponse
} from '../chatgptApi.js';
import type { Database } from '../database/schema.js';
import { ChatGptApi } from '../chatgptApi.js';
import {
  fetchChatGptWebAccessTokenFromSessionToken,
  fetchWorkspaceExchangeSessionFromSessionToken
} from '../chatgptWebSession.js';
import { AccountOperationalRepository } from '../repositories/accountOperationalRepository.js';
import { BillingRepository } from '../repositories/billingRepository.js';
import { SessionRepository } from '../repositories/sessionRepository.js';
import { WorkspaceRepository } from '../repositories/workspaceRepository.js';
import { normalizeEmail } from '../domain/identity.js';
import { fixedSeatCapacity, subscriptionSeatsInUse } from '../domain/fixedSeat.js';
import { ServiceError, asServiceError } from '../serviceError.js';
import type { Transport } from '../transport.js';
import { WorkspaceService } from './workspaceService.js';
import { ActivityLogRepository } from '../repositories/activityLogRepository.js';
import { normalizeWorkspaceMemberUserId, normalizeWorkspacePlan, normalizeWorkspaceRole } from '../domain/workspace.js';
import { promotionLookupView, promotionMetadataView } from '../domain/promotion.js';

export class WorkspaceOperationService {
  readonly #workspaces: WorkspaceRepository;
  readonly #billing: BillingRepository;
  readonly #activity: ActivityLogRepository;
  constructor(
    private readonly db: Kysely<Database>,
    private readonly views: WorkspaceService,
    private readonly sessions: SessionRepository,
    private readonly operational: AccountOperationalRepository,
    private readonly transport: Transport
  ) {
    this.#workspaces = new WorkspaceRepository(db);
    this.#billing = new BillingRepository(db);
    this.#activity = new ActivityLogRepository(db);
  }

  async syncAccountRelationships(accountId: string) {
    try {
      const account = await this.db.selectFrom('accounts').select(['id', 'email', 'normalized_email'])
        .where('id', '=', accountId).executeTakeFirst();
      if (!account) throw new ServiceError(404, '账号不存在');
      const access = await this.personalAccessContext(accountId);

      const api = new ChatGptApi({
        accountId: access.remoteAccountId,
        accessToken: access.accessToken,
        proxy: access.proxy,
        refreshWebAccessToken: access.refreshWebAccessToken
      }, this.transport);
      const observedAt = new Date();
      const visibleWorkspaces = (await api.checkAccounts()).filter((item) =>
        item.structure === 'workspace' && item.canAccessWithSession !== false
      );

      return await this.db.transaction().execute(async (trx) => {
        const workspaces = new WorkspaceRepository(trx);
        const existing = await trx.selectFrom('workspace_memberships')
          .selectAll().where('account_id', '=', accountId).where('status', '=', 'active').execute();
        const existingByWorkspace = new Map(existing.map((item) => [item.workspace_id, item]));
        const seen = new Set<string>();

        for (const item of visibleWorkspaces) {
          const knownWorkspace = await workspaces.findByExternalId(item.accountId);
          const memberUserId = normalizeWorkspaceMemberUserId(item.accountUserId, item.accountId);
          const workspace = await workspaces.upsert({
            externalId: item.accountId,
            name: item.workspaceName ?? knownWorkspace?.name ?? null,
            status: 'active',
            // accounts/check 返回的是当前账号在该 Workspace 中的上下文，
            // 不是 Workspace 订阅类型；Workspace 套餐由 subscription 刷新维护。
            rawPlanCode: knownWorkspace?.raw_plan_code ?? null,
            normalizedPlan: normalizeWorkspacePlan(knownWorkspace?.normalized_plan),
            nextRenewalAt: item.nextRenewalOn ?? knownWorkspace?.next_renewal_at ?? null
          });
          seen.add(workspace.id);
          const current = existingByWorkspace.get(workspace.id);
          if (current) {
            await trx.updateTable('workspace_memberships').set({
              email: account.email,
              normalized_email: account.normalized_email,
              ...(memberUserId ? { remote_user_id: memberUserId } : {}),
              raw_role: item.role ?? current.raw_role,
              normalized_role: item.role ? normalizeWorkspaceRole(item.role) : current.normalized_role,
              observed_at: observedAt,
              source: 'chatgpt_accounts_check'
            }).where('id', '=', current.id).execute();
          } else {
            await workspaces.upsertMembership({
              workspaceId: workspace.id,
              accountId,
              remoteUserId: memberUserId ?? null,
              email: account.email,
              rawRole: item.role ?? null,
              normalizedRole: normalizeWorkspaceRole(item.role),
              observedAt,
              source: 'chatgpt_accounts_check'
            });
          }
        }

        const removed = existing.filter((item) => !seen.has(item.workspace_id));
        if (removed.length) {
          await trx.updateTable('workspace_memberships').set({ status: 'removed', observed_at: observedAt })
            .where('id', 'in', removed.map((item) => item.id)).execute();
        }

        const disabledCredentialCount = removed.length
          ? Number((await trx.updateTable('workspace_credentials').set({
              status: 'disabled',
              disabled_at: observedAt
            }).where('account_id', '=', accountId).where('status', '=', 'active')
              .where('workspace_id', 'in', removed.map((item) => item.workspace_id))
              .executeTakeFirst()).numUpdatedRows)
          : 0;

        await new ActivityLogRepository(trx).log({
          accountId,
          kind: 'account_workspace_relationships_refreshed',
          payload: {
            activeCount: seen.size,
            removedCount: removed.length,
            disabledCredentialCount
          }
        });
        return {
          observedAt: observedAt.toISOString(),
          activeCount: seen.size,
          removedCount: removed.length,
          disabledCredentialCount
        };
      });
    } catch (error) {
      throw asServiceError(error);
    }
  }

  async requestWorkspaceJoin(
    accountId: string,
    workspaceExternalId: string
  ): Promise<AccountWorkspaceJoinRequestResult> {
    const result = await this.performWorkspaceInvitationAction(accountId, workspaceExternalId, 'request');
    return {
      workspaceExternalId: result.workspaceExternalId,
      status: result.activeRelationship ? 'joined' : 'requested',
      synchronized: result.synchronized,
      ...(result.synchronizationError ? { synchronizationError: result.synchronizationError } : {})
    };
  }

  async acceptWorkspaceInvitation(
    accountId: string,
    workspaceExternalId: string
  ): Promise<AccountWorkspaceInvitationAcceptanceResult> {
    const result = await this.performWorkspaceInvitationAction(accountId, workspaceExternalId, 'accept');
    return {
      workspaceExternalId: result.workspaceExternalId,
      status: result.activeRelationship ? 'joined' : 'accepted',
      synchronized: result.synchronized,
      ...(result.synchronizationError ? { synchronizationError: result.synchronizationError } : {})
    };
  }

  private async performWorkspaceInvitationAction(
    accountId: string,
    workspaceExternalId: string,
    action: 'request' | 'accept'
  ): Promise<{
    workspaceExternalId: string;
    activeRelationship: boolean;
    synchronized: boolean;
    synchronizationError?: string;
  }> {
    try {
      const target = normalizeWorkspaceExternalId(workspaceExternalId);
      const access = await this.personalAccessContext(accountId);
      const api = new ChatGptApi({
        accountId: target,
        accessToken: access.accessToken,
        proxy: access.proxy,
        refreshWebAccessToken: access.refreshWebAccessToken
      }, this.transport);
      if (action === 'request') await api.requestWorkspaceInvite();
      else await api.acceptWorkspaceInvite();
      await this.#activity.log({
        accountId,
        kind: action === 'request'
          ? 'account_workspace_join_requested'
          : 'account_workspace_invitation_accepted',
        payload: { workspaceExternalId: target }
      });

      let synchronized = false;
      let synchronizationError: string | undefined;
      try {
        await this.syncAccountRelationships(accountId);
        synchronized = true;
      } catch (error) {
        synchronizationError = asServiceError(error).message;
      }
      const activeRelationship = await this.db.selectFrom('workspace_memberships as membership')
        .innerJoin('workspaces as workspace', 'workspace.id', 'membership.workspace_id')
        .select('membership.id')
        .where('membership.account_id', '=', accountId)
        .where('membership.status', '=', 'active')
        .where('workspace.external_id', '=', target)
        .executeTakeFirst();
      return {
        workspaceExternalId: target,
        activeRelationship: Boolean(activeRelationship),
        synchronized,
        ...(synchronizationError ? { synchronizationError } : {})
      };
    } catch (error) {
      throw asServiceError(error);
    }
  }

  async refreshManageableBillingForAccount(accountId: string): Promise<number> {
    const rows = await this.db.selectFrom('workspace_memberships as membership')
      .innerJoin('workspaces as workspace', 'workspace.id', 'membership.workspace_id')
      .select('workspace.id')
      .where('membership.account_id', '=', accountId)
      .where('membership.status', '=', 'active')
      .where('membership.normalized_role', 'in', ['owner', 'admin'])
      .where('workspace.status', '=', 'active')
      .execute();
    for (const row of rows) await this.refreshBilling(row.id, accountId);
    return rows.length;
  }

  async removeAccountWorkspaceExitRecord(accountId: string, workspaceId: string) {
    try {
      return await this.db.transaction().execute(async (trx) => {
        const account = await trx.selectFrom('accounts').select(['id', 'email'])
          .where('id', '=', accountId).executeTakeFirst();
        if (!account) throw new ServiceError(404, '账号不存在');
        const workspace = await trx.selectFrom('workspaces').select(['id', 'external_id', 'name'])
          .where('id', '=', workspaceId).forUpdate().executeTakeFirst();
        if (!workspace) throw new ServiceError(404, 'Workspace 不存在');

        const activeRelationship = await trx.selectFrom('workspace_memberships').select('id')
          .where('workspace_id', '=', workspaceId).where('account_id', '=', accountId)
          .where('status', '=', 'active').executeTakeFirst();
        if (activeRelationship) throw new ServiceError(409, '账号仍有活动 Workspace 关系，不能删除退出记录');

        const removedRelationships = await trx.selectFrom('workspace_memberships').select('id')
          .where('workspace_id', '=', workspaceId).where('account_id', '=', accountId)
          .where('status', '=', 'removed').execute();
        if (removedRelationships.length === 0) throw new ServiceError(404, '已退出 Workspace 记录不存在');

        await trx.deleteFrom('workspace_memberships')
          .where('id', 'in', removedRelationships.map((item) => item.id)).execute();
        await new ActivityLogRepository(trx).log({
          accountId,
          workspaceId,
          kind: 'account_workspace_exit_record_removed',
          payload: {
            email: account.email,
            externalId: workspace.external_id,
            name: workspace.name,
            deletedMembershipCount: removedRelationships.length
          }
        });
        return { deleted: true as const, deletedMembershipCount: removedRelationships.length };
      });
    } catch (error) {
      throw asServiceError(error);
    }
  }

  async refreshMembers(workspaceId: string, executorAccountId: string) {
    await this.syncMembers(workspaceId, executorAccountId);
    return this.views.detailForAccount(workspaceId, executorAccountId);
  }

  private async syncMembers(workspaceId: string, executorAccountId: string) {
    const { api } = await this.context(workspaceId, executorAccountId, { requireManageable: false });
    const members = await api.listMembers();
    const observedAt = new Date();
    const existing = await this.db.selectFrom('workspace_memberships').selectAll().where('workspace_id', '=', workspaceId).execute();
    const seen = new Set<string>();
    for (const member of members) {
      const email = normalizeEmail(member.email ?? '');
      const account = email ? await this.db.selectFrom('accounts').select('id').where('normalized_email', '=', email).executeTakeFirst() : undefined;
      const row = await this.#workspaces.upsertMembership({
        workspaceId, accountId: account?.id ?? null, remoteUserId: member.userId,
        email: member.email, displayName: member.remoteName, rawRole: member.role,
        normalizedRole: normalizeRole(member.role), seatType: member.seat,
        status: 'active', observedAt, source: 'upstream_refresh'
      });
      seen.add(row.id);
    }
    for (const row of existing.filter((item) => item.status === 'active' && !seen.has(item.id))) {
      await this.db.updateTable('workspace_memberships').set({ status: 'removed', observed_at: observedAt })
        .where('id', '=', row.id).execute();
    }
    await this.reconcileCredentials(workspaceId);
  }

  async refreshInvitations(workspaceId: string, executorAccountId: string) {
    const { api } = await this.context(workspaceId, executorAccountId, { requireManageable: false });
    const invitations = await api.listPendingInvites();
    const observedAt = new Date();
    const seenEmails = new Set<string>();
    for (const invitation of invitations) {
      const email = normalizeEmail(invitation.email);
      seenEmails.add(email);
      const account = await this.db.selectFrom('accounts').select('id').where('normalized_email', '=', email).executeTakeFirst();
      await this.db.insertInto('workspace_invitations').values({
        workspace_id: workspaceId, account_id: account?.id ?? null,
        remote_invitation_id: invitation.inviteId, email: invitation.email, normalized_email: email,
        raw_role: invitation.role, normalized_role: normalizeRole(invitation.role), seat_type: invitation.seat,
        status: 'pending', invited_at: invitation.createdTime || null, observed_at: observedAt
      }).onConflict((oc) => oc.columns(['workspace_id', 'normalized_email']).where('status', '=', 'pending').doUpdateSet({
        account_id: account?.id ?? null, remote_invitation_id: invitation.inviteId,
        raw_role: invitation.role, normalized_role: normalizeRole(invitation.role), seat_type: invitation.seat,
        observed_at: observedAt
      })).execute();
    }
    const pending = await this.db.selectFrom('workspace_invitations').selectAll()
      .where('workspace_id', '=', workspaceId).where('status', '=', 'pending').execute();
    for (const row of pending.filter((item) => !seenEmails.has(item.normalized_email))) {
      await this.db.updateTable('workspace_invitations').set({ status: 'revoked', observed_at: observedAt }).where('id', '=', row.id).execute();
    }
    await this.reconcileCredentials(workspaceId);
    return this.views.detailForAccount(workspaceId, executorAccountId);
  }

  async refreshPeople(workspaceId: string, executorAccountId: string) {
    await this.refreshMembers(workspaceId, executorAccountId);
    return this.refreshInvitations(workspaceId, executorAccountId);
  }

  async refreshSettings(workspaceId: string, executorAccountId: string) {
    const { api } = await this.context(workspaceId, executorAccountId);
    const [settings, automaticReload] = await Promise.all([
      api.getSettings(),
      api.getAutomaticReloadSettings().catch(() => undefined)
    ]);
    const payload = { ...settings, ...(automaticReload ? { automatic_reload: automaticReload } : {}) };
    await this.db.insertInto('workspace_setting_snapshots').values({ workspace_id: workspaceId, payload, observed_at: new Date() }).execute();
    return this.views.detailForAccount(workspaceId, executorAccountId);
  }

  async refreshBilling(workspaceId: string, executorAccountId: string) {
    const adminContext = await this.adminPortalContext(workspaceId, executorAccountId, { optional: true });
    if (adminContext) {
      try {
        const bundle = await adminContext.api.getBillingBundle();
        const observedAt = new Date();
        const billingPayload = buildAdminBillingSnapshotPayload(bundle);
        await this.#billing.saveSnapshot({ kind: 'workspace', workspaceId }, billingPayload, observedAt);
        const { account, subscription } = buildAdminSubscriptionSnapshot(bundle);
        await this.saveSubscriptionSnapshot(workspaceId, adminContext.workspace, account, subscription);
        return this.views.detailForAccount(workspaceId, executorAccountId);
      } catch (error) {
        if (!(await this.canFallbackToChatGptSession(executorAccountId))) {
          throw asServiceError(error);
        }
      }
    }
    const { api } = await this.context(workspaceId, executorAccountId);
    const payload = await api.getBillingSnapshotRaw();
    await this.#billing.saveSnapshot({ kind: 'workspace', workspaceId }, { ...payload, source: 'chatgpt_backend' }, new Date());
    await this.refreshSubscriptionLegacy(workspaceId, executorAccountId);
    return this.views.detailForAccount(workspaceId, executorAccountId);
  }

  async billing(workspaceId: string) { return this.#billing.detail({ kind: 'workspace', workspaceId }); }
  async invoice(workspaceId: string, invoiceId: string) { const item=await this.#billing.invoice({kind:'workspace',workspaceId},invoiceId); if(!item)throw new ServiceError(404,'发票不存在'); return item; }

  async refreshSubscription(workspaceId: string, executorAccountId: string) {
    const adminContext = await this.adminPortalContext(workspaceId, executorAccountId, { optional: true });
    if (adminContext) {
      try {
        const context = await adminContext.api.resolveContext();
        const [subscriptionRaw, overviewDetails] = await Promise.all([
          adminContext.api.getBillingSubscription(),
          adminContext.api.getBillingOverview('overview_details', true)
        ]);
        const billingSchedule = await adminContext.api.getBillingSchedule().catch((error) => {
          if (error instanceof AdminPortalApiError && error.status === 401) throw error;
          return null;
        });
        const { account, subscription } = buildAdminSubscriptionSnapshot({
          context,
          subscription: subscriptionRaw,
          overviewDetails,
          overviewCore: null,
          billingSchedule,
          paymentMethods: null,
          transactionHistory: null,
          seatPreferences: null,
          wallet: null,
          autoReload: null
        });
        await this.saveSubscriptionSnapshot(workspaceId, adminContext.workspace, account, subscription);
        return this.subscription(workspaceId);
      } catch (error) {
        if (!(await this.canFallbackToChatGptSession(executorAccountId))) {
          throw asServiceError(error);
        }
      }
    }
    return this.refreshSubscriptionLegacy(workspaceId, executorAccountId);
  }

  private async refreshSubscriptionLegacy(workspaceId: string, executorAccountId: string) {
    const { api, workspace } = await this.context(workspaceId, executorAccountId);
    const [account, subscription] = await Promise.all([api.checkAccount(), api.getSubscription()]);
    await this.saveSubscriptionSnapshot(workspaceId, workspace, account, subscription);
    return this.subscription(workspaceId);
  }

  async checkAdminSession(accountId: string, workspaceIdInput?: string): Promise<AdminPortalSessionCheckResult> {
    try {
      const account = await this.db.selectFrom('accounts').select(['id', 'remote_user_id'])
        .where('id', '=', accountId).executeTakeFirst();
      if (!account) throw new ServiceError(404, '账号不存在');
      const adminSession = await this.sessions.getAdminSession(accountId);
      if (!adminSession) {
        return {
          valid: false,
          status: await this.sessions.getAdminSessionStatus(accountId),
          error: '账号尚未配置 Admin Console Session'
        };
      }
      const targetWorkspace = await this.resolveAdminCheckWorkspace(accountId, workspaceIdInput);
      const actorId = await this.resolveAdminActorId(
        accountId,
        adminSession.actorId,
        account.remote_user_id,
        targetWorkspace.id
      );
      const proxy = await this.operational.proxy(accountId);
      const api = this.createAdminPortalApi({
        accountId,
        workspaceExternalId: targetWorkspace.external_id,
        cookies: adminSession.cookies,
        tenantId: adminSession.tenantId,
        actorId,
        proxy
      });
      try {
        const resolved = await api.resolveContext(true);
        const status = await this.sessions.getAdminSessionStatus(accountId);
        return {
          valid: true,
          status,
          workspaceId: targetWorkspace.id,
          workspaceExternalId: targetWorkspace.external_id,
          ...(resolved.actorId ? { actorId: resolved.actorId } : {}),
          ...(resolved.tenantId ? { tenantId: resolved.tenantId } : {})
        };
      } catch (error) {
        if (error instanceof AdminPortalApiError && (error.status === 401 || error.status === 403 || error.status === 409)) {
          return {
            valid: false,
            status: await this.sessions.getAdminSessionStatus(accountId),
            workspaceId: targetWorkspace.id,
            workspaceExternalId: targetWorkspace.external_id,
            error: error.message
          };
        }
        throw error;
      }
    } catch (error) {
      throw asServiceError(error);
    }
  }

  async previewSeatAdjustment(
    workspaceId: string,
    executorAccountId: string,
    input: {
      defaultSeats: number;
      proliteSeats?: number;
      autoApplySeatsPromo?: boolean;
      flowId?: string;
      mutationAttemptId?: string;
    }
  ): Promise<WorkspaceSeatAdjustPreviewView> {
    try {
      const requested = validateSeatAdjustmentTarget(input.defaultSeats, input.proliteSeats ?? 0);
      const adminContext = await this.adminPortalContext(workspaceId, executorAccountId);
      const occupied = await this.resolveOccupiedFixedSeats(workspaceId, adminContext.api);
      assertSeatAdjustmentSafetyGate(requested, occupied);
      const flowId = text(input.flowId) ?? randomUUID();
      const mutationAttemptId = text(input.mutationAttemptId) ?? randomUUID();
      const rawPreview = await adminContext.api.previewSeatUpdate({
        flowId,
        mutationAttemptId,
        updatedSeatQuantities: [
          { seat_type: 'default', quantity: requested.default },
          { seat_type: 'prolite', quantity: requested.prolite }
        ],
        autoApplySeatsPromo: input.autoApplySeatsPromo ?? true
      });
      return buildSeatAdjustPreviewView({
        flowId,
        mutationAttemptId,
        preview: rawPreview,
        occupied,
        requested
      });
    } catch (error) {
      throw asServiceError(error);
    }
  }

  async updateSeats(
    workspaceId: string,
    executorAccountId: string,
    input: {
      defaultSeats: number;
      proliteSeats?: number;
      autoApplySeatsPromo?: boolean;
      flowId?: string;
      mutationAttemptId?: string;
      prorationQuoteId?: string | null;
    }
  ): Promise<WorkspaceSeatAdjustUpdateResultView> {
    try {
      const flowId = text(input.flowId);
      const mutationAttemptId = text(input.mutationAttemptId);
      if (!flowId || !mutationAttemptId) {
        throw new ServiceError(400, '提交席位调整前必须先执行预览，缺少 flowId 或 mutationAttemptId');
      }
      const requested = validateSeatAdjustmentTarget(input.defaultSeats, input.proliteSeats ?? 0);
      const adminContext = await this.adminPortalContext(workspaceId, executorAccountId);
      const occupied = await this.resolveOccupiedFixedSeats(workspaceId, adminContext.api);
      assertSeatAdjustmentSafetyGate(requested, occupied);

      await adminContext.api.updateSeats({
        flowId,
        mutationAttemptId,
        updatedSeatQuantities: [
          { seat_type: 'default', quantity: requested.default },
          { seat_type: 'prolite', quantity: requested.prolite }
        ],
        autoApplySeatsPromo: input.autoApplySeatsPromo ?? true,
        prorationQuoteId: input.prorationQuoteId ?? null
      });

      let refreshed = false;
      let refreshError: string | undefined;
      try {
        await this.refreshBilling(workspaceId, executorAccountId);
        refreshed = true;
      } catch (error) {
        refreshError = asServiceError(error).message;
      }

      const [subscription, billing] = await Promise.all([
        this.subscription(workspaceId),
        this.billing(workspaceId)
      ]);
      await this.activity(executorAccountId, workspaceId, 'workspace_seats_updated', {
        flowId,
        mutationAttemptId,
        prorationQuoteId: input.prorationQuoteId ?? null,
        requestedSeats: { default: requested.default, prolite: requested.prolite },
        occupiedSeats: occupied,
        refreshed,
        ...(refreshError ? { refreshError } : {})
      }).catch(() => undefined);

      return {
        accepted: true,
        flowId,
        mutationAttemptId,
        requestedSeats: { default: requested.default, prolite: requested.prolite },
        refreshed,
        ...(refreshError ? { refreshError } : {}),
        ...(subscription ? { subscription } : {}),
        ...(billing ? { billing } : {})
      };
    } catch (error) {
      throw asServiceError(error);
    }
  }

  async cancelRenewal(workspaceId: string, executorAccountId: string) {
    const { api, workspace } = await this.context(workspaceId, executorAccountId);
    const before = await api.getSubscription();
    if (!['team', 'business'].includes(before.plan_type?.trim().toLowerCase() ?? '')) {
      throw new ServiceError(409, '该 Workspace 当前没有可取消续费的 Team/Business 套餐');
    }
    if (typeof before.will_renew !== 'boolean') throw new ServiceError(502, 'ChatGPT Workspace 订阅响应缺少续费状态');
    let after = before;
    if (before.will_renew !== false) {
      await api.cancelSubscriptionRenewal();
      after = await waitForRenewalCancellation(() => api.getSubscription());
      if (after.will_renew !== false) throw new ServiceError(502, 'ChatGPT 已接受取消请求，但尚未确认 Workspace 停止续费');
    }
    const account = await api.checkAccount();
    await this.saveSubscriptionSnapshot(workspaceId, workspace, account, after);
    await this.activity(executorAccountId, workspaceId, 'workspace_subscription_renewal_cancelled', {
      idempotent: before.will_renew === false,
      planType: before.plan_type ?? null,
      activeUntil: before.active_until ?? null
    });
    return this.subscription(workspaceId);
  }

  async previewPromotion(workspaceId: string, executorAccountId: string, input: { promoCode?: string }): Promise<WorkspacePromotionPreviewView> {
    const promoCode = promotionCode(input.promoCode);
    const { api } = await this.context(workspaceId, executorAccountId);
    const eligibility = await api.getPromotionEligibility(promoCode);
    if (eligibility.is_eligible !== true) return workspacePromotionPreview(promoCode, eligibility, undefined, {});
    const [metadata, subscription] = await Promise.all([
      api.getPromotionMetadata(promoCode),
      api.getSubscription()
    ]);
    return workspacePromotionPreview(promoCode, eligibility, metadata, subscription);
  }

  async lookupPromotion(workspaceId: string, executorAccountId: string, input: { promoCode?: string }): Promise<PromotionLookupView> {
    const promoCode = promotionCode(input.promoCode);
    const { api, workspace } = await this.context(workspaceId, executorAccountId);
    const eligibility = await api.getPromotionEligibility(promoCode);
    if (eligibility.is_eligible !== true) {
      return promotionLookupView({ kind: 'workspace', workspaceId }, workspace.name ?? workspace.external_id, promoCode, eligibility);
    }
    const [metadata, subscription] = await Promise.all([
      api.getPromotionMetadata(promoCode),
      api.getSubscription()
    ]);
    return promotionLookupView({ kind: 'workspace', workspaceId }, workspace.name ?? workspace.external_id, promoCode, eligibility, metadata, subscription);
  }

  async applyPromotion(workspaceId: string, executorAccountId: string, input: { promoCode?: string; acknowledgeRenewal?: boolean }): Promise<WorkspacePromotionApplyResultView> {
    const promoCode = promotionCode(input.promoCode);
    const { api, workspace } = await this.context(workspaceId, executorAccountId);
    const eligibility = await api.getPromotionEligibility(promoCode);
    if (eligibility.is_eligible !== true) throw promotionIneligible(eligibility);
    const [metadata, before] = await Promise.all([
      api.getPromotionMetadata(promoCode),
      api.getSubscription()
    ]);
    assertPromotionSubscription(before);
    if (promotionRequiresRenewalAcknowledgement(before) && input.acknowledgeRenewal !== true) {
      throw new ServiceError(409, '应用优惠码可能恢复 Workspace 续费，请先确认续费影响');
    }
    assertBusinessPromotion(metadata);
    await api.updateSubscriptionPromoCode(promoCode);
    let result: WorkspacePromotionApplyResultView;
    let activityKind: 'workspace_promotion_applied' | 'workspace_promotion_unverified';
    try {
      const [account, after] = await Promise.all([api.checkAccount(), api.getSubscription()]);
      await this.saveSubscriptionSnapshot(workspaceId, workspace, account, after);
      result = workspacePromotionApplyResult(promoCode, before, after);
      activityKind = 'workspace_promotion_applied';
    } catch (error) {
      const verificationError = error instanceof Error ? error.message : String(error);
      result = {
        promoCode,
        accepted: true,
        verified: false,
        before: promotionSubscription(before),
        verificationError
      };
      activityKind = 'workspace_promotion_unverified';
    }
    await this.activity(executorAccountId, workspaceId, activityKind, result as unknown as Record<string, unknown>).catch(() => undefined);
    return result;
  }

  async subscription(workspaceId: string) {
    const row = await this.db.selectFrom('workspace_subscription_snapshots').selectAll().where('workspace_id', '=', workspaceId).orderBy('observed_at', 'desc').executeTakeFirst();
    return row ? {
      observedAt: new Date(row.observed_at as any).toISOString(),
      plan: row.normalized_plan,
      ...(row.raw_plan_code ? { rawPlanCode: row.raw_plan_code } : {}),
      status: row.status,
      ...(row.will_renew === null ? {} : { willRenew: row.will_renew }),
      ...(row.effective_at ? { effectiveAt: new Date(row.effective_at as any).toISOString() } : {}),
      ...(row.ends_at ? { endsAt: new Date(row.ends_at as any).toISOString() } : {}),
      ...(row.fixed_seat_capacity === null ? {} : { fixedSeatCapacity: row.fixed_seat_capacity }),
      ...(row.subscription_seats_in_use === null ? {} : { subscriptionSeatsInUse: row.subscription_seats_in_use })
    } : undefined;
  }

  async settings(workspaceId: string) {
    const row = await this.db.selectFrom('workspace_setting_snapshots').selectAll().where('workspace_id', '=', workspaceId).orderBy('observed_at', 'desc').executeTakeFirst();
    return row ? { payload: row.payload, observedAt: new Date(row.observed_at as any).toISOString() } : undefined;
  }

  async invite(workspaceId: string, executorAccountId: string, input: { email: string; seat?: SeatType; role?: string }) {
    const { api } = await this.context(workspaceId, executorAccountId, { requireManageable: false });
    await api.invite(input.email, input.seat, input.role || 'standard-user');
    await this.activity(executorAccountId,workspaceId,'workspace_invitation_created',{
      email: normalizeEmail(input.email), ...(input.seat ? { seat: input.seat } : {}), role: input.role || 'standard-user'
    });
    return this.refreshInvitations(workspaceId, executorAccountId);
  }

  async revokeInvitation(workspaceId: string, executorAccountId: string, email: string) {
    const { api } = await this.context(workspaceId, executorAccountId);
    await api.revokePendingInvite(email);
    await this.activity(executorAccountId,workspaceId,'workspace_invitation_revoked',{email:normalizeEmail(email)});
    return this.refreshInvitations(workspaceId, executorAccountId);
  }

  async removeMember(workspaceId: string, executorAccountId: string, remoteUserId: string): Promise<WorkspaceMemberRemovalResult> {
    const { api } = await this.context(workspaceId, executorAccountId);
    const member=await this.db.selectFrom('workspace_memberships').select(['email','seat_type']).where('workspace_id','=',workspaceId).where('remote_user_id','=',remoteUserId).where('status','=','active').executeTakeFirst();
    const result=await api.removeMember(remoteUserId);
    if(result.success===false)throw new ServiceError(502,'上游返回成员移除失败');
    await this.#workspaces.recordMemberRemoval(workspaceId, remoteUserId, executorAccountId);
    const summary=memberRemovalSummary(remoteUserId,member,result);
    await this.activity(executorAccountId,workspaceId,'workspace_member_removed',{...summary,billingNotice:result.billing_notice??null,policyNotice:result.policy_notice??null});
    await this.syncMembers(workspaceId, executorAccountId);
    return {workspace:await this.views.detail(workspaceId),summary};
  }

  async updateMemberRole(workspaceId: string, executorAccountId: string, remoteUserId: string, role: EditableMemberRole) {
    const { api } = await this.context(workspaceId, executorAccountId);
    const member = await this.db.selectFrom('workspace_memberships').select(['id', 'normalized_email'])
      .where('workspace_id', '=', workspaceId).where('remote_user_id', '=', remoteUserId)
      .where('status', '=', 'active').executeTakeFirst();
    if (!member) throw new ServiceError(404, '成员不存在或已失效');
    await api.setMemberRole(remoteUserId, role);
    await this.db.transaction().execute(async (trx) => {
      await trx.updateTable('workspace_memberships').set({
        raw_role: role, normalized_role: normalizeRole(role), observed_at: new Date(), source: 'upstream_mutation'
      }).where('id', '=', member.id).execute();
      if (member.normalized_email) await trx.updateTable('seat_slots').set({ role })
        .where('workspace_id', '=', workspaceId).where('normalized_current_email', '=', member.normalized_email).execute();
    });
    await this.activity(executorAccountId,workspaceId,'workspace_member_role_changed',{remoteUserId,role});
    return this.views.detailForAccount(workspaceId, executorAccountId);
  }

  async updateMemberSeat(workspaceId: string, executorAccountId: string, remoteUserId: string, seat: SeatType) {
    const { api } = await this.context(workspaceId, executorAccountId);
    const member = await this.db.selectFrom('workspace_memberships').select('normalized_email')
      .where('workspace_id', '=', workspaceId).where('remote_user_id', '=', remoteUserId)
      .where('status', '=', 'active').executeTakeFirst();
    if (!member) throw new ServiceError(404, '成员不存在或已失效');
    await api.setMemberSeat(remoteUserId, seat);
    await this.db.transaction().execute(async (trx) => {
      await trx.updateTable('workspace_memberships').set({
        seat_type: seat, observed_at: new Date(), source: 'upstream_mutation'
      }).where('workspace_id', '=', workspaceId).where('remote_user_id', '=', remoteUserId)
        .where('status', '=', 'active').execute();
      if (member.normalized_email) await trx.updateTable('seat_slots').set({ seat_type: seat })
        .where('workspace_id', '=', workspaceId).where('normalized_current_email', '=', member.normalized_email).execute();
    });
    await this.activity(executorAccountId,workspaceId,'workspace_member_seat_changed',{remoteUserId,seat});
    return this.views.detailForAccount(workspaceId, executorAccountId);
  }

  async rename(workspaceId: string, executorAccountId: string, name: string) {
    const { api, workspace } = await this.context(workspaceId, executorAccountId);
    await api.renameWorkspace(name);
    await this.#workspaces.upsert({
      externalId: workspace.external_id, name, status: workspace.status as 'active' | 'inactive' | 'unknown',
      rawPlanCode: workspace.raw_plan_code, normalizedPlan: workspace.normalized_plan as any,
      nextRenewalAt: workspace.next_renewal_at
    });
    await this.activity(executorAccountId,workspaceId,'workspace_renamed',{name});
    return this.views.detailForAccount(workspaceId, executorAccountId);
  }

  async updateSetting(workspaceId: string, executorAccountId: string, input: WorkspaceSettingMutationInput) {
    const { api } = await this.context(workspaceId, executorAccountId);
    switch (input.key) {
      case 'defaultSeat': await api.setDefaultSeat(input.value); break;
      case 'workspaceReferralsEnabled': await api.setWorkspaceReferralsEnabled(input.value); break;
      case 'autoAcceptRequests': await api.setAutoAcceptRequests(input.value); break;
      case 'personalAccessTokensEnabled': await api.setPersonalAccessTokensEnabled(input.value); break;
      case 'codexDeviceCodeAuthEnabled': await api.setCodexDeviceCodeAuthEnabled(input.value); break;
      case 'codexRemoteControlEnabled': await api.setCodexRemoteControlEnabled(input.value); break;
      case 'automaticReloadEnabled': await api.setAutomaticReloadEnabled(input.value); break;
    }
    const latest = await this.db.selectFrom('workspace_setting_snapshots').select('payload')
      .where('workspace_id', '=', workspaceId).orderBy('observed_at', 'desc').executeTakeFirst();
    const payload = workspaceSettingPayload(latest?.payload ?? {}, input);
    await this.db.insertInto('workspace_setting_snapshots').values({ workspace_id: workspaceId, payload, observed_at: new Date() }).execute();
    await this.activity(executorAccountId,workspaceId,'workspace_settings_changed',{key:input.key,value:input.value});
    return this.views.detailForAccount(workspaceId, executorAccountId);
  }

  private async saveSubscriptionSnapshot(
    workspaceId: string,
    workspace: NonNullable<Awaited<ReturnType<WorkspaceRepository['findById']>>>,
    account: Pick<ChatGptAccountCheckEntry, 'planType' | 'workspaceName' | 'nextRenewalOn'>,
    subscription: ChatGptSubscriptionResponse
  ) {
    const rawPlan = subscription.plan_type ?? account.planType;
    const observedAt = new Date();
    await this.db.transaction().execute(async (trx) => {
      await trx.insertInto('workspace_subscription_snapshots').values({
        workspace_id: workspaceId,
        normalized_plan: normalizeWorkspacePlan(rawPlan),
        raw_plan_code: rawPlan ?? null,
        status: subscription.is_delinquent ? 'delinquent' : rawPlan ? 'active' : 'unknown',
        will_renew: typeof subscription.will_renew === 'boolean' ? subscription.will_renew : null,
        effective_at: subscription.active_start ?? null,
        ends_at: subscription.active_until ?? account.nextRenewalOn ?? null,
        fixed_seat_capacity: fixedSeatCapacity(subscription.seats_entitled) ?? null,
        subscription_seats_in_use: subscriptionSeatsInUse(subscription.seats_in_use) ?? null,
        payload: { account, subscription },
        observed_at: observedAt
      }).execute();
      await trx.updateTable('workspaces').set({
        name: account.workspaceName ?? workspace.name,
        raw_plan_code: rawPlan ?? workspace.raw_plan_code,
        normalized_plan: normalizeWorkspacePlan(rawPlan),
        next_renewal_at: subscription.active_until ?? account.nextRenewalOn ?? workspace.next_renewal_at
      }).where('id', '=', workspaceId).execute();
    });
  }

  private async adminPortalContext(
    workspaceId: string,
    executorAccountId: string,
    options: { requireManageable?: boolean; optional: true }
  ): Promise<{ workspace: NonNullable<Awaited<ReturnType<WorkspaceRepository['findById']>>>; api: AdminPortalApi } | undefined>;
  private async adminPortalContext(
    workspaceId: string,
    executorAccountId: string,
    options?: { requireManageable?: boolean; optional?: false }
  ): Promise<{ workspace: NonNullable<Awaited<ReturnType<WorkspaceRepository['findById']>>>; api: AdminPortalApi }>;
  private async adminPortalContext(
    workspaceId: string,
    executorAccountId: string,
    options: { requireManageable?: boolean; optional?: boolean } = {}
  ) {
    try {
      if (options.requireManageable !== false) await this.#workspaces.requireManageableBy(workspaceId, executorAccountId);
      const workspace = await this.#workspaces.findById(workspaceId);
      if (!workspace) throw new ServiceError(404, 'Workspace 不存在');
      const adminSession = await this.sessions.getAdminSession(executorAccountId);
      if (!adminSession || Object.keys(adminSession.cookies).length === 0) {
        if (options.optional) return undefined;
        throw new ServiceError(409, '执行账号尚未配置 admin.openai.com 会话，请先导入 Admin Console Session');
      }
      const account = await this.db.selectFrom('accounts').select('remote_user_id')
        .where('id', '=', executorAccountId).executeTakeFirst();
      const actorId = await this.resolveAdminActorId(
        executorAccountId,
        adminSession.actorId,
        account?.remote_user_id,
        workspace.id
      );
      const proxy = await this.operational.proxy(executorAccountId);
      const api = this.createAdminPortalApi({
        accountId: executorAccountId,
        workspaceExternalId: workspace.external_id,
        cookies: adminSession.cookies,
        tenantId: adminSession.tenantId,
        actorId,
        proxy
      });
      return { workspace, api };
    } catch (error) {
      throw asServiceError(error);
    }
  }

  private async resolveAdminActorId(
    accountId: string,
    adminSessionActorId?: string,
    accountRemoteUserId?: string | null,
    workspaceId?: string
  ): Promise<string | undefined> {
    const direct = text(adminSessionActorId) ?? text(accountRemoteUserId);
    if (direct) return direct;
    if (workspaceId) {
      const scoped = await this.db.selectFrom('workspace_memberships')
        .select('remote_user_id')
        .where('workspace_id', '=', workspaceId)
        .where('account_id', '=', accountId)
        .where('status', '=', 'active')
        .where('remote_user_id', 'is not', null)
        .orderBy('observed_at', 'desc')
        .executeTakeFirst();
      const scopedId = text(scoped?.remote_user_id);
      if (scopedId) return scopedId;
    }
    const fallback = await this.db.selectFrom('workspace_memberships')
      .select('remote_user_id')
      .where('account_id', '=', accountId)
      .where('status', '=', 'active')
      .where('remote_user_id', 'is not', null)
      .orderBy('observed_at', 'desc')
      .executeTakeFirst();
    return text(fallback?.remote_user_id);
  }

  private createAdminPortalApi(input: {
    accountId: string;
    workspaceExternalId: string;
    cookies: Record<string, string>;
    tenantId?: string;
    actorId?: string;
    proxy?: string;
  }): AdminPortalApi {
    return new AdminPortalApi({
      workspaceId: input.workspaceExternalId,
      cookies: input.cookies,
      tenantId: input.tenantId,
      actorId: input.actorId,
      proxy: input.proxy,
      onSetCookieHeaders: async (headers) => {
        await this.sessions.mergeAdminSessionSetCookies(input.accountId, headers);
      },
      onContextResolved: async ({ tenantId, actorId }) => {
        await this.sessions.updateAdminSessionMetadata(input.accountId, {
          status: 'valid',
          checkedAt: new Date(),
          ...(tenantId ? { tenantId } : {}),
          ...(actorId ? { actorId } : {})
        });
      },
      onAuthFailure: async () => {
        await this.sessions.updateAdminSessionMetadata(input.accountId, {
          status: 'invalid',
          checkedAt: new Date()
        });
      }
    }, this.transport);
  }

  private async canFallbackToChatGptSession(accountId: string): Promise<boolean> {
    const session = await this.sessions.currentSession(accountId);
    return Boolean(session);
  }

  private async resolveAdminCheckWorkspace(accountId: string, workspaceIdInput?: string) {
    if (workspaceIdInput?.trim()) {
      const target = workspaceIdInput.trim();
      const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(target);
      const workspace = isUuid
        ? await this.db.selectFrom('workspaces').select(['id', 'external_id'])
          .where((eb) => eb.or([eb('id', '=', target), eb('external_id', '=', target.toLowerCase())]))
          .executeTakeFirst()
        : await this.db.selectFrom('workspaces').select(['id', 'external_id'])
          .where('external_id', '=', target.toLowerCase())
          .executeTakeFirst();
      if (!workspace) throw new ServiceError(404, '指定的 Workspace 不存在');
      return workspace;
    }
    const manageable = await this.db.selectFrom('workspace_memberships as m')
      .innerJoin('workspaces as w', 'w.id', 'm.workspace_id')
      .select(['w.id', 'w.external_id'])
      .where('m.account_id', '=', accountId)
      .where('m.status', '=', 'active')
      .where('m.normalized_role', 'in', ['owner', 'admin'])
      .orderBy('w.updated_at', 'desc')
      .executeTakeFirst();
    if (manageable) return manageable;
    const anyWorkspace = await this.db.selectFrom('workspace_memberships as m')
      .innerJoin('workspaces as w', 'w.id', 'm.workspace_id')
      .select(['w.id', 'w.external_id'])
      .where('m.account_id', '=', accountId)
      .where('m.status', '=', 'active')
      .orderBy('w.updated_at', 'desc')
      .executeTakeFirst();
    if (anyWorkspace) return anyWorkspace;
    throw new ServiceError(400, '该账号暂无活动 Workspace，请传入 workspaceId 以验证 Admin Console Session');
  }

  private async resolveOccupiedFixedSeats(
    workspaceId: string,
    adminApi: AdminPortalApi
  ): Promise<{ default: number; prolite: number; totalFixed: number }> {
    const [members, invitations] = await Promise.all([
      this.db.selectFrom('workspace_memberships').select('seat_type')
        .where('workspace_id', '=', workspaceId).where('status', '=', 'active').execute(),
      this.db.selectFrom('workspace_invitations').select('seat_type')
        .where('workspace_id', '=', workspaceId).where('status', '=', 'pending').execute()
    ]);
    let localDefault = 0;
    let localProlite = 0;
    for (const row of [...members, ...invitations]) {
      if (row.seat_type === 'default') localDefault += 1;
      else if (row.seat_type === 'prolite') localProlite += 1;
    }
    let remoteDefault = 0;
    let remoteProlite = 0;
    try {
      const overview = await adminApi.getBillingOverview('overview_details', true);
      const counts = overview.billing?.seat_type_counts;
      const assigned = overview.billing?.subscription?.assigned;
      remoteDefault = Math.max(finite(counts?.default) ?? 0, finite(assigned?.default) ?? 0);
      remoteProlite = Math.max(finite(counts?.prolite) ?? 0, finite(assigned?.prolite) ?? 0);
    } catch (error) {
      if (error instanceof AdminPortalApiError && error.status === 401) throw error;
    }
    const occupiedDefault = Math.max(localDefault, remoteDefault);
    const occupiedProlite = Math.max(localProlite, remoteProlite);
    return {
      default: occupiedDefault,
      prolite: occupiedProlite,
      totalFixed: occupiedDefault + occupiedProlite
    };
  }

  private async context(
    workspaceId: string,
    executorAccountId: string,
    options: { requireManageable?: boolean } = {},
  ) {
    try {
      if (options.requireManageable !== false) await this.#workspaces.requireManageableBy(workspaceId, executorAccountId);
      const workspace = await this.#workspaces.findById(workspaceId);
      if (!workspace) throw new ServiceError(404, 'Workspace 不存在');
      let accessToken = await this.sessions.accessToken(executorAccountId, { kind: 'workspace', workspaceId });
      const proxy = await this.operational.proxy(executorAccountId);
      const refresh = async () => {
        const session = await this.sessions.currentSession(executorAccountId) as { sessionToken?: string } | undefined;
        if (!session?.sessionToken) throw new ServiceError(409, '执行账号缺少可换取 Workspace Token 的 sessionToken');
        const exchanged = await fetchWorkspaceExchangeSessionFromSessionToken(this.transport, session.sessionToken, workspace.external_id, proxy);
        const token = exchanged.accessToken;
        await this.sessions.saveAccessToken(executorAccountId, { kind: 'workspace', workspaceId }, token, { status: 'valid', checkedAt: new Date() });
        return token;
      };
      if (!accessToken) accessToken = await refresh();
      return {
        workspace,
        api: new ChatGptApi({ accountId: workspace.external_id, accessToken, proxy, refreshWebAccessToken: refresh }, this.transport)
      };
    } catch (error) { throw asServiceError(error); }
  }

  private async personalAccessContext(accountId: string) {
    const personal = await this.db.selectFrom('personal_spaces').select(['id', 'remote_account_id'])
      .where('account_id', '=', accountId).executeTakeFirst();
    if (!personal) throw new ServiceError(404, '账号不存在');
    const session = await this.sessions.currentSession(accountId) as {
      account?: { id?: string };
      accessToken?: string;
      sessionToken?: string;
    } | undefined;
    const remoteAccountId = personal.remote_account_id ?? session?.account?.id?.trim();
    if (!remoteAccountId) throw new ServiceError(409, '账号缺少可用的本地 ChatGPT Session');
    const proxy = await this.operational.proxy(accountId);
    const refreshWebAccessToken = async () => {
      if (!session?.sessionToken) {
        throw new ServiceError(409, 'Access Token 已失效，账号缺少可换取新 Token 的 sessionToken');
      }
      const refreshed = await fetchChatGptWebAccessTokenFromSessionToken(
        this.transport, session.sessionToken, remoteAccountId, proxy
      );
      await this.sessions.saveAccessToken(accountId, {
        kind: 'personal', personalSpaceId: personal.id
      }, refreshed, { status: 'valid', checkedAt: new Date() });
      return refreshed;
    };
    const currentSessionAccountId = session?.account?.id?.trim();
    let accessToken = await this.sessions.accessToken(accountId, {
      kind: 'personal', personalSpaceId: personal.id
    }) ?? (currentSessionAccountId === remoteAccountId ? session?.accessToken?.trim() : undefined);
    if (!accessToken) accessToken = await refreshWebAccessToken();
    return {
      remoteAccountId,
      accessToken,
      proxy,
      refreshWebAccessToken: session?.sessionToken ? refreshWebAccessToken : undefined
    };
  }

  private async reconcileCredentials(workspaceId: string) {
    const rows = await this.db.selectFrom('workspace_credentials as c').innerJoin('accounts as a', 'a.id', 'c.account_id')
      .select(['c.id', 'c.account_id', 'a.normalized_email']).where('c.workspace_id', '=', workspaceId).execute();
    for (const row of rows) {
      const eligible = await this.db.selectFrom('workspace_memberships').select('id').where('workspace_id', '=', workspaceId)
        .where('account_id', '=', row.account_id).where('status', '=', 'active').executeTakeFirst()
        ?? await this.db.selectFrom('workspace_invitations').select('id').where('workspace_id', '=', workspaceId)
          .where('normalized_email', '=', row.normalized_email).where('status', '=', 'pending').executeTakeFirst();
      await this.db.updateTable('workspace_credentials').set({ status: eligible ? 'active' : 'disabled', disabled_at: eligible ? null : new Date() })
        .where('id', '=', row.id).execute();
    }
  }
  private activity(accountId:string,workspaceId:string,kind:string,payload:Record<string,unknown>){return this.#activity.log({accountId,workspaceId,kind,payload});}
}

export function normalizeWorkspaceExternalId(value: string): string {
  const normalized = value.trim().toLowerCase();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(normalized)) {
    throw new ServiceError(400, 'Workspace ID 必须是有效的 UUID');
  }
  return normalized;
}

async function waitForRenewalCancellation(
  read: () => Promise<ChatGptSubscriptionResponse>
): Promise<ChatGptSubscriptionResponse> {
  let value = await read();
  for (let attempt = 1; attempt < 5 && value.will_renew !== false; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    value = await read();
  }
  return value;
}

export function memberRemovalSummary(remoteUserId:string,member:{email:string|null;seat_type:string|null}|undefined,result:ChatGptMemberRemovalResponse):WorkspaceMemberRemovalResult['summary']{
  const policy=record(result.policy_notice);const number=(key:string)=>typeof policy?.[key]==='number'&&Number.isFinite(policy[key])?policy[key] as number:undefined;const string=(key:string)=>typeof policy?.[key]==='string'&&String(policy[key]).trim()?String(policy[key]).trim():undefined;
  const parsedPolicy=policy?{...optional('kind',string('kind')),...optional('billedSeatDelta',number('billed_seat_delta')),...optional('vacancyOrdinal',number('vacancy_ordinal')),...optional('freeVacancyThreshold',number('free_vacancy_threshold')),...optional('expiresAt',string('expires_at')),...optional('billingStartsAt',string('billing_starts_at')),...optional('replacementRequired',typeof policy.replacement_required==='boolean'?policy.replacement_required:undefined)}:undefined;
  const seatType:SeatType|undefined=isSeatType(member?.seat_type)?member.seat_type:undefined;
  return {remoteUserId,...optional('email',member?.email??undefined),...optional('seatType',seatType),...optional('upstreamSuccess',result.success),hasBillingNotice:result.billing_notice!==undefined,...(parsedPolicy&&Object.keys(parsedPolicy).length?{policy:parsedPolicy}:{})};
}
function record(value:unknown):Record<string,unknown>|undefined{return value&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:undefined;}
function optional<K extends string,V>(key:K,value:V|undefined):Record<K,V>|Record<string,never>{return value===undefined?{}:{[key]:value} as Record<K,V>;}

export function workspaceSettingPayload(payload: Record<string, unknown>, input: WorkspaceSettingMutationInput): Record<string, unknown> {
  switch (input.key) {
    case 'defaultSeat': return { ...payload, default_seat_type: input.value };
    case 'workspaceReferralsEnabled': return { ...payload, workspace_referrals_enabled: input.value };
    case 'autoAcceptRequests': return { ...payload, auto_accept_requests: input.value };
    case 'personalAccessTokensEnabled':
      return { ...payload, personal_access_tokens: input.value, beta_settings: { ...(record(payload.beta_settings) ?? {}), personal_access_tokens: input.value } };
    case 'codexDeviceCodeAuthEnabled':
      return { ...payload, codex_device_code_auth: input.value, beta_settings: { ...(record(payload.beta_settings) ?? {}), codex_device_code_auth: input.value } };
    case 'codexRemoteControlEnabled':
      return { ...payload, codex_remote_control: input.value, beta_settings: { ...(record(payload.beta_settings) ?? {}), codex_remote_control: input.value } };
    case 'automaticReloadEnabled':
      return { ...payload, automatic_reload_enabled: input.value, automatic_reload: { ...(record(payload.automatic_reload) ?? {}), is_enabled: input.value } };
  }
}

function normalizeRole(value: string): 'owner' | 'admin' | 'member' | 'analytics_viewer' | 'unknown' {
  return normalizeWorkspaceRole(value);
}

function promotionCode(value?: string): string {
  const promoCode = value?.trim() ?? '';
  if (!promoCode) throw new ServiceError(400, '请输入优惠码');
  if (promoCode.length > 256) throw new ServiceError(400, '优惠码长度不能超过 256 个字符');
  return promoCode;
}

function promotionIneligible(value: ChatGptPromotionEligibilityResponse): ServiceError {
  const reason = record(value.ineligible_reason);
  const message = typeof reason?.message === 'string' && reason.message.trim()
    ? reason.message.trim()
    : typeof reason?.title === 'string' && reason.title.trim()
      ? reason.title.trim()
      : '优惠码不适用于当前 Workspace';
  return new ServiceError(409, message);
}

function assertBusinessPromotion(value: ChatGptPromotionMetadataResponse): void {
  if (value.is_eligible !== true) throw promotionIneligible(value);
  if (value.metadata?.plan_name !== 'chatgptteamplan') {
    throw new ServiceError(409, '优惠码不适用于 Business Workspace 套餐');
  }
}

export function workspacePromotionPreview(
  promoCode: string,
  eligibility: ChatGptPromotionEligibilityResponse,
  metadata: ChatGptPromotionMetadataResponse | undefined,
  subscription: ChatGptSubscriptionResponse
): WorkspacePromotionPreviewView {
  const rawMetadata = metadata?.metadata;
  const subscriptionEligible = ['team', 'business'].includes(subscription.plan_type?.toLowerCase() ?? '');
  const eligible = eligibility.is_eligible === true
    && metadata?.is_eligible === true
    && rawMetadata?.plan_name === 'chatgptteamplan'
    && subscriptionEligible;
  const upstreamReason = record(eligible ? undefined : metadata?.ineligible_reason ?? eligibility.ineligible_reason);
  const localReason = !subscriptionEligible
    ? { title: '订阅不适用', message: '当前 Workspace 不是可更新优惠码的 Business 订阅', code: 'subscription_plan_mismatch' }
    : !eligible && metadata?.is_eligible === true
      ? { title: '优惠码不适用', message: '优惠码不适用于 Business Workspace 套餐', code: 'plan_mismatch' }
      : !eligible
        ? { title: '优惠码不可用', message: '优惠码不适用于当前 Workspace', code: 'promotion_ineligible' }
        : undefined;
  const rawReason = upstreamReason ?? localReason;
  return {
    promoCode,
    isEligible: eligible,
    ...(rawReason ? { ineligibleReason: {
      ...(text(rawReason.title) ? { title: text(rawReason.title) } : {}),
      ...(text(rawReason.message) ? { message: text(rawReason.message) } : {}),
      ...(text(rawReason.code) ? { code: text(rawReason.code) } : {})
    } } : {}),
    ...(eligible && rawMetadata ? { metadata: promotionMetadataView(rawMetadata) } : {}),
    subscription: promotionSubscription(subscription),
    wouldEnableRenewal: eligible && promotionRequiresRenewalAcknowledgement(subscription)
  };
}

export function workspacePromotionApplyResult(
  promoCode: string,
  before: ChatGptSubscriptionResponse,
  after: ChatGptSubscriptionResponse
): WorkspacePromotionApplyResultView {
  return {
    promoCode,
    accepted: true,
    verified: true,
    before: promotionSubscription(before),
    after: promotionSubscription(after),
    renewalEnabled: before.will_renew === false && after.will_renew === true
  };
}

function promotionSubscription(value: ChatGptSubscriptionResponse): WorkspacePromotionSubscriptionView {
  return {
    ...(text(value.plan_type) ? { planType: text(value.plan_type) } : {}),
    ...(finite(value.seats_in_use) !== undefined ? { seatsInUse: finite(value.seats_in_use) } : {}),
    ...(finite(value.seats_entitled) !== undefined ? { seatsEntitled: finite(value.seats_entitled) } : {}),
    ...(text(value.active_until) ? { activeUntil: text(value.active_until) } : {}),
    ...(text(value.billing_period) ? { billingPeriod: text(value.billing_period) } : {}),
    ...(text(value.billing_currency) ? { billingCurrency: text(value.billing_currency) } : {}),
    ...(typeof value.will_renew === 'boolean' ? { willRenew: value.will_renew } : {}),
    ...(text(value.cancellation_outcome) ? { cancellationOutcome: text(value.cancellation_outcome) } : {})
  };
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function finite(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function assertPromotionSubscription(value: ChatGptSubscriptionResponse): void {
  if (!['team', 'business'].includes(value.plan_type?.toLowerCase() ?? '')) {
    throw new ServiceError(409, '当前 Workspace 不是可更新优惠码的 Business 订阅');
  }
}

export function promotionRequiresRenewalAcknowledgement(value: ChatGptSubscriptionResponse): boolean {
  return value.will_renew !== true;
}

export function validateSeatAdjustmentTarget(
  defaultSeats: unknown,
  proliteSeats: unknown
): { default: number; prolite: number; totalFixed: number } {
  if (typeof defaultSeats !== 'number' || !Number.isSafeInteger(defaultSeats) || defaultSeats < 0) {
    throw new ServiceError(400, 'Standard 席位数必须为非负整数');
  }
  if (typeof proliteSeats !== 'number' || !Number.isSafeInteger(proliteSeats) || proliteSeats < 0) {
    throw new ServiceError(400, 'Premium 席位数必须为非负整数');
  }
  const totalFixed = defaultSeats + proliteSeats;
  if (totalFixed < 1) {
    throw new ServiceError(400, '调整后的固定席位总数至少为 1');
  }
  return { default: defaultSeats, prolite: proliteSeats, totalFixed };
}

export function assertSeatAdjustmentSafetyGate(
  requested: { default: number; prolite: number; totalFixed: number },
  occupied: { default: number; prolite: number; totalFixed: number }
): void {
  if (requested.default < occupied.default) {
    throw new ServiceError(
      409,
      `目标 Standard 席位数 (${requested.default}) 不能小于当前已占用固定席位数 (${occupied.default})，请先移除成员或撤销邀请`
    );
  }
  if (requested.prolite < occupied.prolite) {
    throw new ServiceError(
      409,
      `目标 Premium 席位数 (${requested.prolite}) 不能小于当前已占用席位数 (${occupied.prolite})，请先调整成员席位`
    );
  }
  if (requested.totalFixed < occupied.totalFixed) {
    throw new ServiceError(
      409,
      `目标固定席位总数 (${requested.totalFixed}) 不能小于当前已占用固定席位数 (${occupied.totalFixed})`
    );
  }
}

export function buildAdminBillingSnapshotPayload(bundle: AdminPortalBillingBundle): Record<string, unknown> {
  const overviewBilling = bundle.overviewDetails.billing;
  const seatTypeCounts = overviewBilling?.seat_type_counts ?? overviewBilling?.subscription?.assigned;
  const transactions = bundle.transactionHistory?.transactions ?? [];
  const invoices = {
    data: transactions.map((tx) => ({
      id: tx.id,
      amount: tx.amount,
      amount_due: tx.amount,
      currency: tx.currency,
      status: tx.status,
      created_at: tx.created_at,
      invoice_url: tx.invoice_url,
      hosted_invoice_url: tx.invoice_url,
      product: tx.product
    }))
  };
  const upcomingInvoice = buildSyntheticUpcomingInvoice(bundle.billingSchedule, bundle.subscription);
  return {
    source: 'admin_portal',
    invoices,
    ...(upcomingInvoice ? { upcomingInvoice } : {}),
    ...(bundle.paymentMethods ? { paymentMethods: bundle.paymentMethods } : {}),
    ...(seatTypeCounts ? { seatTypeCounts } : {}),
    adminSubscription: bundle.subscription,
    adminOverview: bundle.overviewDetails,
    ...(bundle.overviewCore ? { adminOverviewCore: bundle.overviewCore } : {}),
    ...(bundle.billingSchedule ? { billingSchedule: bundle.billingSchedule } : {}),
    ...(bundle.seatPreferences ? { seatPreferences: bundle.seatPreferences } : {}),
    ...(bundle.wallet ? { wallet: bundle.wallet } : {}),
    ...(bundle.autoReload ? { autoReload: bundle.autoReload } : {})
  };
}

function buildSyntheticUpcomingInvoice(
  schedule: AdminPortalBillingScheduleResponse | null,
  subscription: AdminPortalBillingSubscriptionResponse
): Record<string, unknown> | undefined {
  if (!schedule || subscription.will_renew === false) return undefined;
  const interval = schedule.current_price_interval === 'year' ? 'year' : 'month';
  const renewalBucket = interval === 'year' ? schedule.renewal?.year : schedule.renewal?.month;
  const subtotal = finite(renewalBucket?.amount) ?? finite(schedule.current?.amount);
  if (subtotal === undefined) return undefined;
  const minorExp = finite(schedule.minor_unit_exponent) ?? 2;
  const multiplier = Math.pow(10, minorExp);
  let fixedDiscountMinor = 0;
  for (const discount of schedule.applied_discounts ?? []) {
    if (discount.discount_type === 'fixed' && typeof discount.amount === 'number' && Number.isFinite(discount.amount)) {
      fixedDiscountMinor += Math.round(discount.amount * multiplier);
    }
  }
  const amountDue = Math.max(0, subtotal - fixedDiscountMinor);
  const renewalSeats = schedule.renewal?.seat_counts ?? schedule.current?.seat_counts;
  const totalSeats = (finite(renewalSeats?.default) ?? 0) + (finite(renewalSeats?.prolite) ?? 0);
  const unitAmount = finite(schedule.plan_seat_prices?.current_unit?.default) ?? finite(schedule.monthly_seat_prices?.default);
  return {
    id: 'admin-portal-upcoming',
    status: 'draft',
    subtotal,
    amount_due: amountDue,
    currency: (schedule.currency ?? 'USD').toLowerCase(),
    period_end: schedule.effective_on ?? subscription.active_until ?? undefined,
    billing_reason: 'subscription_cycle',
    lines: {
      data: [{
        description: 'ChatGPT Business (admin.openai.com)',
        quantity: totalSeats > 0 ? totalSeats : undefined,
        price: unitAmount !== undefined ? { unit_amount: unitAmount } : undefined
      }]
    }
  };
}

export function buildAdminSubscriptionSnapshot(bundle: AdminPortalBillingBundle): {
  account: Pick<ChatGptAccountCheckEntry, 'planType' | 'workspaceName' | 'nextRenewalOn'>;
  subscription: ChatGptSubscriptionResponse;
} {
  const overviewSub = bundle.overviewDetails.billing?.subscription;
  const adminSub = bundle.subscription;
  const schedule = bundle.billingSchedule;
  const seatCapacities = overviewSub?.seat_capacity ?? [];

  let entitledFromCapacity = 0;
  let hasCapacityFact = false;
  for (const entry of seatCapacities) {
    if ((entry.type === 'default' || entry.type === 'prolite') && typeof entry.paid === 'number' && Number.isSafeInteger(entry.paid)) {
      entitledFromCapacity += entry.paid;
      hasCapacityFact = true;
    }
  }
  const scheduleCounts = schedule?.current?.seat_counts;
  const entitledFromSchedule = scheduleCounts
    ? (finite(scheduleCounts.default) ?? 0) + (finite(scheduleCounts.prolite) ?? 0)
    : undefined;

  const seatsEntitled = hasCapacityFact
    ? entitledFromCapacity
    : finite(overviewSub?.seats_entitled) ?? (entitledFromSchedule && entitledFromSchedule > 0 ? entitledFromSchedule : undefined);

  const assigned = overviewSub?.assigned;
  const assignedFixed = assigned ? (finite(assigned.default) ?? 0) + (finite(assigned.prolite) ?? 0) : undefined;
  const seatsInUse = finite(adminSub.member_count) ?? finite(overviewSub?.seats_in_use) ?? assignedFixed;

  const rawPlanType = adminSub.is_usage_based === true
    ? 'business_usage_based'
    : text(overviewSub?.plan_type) ?? 'team';
  const activeUntil = text(adminSub.active_until) ?? text(overviewSub?.active_until);
  const activeStart = text(overviewSub?.active_start);
  const willRenew = typeof adminSub.will_renew === 'boolean'
    ? adminSub.will_renew
    : typeof overviewSub?.will_renew === 'boolean'
      ? overviewSub.will_renew
      : undefined;

  return {
    account: {
      planType: rawPlanType,
      workspaceName: text(adminSub.workspace_name),
      nextRenewalOn: activeUntil
    },
    subscription: {
      id: text(adminSub.subscription_id) ?? text(overviewSub?.id),
      plan_type: rawPlanType,
      ...(seatsEntitled !== undefined && seatsEntitled >= 1 ? { seats_entitled: seatsEntitled } : {}),
      ...(seatsInUse !== undefined ? { seats_in_use: seatsInUse } : {}),
      ...(seatCapacities.length > 0 ? { seat_capacity: seatCapacities } : {}),
      ...(activeStart ? { active_start: activeStart } : {}),
      ...(activeUntil ? { active_until: activeUntil } : {}),
      ...(text(overviewSub?.billing_period) ? { billing_period: text(overviewSub?.billing_period) } : {}),
      ...(text(overviewSub?.scheduled_billing_period) ? { scheduled_billing_period: text(overviewSub?.scheduled_billing_period) } : {}),
      ...(willRenew !== undefined ? { will_renew: willRenew } : {}),
      ...(text(adminSub.cancellation_outcome ?? overviewSub?.cancellation_outcome)
        ? { cancellation_outcome: text(adminSub.cancellation_outcome ?? overviewSub?.cancellation_outcome) }
        : {}),
      ...(text(overviewSub?.billing_currency ?? schedule?.currency)
        ? { billing_currency: text(overviewSub?.billing_currency ?? schedule?.currency) }
        : {}),
      ...(typeof (adminSub.is_delinquent ?? overviewSub?.is_delinquent) === 'boolean'
        ? { is_delinquent: Boolean(adminSub.is_delinquent ?? overviewSub?.is_delinquent) }
        : {})
    }
  };
}

export function buildSeatAdjustPreviewView(input: {
  flowId: string;
  mutationAttemptId: string;
  preview: AdminPortalSeatPreviewResponse;
  occupied: { default: number; prolite: number; totalFixed: number };
  requested: { default: number; prolite: number; totalFixed: number };
}): WorkspaceSeatAdjustPreviewView {
  const { flowId, mutationAttemptId, preview, occupied, requested } = input;
  return {
    flowId,
    mutationAttemptId,
    currency: (text(preview.currency) ?? 'USD').toUpperCase(),
    ...(text(preview.change_effective_at) ? { changeEffectiveAt: text(preview.change_effective_at) } : {}),
    ...(preview.effective_on !== undefined ? { effectiveOn: preview.effective_on } : {}),
    ...(preview.proration_quote_id !== undefined ? { prorationQuoteId: preview.proration_quote_id } : {}),
    ...(preview.operation_requires_payment !== undefined ? { operationRequiresPayment: preview.operation_requires_payment } : {}),
    amountDue: parseAmountBreakdown(preview.amount_due),
    ...(finite(preview.applied_balance) !== undefined ? { appliedBalance: finite(preview.applied_balance) } : {}),
    currentRecurring: parseRecurringSummary(preview.current_recurring),
    proposedRecurring: parseRecurringSummary(preview.proposed_recurring),
    ...(preview.default_payment_method ? {
      defaultPaymentMethod: {
        ...(text(preview.default_payment_method.card_brand) ? { brand: text(preview.default_payment_method.card_brand) } : {}),
        ...(text(preview.default_payment_method.card_last4) ? { last4: text(preview.default_payment_method.card_last4) } : {})
      }
    } : {}),
    occupiedSeats: occupied,
    requestedSeats: requested
  };
}

function parseAmountBreakdown(value?: { amount?: number; tax_amount?: number; amount_excluding_tax?: number }): WorkspaceSeatAmountBreakdownView {
  return {
    amount: finite(value?.amount) ?? 0,
    taxAmount: finite(value?.tax_amount) ?? 0,
    amountExcludingTax: finite(value?.amount_excluding_tax) ?? finite(value?.amount) ?? 0
  };
}

function parseRecurringSummary(value?: AdminPortalSeatRecurringSummary): WorkspaceSeatRecurringSummaryView {
  const seatQuantities = (value?.seat_quantities ?? [])
    .filter((item): item is { seat_type: 'default' | 'prolite'; quantity: number } =>
      (item.seat_type === 'default' || item.seat_type === 'prolite') && typeof item.quantity === 'number'
    )
    .map((item) => ({ seatType: item.seat_type, quantity: item.quantity }));
  const lineItems = (value?.line_items ?? [])
    .filter((item): item is { seat_type: 'default' | 'prolite'; quantity: number; unit_amount: number; subtotal_amount: number; tax_behavior?: string } =>
      (item.seat_type === 'default' || item.seat_type === 'prolite')
      && typeof item.quantity === 'number'
      && typeof item.unit_amount === 'number'
      && typeof item.subtotal_amount === 'number'
    )
    .map((item) => ({
      seatType: item.seat_type,
      quantity: item.quantity,
      unitAmount: item.unit_amount,
      subtotalAmount: item.subtotal_amount,
      ...(text(item.tax_behavior) ? { taxBehavior: text(item.tax_behavior) } : {})
    }));
  return {
    ...(text(value?.price_interval) ? { priceInterval: text(value?.price_interval) } : {}),
    seatQuantities,
    subtotalAmount: finite(value?.subtotal_amount) ?? 0,
    discountAmount: finite(value?.discount_amount) ?? 0,
    amountDue: parseAmountBreakdown(value?.amount_due),
    lineItems
  };
}
