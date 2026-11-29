import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Pool } from 'pg';
import { createDatabase } from './connection.js';
import { migrateToLatest } from './migrator.js';
import { AccountRepository } from '../repositories/accountRepository.js';
import { WorkspaceRepository } from '../repositories/workspaceRepository.js';
import { SessionRepository } from '../repositories/sessionRepository.js';
import { SecretCipher } from '../secretCipher.js';
import { buildUnifiedApp } from '../unifiedApp.js';
import { ArtifactStore } from '../artifactStore.js';
import { hashPassword } from '../auth/password.js';
import type { HttpRequest, HttpResponse, Transport } from '../transport.js';

const adminUrl = process.env.TEAMMGR_TEST_ADMIN_DATABASE_URL;

test('Admin Console Session、账单新接口与席位数调整集成流程', { skip: !adminUrl, timeout: 60_000 }, async () => {
  const databaseName = `team_manager_admin_portal_${randomUUID().replaceAll('-', '')}`;
  const admin = new Pool({ connectionString: adminUrl, max: 1 });
  const databaseUrl = databaseUrlFor(adminUrl!, databaseName);
  try {
    await admin.query(`create database ${quoteIdentifier(databaseName)}`);
    const db = createDatabase({ connectionString: databaseUrl, applicationName: 'team-manager-admin-portal-test' });
    try {
      await migrateToLatest(db);
      const dataDir = await mkdtemp(join(tmpdir(), 'tm-admin-portal-'));
      const cipherKey = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
      const cipher = new SecretCipher(cipherKey, 'v1');
      const accounts = new AccountRepository(db);
      const workspaces = new WorkspaceRepository(db);
      const sessions = new SessionRepository(db, cipher);

      const group = await accounts.createGroup('AdminPortalTest');
      const owner = await accounts.create({ email: 'owner-admin@example.com', groupId: group.id, remoteUserId: 'user-owner-1' });
      const fallbackOwner = await accounts.create({ email: 'fallback-owner@example.com', groupId: group.id });
      const legacyOwner = await accounts.create({ email: 'legacy-owner@example.com', groupId: group.id });
      const workspaceExtId = '11111111-1111-4111-8111-111111111111';
      const workspace = await workspaces.upsert({ externalId: workspaceExtId, name: 'Example Org', normalizedPlan: 'business' });
      await workspaces.upsertMembership({
        workspaceId: workspace.id, accountId: owner.account.id, remoteUserId: 'user-owner-1',
        email: owner.account.email, normalizedRole: 'owner', seatType: 'default', observedAt: new Date(), source: 'test'
      });
      await workspaces.upsertMembership({
        workspaceId: workspace.id, accountId: fallbackOwner.account.id, remoteUserId: 'user-fallback-member-1',
        email: fallbackOwner.account.email, normalizedRole: 'owner', seatType: 'default', observedAt: new Date(), source: 'test'
      });
      await workspaces.upsertMembership({
        workspaceId: workspace.id, accountId: legacyOwner.account.id, remoteUserId: 'user-legacy-1',
        email: legacyOwner.account.email, normalizedRole: 'owner', seatType: 'default', observedAt: new Date(), source: 'test'
      });

      await sessions.replaceCurrent({
        accountId: legacyOwner.account.id,
        personalSpaceId: legacyOwner.personalSpace.id,
        session: {
          user: { email: legacyOwner.account.email },
          account: { id: workspaceExtId, structure: 'workspace' },
          accessToken: 'legacy-workspace-token'
        },
        source: 'test'
      });

      let renewalSeatCount = 3;
      const seenRequests: HttpRequest[] = [];
      const transport: Transport = {
        async fetch(req: HttpRequest): Promise<HttpResponse> {
          seenRequests.push(req);
          if (req.baseUrl === 'https://admin.openai.com') {
            if (req.headers['Sec-Fetch-Dest'] !== 'empty' || req.headers['Sec-Fetch-Mode'] !== 'cors' || req.headers['Sec-Fetch-Site'] !== 'same-origin') {
              return { status: 403, body: JSON.stringify({ error: { code: 'untrusted_request_origin', message: 'Missing Sec-Fetch headers.' } }) };
            }
            if (req.method !== 'GET' && req.headers.Origin !== 'https://admin.openai.com') {
              return { status: 403, body: JSON.stringify({ error: { code: 'untrusted_request_origin', message: 'The request must originate from the Admin Portal.' } }) };
            }
            if (req.headers.Cookie?.includes('expired_token')) {
              return { status: 401, body: JSON.stringify({ error: { code: 'authentication_required', message: 'Authentication is required.' } }) };
            }
            if (req.headers.Cookie?.includes('probe_failed_token')) {
              if (req.path === '/auth/workspace-token') {
                return { status: 403, body: JSON.stringify({ error: { code: 'untrusted_request_origin', message: 'The request must originate from the Admin Portal.' } }) };
              }
              return { status: 409, body: JSON.stringify({ error: { code: 'user_context_mismatch', message: 'The authenticated user has changed.' }, redirectTo: '/' }) };
            }
            if (req.path === '/auth/workspace-token') {
              assert.equal('x-admin-portal-client' in req.headers, false);
              assert.equal('x-admin-portal-tenant' in req.headers, false);
              assert.equal('x-admin-portal-user' in req.headers, false);
              const userId = req.headers.Cookie?.includes('fallback_token') ? 'user-fallback-member-1' : 'user-owner-1';
              return {
                status: 200,
                body: JSON.stringify({ enabled: true, exchanged: false, userId, tenantId: 'tenant_example', workspaceId: workspaceExtId })
              };
            }
            if (req.headers['x-admin-portal-client'] === 'csr' && !req.headers['x-admin-portal-user']) {
              return { status: 409, body: JSON.stringify({ error: { code: 'user_context_mismatch', message: 'The authenticated user has changed. Reload the page to continue.' }, redirectTo: '/' }) };
            }
            if (req.path.includes('/switcher-directory')) {
              const actorId = req.headers.Cookie?.includes('fallback_token') ? 'user-fallback-member-1' : 'user-owner-1';
              return {
                status: 200,
                headers: [['set-cookie', 'oai-access-token.g1=rotated_after_check; Path=/; HttpOnly']],
                body: JSON.stringify({ actorId, tenantId: 'tenant_example', workspaceId: workspaceExtId })
              };
            }
            if (req.path.endsWith('/billing/subscription')) {
              return {
                status: 200,
                body: JSON.stringify({
                  subscription_id: 'sub-example',
                  workspace_name: 'Example Org',
                  member_count: 2,
                  will_renew: true,
                  active_until: '2026-11-29T01:54:09Z',
                  is_usage_based: false,
                  is_delinquent: false
                })
              };
            }
            if (req.path.includes('/billing?view=overview_details')) {
              return {
                status: 200,
                body: JSON.stringify({
                  billing: {
                    seat_type_counts: { default: 2, prolite: 0, usage_based: 0 },
                    subscription: {
                      id: 'sub-example',
                      plan_type: 'team',
                      seat_capacity: [
                        {
                          type: 'default',
                          paid: 3,
                          renewal_requested: renewalSeatCount,
                          pending_unoccupied_removal: renewalSeatCount < 3 ? 3 - renewalSeatCount : 0
                        },
                        { type: 'prolite', paid: 0, renewal_requested: 0, pending_unoccupied_removal: 0 }
                      ],
                      assigned: { default: 2, prolite: 0, usage_based: 0 },
                      billing_period: 'monthly',
                      billing_currency: 'AUD',
                      active_start: '2026-09-29T01:54:09Z',
                      active_until: '2026-11-29T01:54:09Z',
                      will_renew: true
                    },
                    seat_options: { minimum_total_seats: 1, maximum_total_seats: 200, include_premium: true, can_manage_seats: true }
                  }
                })
              };
            }
            if (req.path.includes('/billing?view=overview_core')) {
              return { status: 200, body: JSON.stringify({ billing: { workspace_id: workspaceExtId } }) };
            }
            if (req.path.endsWith('/billing/billing-schedule')) {
              return {
                status: 200,
                body: JSON.stringify({
                  subscription_id: 'sub-example',
                  currency: 'AUD',
                  current_price_interval: 'month',
                  effective_on: '2026-11-29T01:54:09Z',
                  minor_unit_exponent: 2,
                  current: { amount: 4275, seat_counts: { default: 3, prolite: 0 } },
                  renewal: {
                    seat_counts: { default: renewalSeatCount, prolite: 0 },
                    month: { amount: renewalSeatCount * 1425 }
                  },
                  applied_discounts: [{
                    discount_type: 'fixed',
                    amount: 35,
                    duration_num_periods: 48,
                    discount_expires_at: '2030-09-29T01:54:09+00:00',
                    promo_campaign_id: 'promo-partner-demo-AU-AUD'
                  }]
                })
              };
            }
            if (req.path.endsWith('/billing/payment-methods')) {
              return {
                status: 200,
                body: JSON.stringify({
                  payment_methods: [{ id: 'pm_1', type: 'card', card: { brand: 'visa', exp_month: 12, exp_year: 2030, last4: '4242' } }],
                  default_payment_method_id: 'pm_1'
                })
              };
            }
            if (req.path.includes('/billing/transaction-history')) {
              return {
                status: 200,
                body: JSON.stringify({
                  transactions: [{
                    type: 'invoice',
                    id: 'in_admin_1',
                    created_at: '2026-10-29T01:54:31Z',
                    amount: 775,
                    currency: 'aud',
                    status: 'paid',
                    invoice_url: 'https://invoice.stripe.com/i/admin-test',
                    product: { type: 'subscription', plan: 'chatgptteamplan' }
                  }]
                })
              };
            }
            if (req.path.endsWith('/billing/seat-preferences')) {
              return { status: 200, body: JSON.stringify({ default_seat_type: 'default', auto_accept_requests: false, auto_approve_seat_upgrades: false }) };
            }
            if (req.path.endsWith('/billing/wallet')) {
              return { status: 200, body: JSON.stringify({ display_currency: 'aud', customer_balance: { balance: 0, currency: 'aud', refreshed_at: '2026-11-28T14:30:04Z' } }) };
            }
            if (req.path.endsWith('/billing/auto-reload')) {
              return { status: 200, body: JSON.stringify({ settings: { is_enabled: false } }) };
            }
            if (req.path.endsWith('/billing/seats/preview')) {
              return {
                status: 200,
                body: JSON.stringify({
                  amount_due: { amount: 775, tax_amount: 0, amount_excluding_tax: 775 },
                  applied_balance: 0,
                  currency: 'aud',
                  change_effective_at: 'renewal',
                  current_recurring: {
                    price_interval: 'month',
                    seat_quantities: [{ seat_type: 'default', quantity: 3 }, { seat_type: 'prolite', quantity: 0 }],
                    subtotal_amount: 4275,
                    discount_amount: 3500,
                    amount_due: { amount: 775, tax_amount: 0, amount_excluding_tax: 775 }
                  },
                  proposed_recurring: {
                    price_interval: 'month',
                    seat_quantities: [{ seat_type: 'default', quantity: 2 }, { seat_type: 'prolite', quantity: 0 }],
                    subtotal_amount: 2850,
                    discount_amount: 2850,
                    amount_due: { amount: 0, tax_amount: 0, amount_excluding_tax: 0 }
                  },
                  default_payment_method: { card_brand: 'visa', card_last4: '4242' },
                  proration_quote_id: null
                })
              };
            }
            if (req.path.endsWith('/billing/seats/update')) {
              const body = JSON.parse(req.body ?? '{}') as { updated_seat_quantities?: Array<{ seat_type: string; quantity: number }> };
              const nextDefault = body.updated_seat_quantities?.find((item) => item.seat_type === 'default')?.quantity;
              if (typeof nextDefault === 'number') renewalSeatCount = nextDefault;
              return { status: 200, body: '{}' };
            }
          }

          // Legacy chatgpt.com/backend-api/* endpoints
          if (req.path.startsWith('/backend-api/invoices/upcoming')) {
            return { status: 200, body: JSON.stringify({ id: 'upcoming_legacy', amount_due: 775, currency: 'aud', status: 'draft' }) };
          }
          if (req.path.startsWith('/backend-api/invoices')) {
            return { status: 200, body: JSON.stringify({ data: [{ id: 'in_legacy_1', amount_due: 775, currency: 'aud', status: 'paid' }] }) };
          }
          if (req.path.startsWith('/backend-api/payments/payment_methods')) {
            return { status: 200, body: JSON.stringify({ payment_methods: [{ id: 'pm_legacy', brand: 'visa', last4: '1111', is_default: true }] }) };
          }
          if (req.path.startsWith('/backend-api/payments/billing_info')) {
            return { status: 200, body: JSON.stringify({ name: 'Legacy Org' }) };
          }
          if (req.path.includes('/users/seat_type_counts')) {
            return { status: 200, body: JSON.stringify({ default: 2, usage_based: 0, prolite: 0 }) };
          }
          if (req.path.startsWith('/backend-api/accounts/check')) {
            return {
              status: 200,
              body: JSON.stringify({
                accounts: {
                  [workspaceExtId]: {
                    account: { account_id: workspaceExtId, name: 'Example Org', plan_type: 'team', structure: 'workspace' }
                  }
                }
              })
            };
          }
          if (req.path.startsWith('/backend-api/subscriptions')) {
            return {
              status: 200,
              body: JSON.stringify({ plan_type: 'team', seats_entitled: 3, seats_in_use: 2, will_renew: true, active_until: '2026-11-29T01:54:09Z' })
            };
          }
          return { status: 404, body: '{}' };
        }
      };

      const app = await buildUnifiedApp({
        config: {
          port: 0,
          dataDir,
          artifactDir: join(dataDir, 'artifacts'),
          databaseUrl,
          dataEncryptionKey: cipherKey,
          dataEncryptionKeyVersion: 'v1',
          adminUsername: 'admin',
          adminPasswordHash: await hashPassword('secret'),
          jwtSecret: 'test-jwt-secret-0123456789abcdef',
          jwtIssuer: 'team-manager-test',
          apiToken: 'test-api-token',
          allowedOrigins: [],
          webDistDir: join(dataDir, 'no-web-dist')
        },
        database: db,
        artifactStore: new ArtifactStore(join(dataDir, 'artifacts')),
        transport
      });

      const authHeaders = { Authorization: 'Bearer test-api-token', 'Content-Type': 'application/json' };
      const reqJson = async (method: string, path: string, body?: unknown) => {
        const res = await app.request(path, {
          method,
          headers: authHeaders,
          ...(body === undefined ? {} : { body: JSON.stringify(body) })
        });
        return { status: res.status, json: await res.json() as any };
      };

      // 1. 尚无 Admin Console Session 时，存量账号走 chatgpt.com 平滑回退
      const legacyRefresh = await reqJson('POST', `/api/workspaces/${workspace.id}/billing/refresh`, { executorAccountId: legacyOwner.account.id });
      assert.equal(legacyRefresh.status, 200);
      const legacyBilling = await reqJson('GET', `/api/workspaces/${workspace.id}/billing`);
      assert.equal(legacyBilling.json.data.source, 'chatgpt_backend');
      assert.equal(legacyBilling.json.data.invoices[0].externalId, 'in_legacy_1');

      // 2. 导入 Admin Console Session 并校验状态不暴露明文
      const saveAdmin = await reqJson('PUT', `/api/accounts/${owner.account.id}/admin-session`, {
        raw: 'admin-portal-auth-cookie-generation=g1; oai-access-token.g1=initial_token; __session.g1=sess_1'
      });
      assert.equal(saveAdmin.status, 200);
      assert.equal(saveAdmin.json.data.configured, true);
      assert.equal(saveAdmin.json.data.cookieCount, 3);
      assert.equal(saveAdmin.json.data.hasAuthCookie, true);
      assert.equal(JSON.stringify(saveAdmin.json).includes('initial_token'), false);

      // 3. 检查有效性并验证 Set-Cookie 自动轮换写回数据库
      const checkRes = await reqJson('POST', `/api/accounts/${owner.account.id}/admin-session/check`, {});
      assert.equal(checkRes.status, 200);
      assert.equal(checkRes.json.data.valid, true);
      assert.equal(checkRes.json.data.tenantId, 'tenant_example');
      const storedAfterRotate = await sessions.getAdminSession(owner.account.id);
      assert.equal(storedAfterRotate?.cookies['oai-access-token.g1'], 'rotated_after_check');

      // 4. 安全闸门：目标固定席位数小于已占用数（1 < 3）被拦截
      const blockedPreview = await reqJson('POST', `/api/workspaces/${workspace.id}/seats/preview`, {
        executorAccountId: owner.account.id,
        defaultSeats: 1,
        proliteSeats: 0
      });
      assert.equal(blockedPreview.status, 409);
      assert.match(blockedPreview.json.error, /不能小于当前已占用固定席位数/);

      // 5. 拒绝跳过预览直接提交 update
      const skippedPreview = await reqJson('POST', `/api/workspaces/${workspace.id}/seats/update`, {
        executorAccountId: owner.account.id,
        defaultSeats: 2,
        proliteSeats: 0
      });
      assert.equal(skippedPreview.status, 400);

      // 移除 fallbackOwner 的成员关系后再测 3 -> 2 缩减，确保本地已占用席位为 2
      await db.updateTable('workspace_memberships').set({ status: 'removed' })
        .where('workspace_id', '=', workspace.id).where('account_id', '=', fallbackOwner.account.id).execute();

      // 6. 正常预览 3 -> 2（下期 0 元续费）
      const previewRes = await reqJson('POST', `/api/workspaces/${workspace.id}/seats/preview`, {
        executorAccountId: owner.account.id,
        defaultSeats: 2,
        proliteSeats: 0
      });
      assert.equal(previewRes.status, 200);
      assert.equal(previewRes.json.data.proposedRecurring.amountDue.amount, 0);
      assert.equal(previewRes.json.data.changeEffectiveAt, 'renewal');

      // 7. 确认提交 3 -> 2 并自动刷新订阅与账单（含折扣与待生效席位变更）
      const updateRes = await reqJson('POST', `/api/workspaces/${workspace.id}/seats/update`, {
        executorAccountId: owner.account.id,
        defaultSeats: 2,
        proliteSeats: 0,
        flowId: previewRes.json.data.flowId,
        mutationAttemptId: previewRes.json.data.mutationAttemptId,
        prorationQuoteId: previewRes.json.data.prorationQuoteId
      });
      assert.equal(updateRes.status, 200);
      assert.equal(updateRes.json.data.accepted, true);
      assert.equal(updateRes.json.data.refreshed, true);
      assert.equal(updateRes.json.data.billing.source, 'admin_portal');
      assert.equal(updateRes.json.data.billing.appliedDiscounts[0].amount, 35);
      assert.equal(updateRes.json.data.billing.upcomingSeatChanges[0].currentQuantity, 3);
      assert.equal(updateRes.json.data.billing.upcomingSeatChanges[0].renewalQuantity, 2);
      assert.equal(updateRes.json.data.billing.upcomingSeatChanges[0].delta, -1);
      assert.equal(updateRes.json.data.billing.invoices[0].hostedInvoiceUrl, 'https://invoice.stripe.com/i/admin-test');

      // 8. 验证审计日志已写入
      const activities = await reqJson('GET', `/api/accounts/${owner.account.id}/personal-space/activity`);
      assert.equal(activities.status, 200);
      assert.ok(activities.json.data.some((item: any) => item.kind === 'workspace_seats_updated'));

      // 9. 401 失效会话检查将状态标记为 invalid
      await reqJson('PUT', `/api/accounts/${owner.account.id}/admin-session`, {
        raw: 'oai-access-token.g1=expired_token'
      });
      const invalidCheck = await reqJson('POST', `/api/accounts/${owner.account.id}/admin-session/check`, {});
      assert.equal(invalidCheck.status, 200);
      assert.equal(invalidCheck.json.data.valid, false);
      assert.equal(invalidCheck.json.data.status.status, 'invalid');

      // 9.1 即使 Cookie 含有 oai-tenant.*，探针全部返回 403/409 时 checkAdminSession 必须返回 valid: false 且不标成 valid
      await reqJson('PUT', `/api/accounts/${owner.account.id}/admin-session`, {
        raw: 'oai-tenant.g1=tenant_example; oai-access-token.g1=probe_failed_token'
      });
      const probeFailedCheck = await reqJson('POST', `/api/accounts/${owner.account.id}/admin-session/check`, {});
      assert.equal(probeFailedCheck.status, 200);
      assert.equal(probeFailedCheck.json.data.valid, false);
      assert.notEqual(probeFailedCheck.json.data.status.status, 'valid');
      assert.match(probeFailedCheck.json.data.error, /403/);

      // 9.2 accounts.remote_user_id 为空时，从 workspace_memberships.remote_user_id 兜底取 actorId
      await db.updateTable('workspace_memberships').set({ status: 'active' })
        .where('workspace_id', '=', workspace.id).where('account_id', '=', fallbackOwner.account.id).execute();
      await reqJson('PUT', `/api/accounts/${fallbackOwner.account.id}/admin-session`, {
        raw: 'oai-tenant.g1=tenant_example; oai-access-token.g1=fallback_token'
      });
      const requestCountBeforeFallback = seenRequests.length;
      const fallbackBillingRefresh = await reqJson('POST', `/api/workspaces/${workspace.id}/billing/refresh`, {
        executorAccountId: fallbackOwner.account.id
      });
      assert.equal(fallbackBillingRefresh.status, 200);
      const fallbackRequests = seenRequests.slice(requestCountBeforeFallback).filter((item) => item.baseUrl === 'https://admin.openai.com');
      assert.ok(fallbackRequests.length > 0);
      assert.equal(fallbackRequests[0]?.path.includes('/switcher-directory'), true);
      assert.equal(fallbackRequests[0]?.headers['x-admin-portal-user'], 'user-fallback-member-1');
      assert.equal(fallbackRequests[0]?.headers['x-admin-portal-tenant'], 'tenant_example');

      // 10. 清除 Admin Session
      const clearRes = await reqJson('DELETE', `/api/accounts/${owner.account.id}/admin-session`);
      assert.equal(clearRes.status, 200);
      const afterClear = await reqJson('GET', `/api/accounts/${owner.account.id}/admin-session`);
      assert.equal(afterClear.json.data.configured, false);
      assert.equal(afterClear.json.data.status, 'missing');

      assert.ok(seenRequests.some((item) => item.upstream === 'openai-admin-portal'));
    } finally {
      await db.destroy();
    }
  } finally {
    await admin.query(`drop database if exists ${quoteIdentifier(databaseName)} with (force)`).catch(() => undefined);
    await admin.end();
  }
});

function databaseUrlFor(baseUrl: string, databaseName: string): string {
  const url = new URL(baseUrl);
  url.pathname = `/${databaseName}`;
  return url.toString();
}

function quoteIdentifier(identifier: string): string {
  return `"${identifier.replaceAll('"', '""')}"`;
}
