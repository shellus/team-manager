import type {
  AccountActivityView,
  AccountDeletionPreview,
  AccountDeletionResult,
  AccountGroupView,
  AdminPortalSessionCheckResult,
  AdminPortalSessionStatusView,
  AutomationOperationView,
  AccountWorkspaceRelationshipSyncResult,
  AccountWorkspaceJoinRequestResult,
  AddSubscriptionPaymentMethodRequest,
  ArtifactIndexView,
  BillingDetailView,
  BulkUpdateAccountsRequest,
  BulkUpdateAccountsResult,
  ChangePersonalSubscriptionRequest,
  GenerateWorkspaceOrderLinkRequest,
  CodexAuthStart,
  CredentialPoolGroupView,
  EditableMemberRole,
  NotificationDeliveryView,
  NotificationPolicyView,
  RemovedAccountWorkspaceRecordDeleteResult,
  SaveNotificationPolicyRequest,
  SubscriptionDetailView,
  SubscriptionPaymentMethodBindingResult,
  OperationDetailView,
  PersonalSpaceDetailView,
  PersonalSubscriptionChangePreviewView,
  PaymentMethodDefaults,
  QuarantinedCredentialClaimInput,
  ResidentialProxyConfig,
  SeatSlotMutationInput,
  SeatType,
  UnifiedAccountDetailView,
  UnifiedAccountSummaryView,
  WorkspaceDetailView,
  WorkspaceOrderLinkView,
  WorkspaceInvitationMutationInput,
  WorkspaceMemberRemovalResult,
  WorkspaceSettingMutationInput,
  WorkspacePromotionApplyResultView,
  WorkspacePromotionPreviewView,
  WorkspaceSeatAdjustPreviewRequest,
  WorkspaceSeatAdjustPreviewView,
  WorkspaceSeatAdjustUpdateRequest,
  WorkspaceSeatAdjustUpdateResultView,
  PromotionLookupView,
  RenewalOperationalOverviewView,
  SeatOperationalOverviewView,
  TeamOrderDashboardView,
  WorkspaceSummaryView,
} from '@team-manager/shared';
import { ApiError, expireAuthentication, getToken } from './api.js';

export interface PageResult<T> {
  items: T[];
  total?: number;
}
export interface JsonSnapshot {
  payload: Record<string, unknown>;
  observedAt?: string;
  raw?: unknown;
}
export type ArtifactView = ArtifactIndexView;
export type SeatSlotInput = SeatSlotMutationInput;
export type { AccountActivityView, CredentialPoolGroupView, NotificationDeliveryView, NotificationPolicyView, PersonalSpaceDetailView };
export type PersonalSpaceRefreshResource = 'subscription' | 'billing' | 'billingDetails' | 'paymentMethods' | 'quota' | 'settings';

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const token = getToken();
  const response = await fetch(`/api${path}`, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const payload = (await response.json().catch(() => ({}))) as {
    ok?: boolean;
    data?: T;
    error?: string;
    upstreamStatus?: number;
  };
  if (!response.ok || payload.ok !== true) {
    if (response.status === 401) expireAuthentication();
    throw new ApiError(response.status, payload.error ?? `请求失败 ${response.status}`, path, payload.upstreamStatus);
  }
  return payload.data as T;
}

async function requestBytes(method: string, path: string, body: Uint8Array, headers: Record<string, string>): Promise<{ id: string }> {
  const token = getToken();
  const response = await fetch(`/api${path}`, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: new Blob([body as Uint8Array<ArrayBuffer>]),
  });
  const payload = (await response.json().catch(() => ({}))) as {
    ok?: boolean;
    data?: string | { id: string };
    error?: string;
    upstreamStatus?: number;
  };
  if (!response.ok || payload.ok !== true) {
    if (response.status === 401) expireAuthentication();
    throw new ApiError(response.status, payload.error ?? `请求失败 ${response.status}`, path, payload.upstreamStatus);
  }
  return typeof payload.data === 'string' ? { id: payload.data } : payload.data!;
}
async function requestRaw(path: string): Promise<Blob> {
  const token = getToken();
  const response = await fetch(`/api${path}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (response.status === 401) expireAuthentication();
  if (!response.ok) {
    const text = await response.text();
    const payload = parseErrorPayload(text);
    throw new ApiError(response.status, payload?.error ?? text, path, payload?.upstreamStatus);
  }
  return response.blob();
}

function parseErrorPayload(value: string): { error?: string; upstreamStatus?: number } | undefined {
  try {
    const payload = JSON.parse(value) as unknown;
    return payload && typeof payload === 'object' && !Array.isArray(payload)
      ? payload as { error?: string; upstreamStatus?: number }
      : undefined;
  } catch {
    return undefined;
  }
}

export const unifiedApi = {
  groups: () => request<AccountGroupView[]>('GET', '/account-groups'),
  createGroup: (name: string) => request<AccountGroupView[]>('POST', '/account-groups', { name }),
  renameGroup: (id: string, name: string) => request<AccountGroupView[]>('PATCH', `/account-groups/${id}`, { name }),
  deleteGroup: (id: string) => request<AccountGroupView[]>('DELETE', `/account-groups/${id}`),
  reorderGroups: (ids: string[]) => request<AccountGroupView[]>('PUT', '/account-groups/order', { ids }),
  accounts: (query: URLSearchParams) => request<UnifiedAccountSummaryView[]>('GET', `/accounts?${query}`),
  account: (id: string) => request<UnifiedAccountDetailView>('GET', `/accounts/${id}`),
  accountWorkspace: (accountId: string, workspaceId: string) =>
    request<WorkspaceDetailView>('GET', `/accounts/${accountId}/workspaces/${workspaceId}`),
  setWorkspacePreferredManager: (accountId: string, workspaceId: string, preferredManagerAccountId: string) =>
    request<WorkspaceDetailView>('PATCH', `/accounts/${accountId}/workspaces/${workspaceId}/preferred-manager`, { preferredManagerAccountId }),
  syncAccountWorkspaces: (accountId: string) =>
    request<AccountWorkspaceRelationshipSyncResult>('POST', `/accounts/${accountId}/workspaces/sync`),
  requestWorkspaceJoin: (accountId: string, workspaceId: string) =>
    request<AccountWorkspaceJoinRequestResult>('POST', `/accounts/${accountId}/workspaces/join-request`, { workspaceId }),
  generateWorkspaceOrderLink: (accountId: string, body: GenerateWorkspaceOrderLinkRequest) =>
    request<WorkspaceOrderLinkView>('POST', `/accounts/${accountId}/workspace-order-link`, body),
  deleteRemovedAccountWorkspaceRecord: (accountId: string, workspaceId: string) =>
    request<RemovedAccountWorkspaceRecordDeleteResult>('DELETE', `/accounts/${accountId}/workspaces/${workspaceId}/removed-record`),
  createAccount: (body: Record<string, unknown>) => request<UnifiedAccountDetailView>('POST', '/accounts', body),
  updateAccount: (id: string, body: Record<string, unknown>) => request<UnifiedAccountDetailView>('PATCH', `/accounts/${id}`, body),
  bulkUpdateAccounts: (body: BulkUpdateAccountsRequest) => request<BulkUpdateAccountsResult>('PATCH', '/accounts/bulk', body),
  accountDeletionPreview: (id: string) => request<AccountDeletionPreview>('GET', `/accounts/${id}/deletion-preview`),
  deleteAccount: (id: string) => request<AccountDeletionResult>('DELETE', `/accounts/${id}`, { confirmLocalCascade: true }),
  changePersonalSubscription: (id: string, body: ChangePersonalSubscriptionRequest) => request<AutomationOperationView>('POST', `/accounts/${id}/personal-subscription`, body),
  previewPersonalSubscriptionChange: (id: string, targetPlan: ChangePersonalSubscriptionRequest['targetPlan']) =>
    request<PersonalSubscriptionChangePreviewView>('GET', `/accounts/${id}/personal-subscription/preview?targetPlan=${encodeURIComponent(targetPlan)}`),
  cancelPersonalRenewal: (id: string) => request<PersonalSpaceDetailView>('POST', `/accounts/${id}/personal-subscription/cancel-renewal`),
  residentialProxy: (id: string) => request<ResidentialProxyConfig | null>('GET', `/accounts/${id}/residential-proxy`),
  configureResidentialProxy: (id: string, body: ResidentialProxyConfig) => request<ResidentialProxyConfig>('PUT', `/accounts/${id}/residential-proxy`, body),
  clearResidentialProxy: (id: string) => request<{ cleared: true }>('DELETE', `/accounts/${id}/residential-proxy`),
  paymentMethodDefaults: (id: string) => request<PaymentMethodDefaults>('GET', `/accounts/${id}/payment-method-defaults`),
  accountSession: (id: string) => request<Record<string, unknown>>('GET', `/accounts/${id}/session`),
  accountAdminSession: (id: string) => request<AdminPortalSessionStatusView>('GET', `/accounts/${id}/admin-session`),
  saveAccountAdminSession: (id: string, body: unknown) => request<AdminPortalSessionStatusView>('PUT', `/accounts/${id}/admin-session`, body),
  clearAccountAdminSession: (id: string) => request<{ cleared: true }>('DELETE', `/accounts/${id}/admin-session`),
  checkAccountAdminSession: (id: string, workspaceId?: string) =>
    request<AdminPortalSessionCheckResult>('POST', `/accounts/${id}/admin-session/check`, workspaceId ? { workspaceId } : {}),
  personalSpace: (id: string) => request<PersonalSpaceDetailView>('GET', `/accounts/${id}/personal-space`),
  updatePersonalSettings: (id: string, body: Record<string, unknown>) => request<PersonalSpaceDetailView>('PATCH', `/accounts/${id}/personal-space/settings`, body),
  refreshPersonalSpace: (id: string, resource?: PersonalSpaceRefreshResource) => request<PersonalSpaceDetailView>('POST', `/accounts/${id}/personal-space/refresh`, resource ? { resources: [resource] } : {}),
  accountActivity: (id: string) => request<AccountActivityView[]>('GET', `/accounts/${id}/personal-space/activity`),
  addPersonalSpacePaymentMethod: (id: string, body: AddSubscriptionPaymentMethodRequest) => request<SubscriptionPaymentMethodBindingResult>('POST', `/accounts/${id}/personal-space/payment-methods`, body),
  setPersonalSpaceDefaultPaymentMethod: (id: string, paymentMethodId: string) =>
    request<SubscriptionPaymentMethodBindingResult>('POST', `/accounts/${id}/personal-space/payment-methods/${encodeURIComponent(paymentMethodId)}/default`),
  removePersonalSpacePaymentMethod: (id: string, paymentMethodId: string) =>
    request<SubscriptionPaymentMethodBindingResult>('DELETE', `/accounts/${id}/personal-space/payment-methods/${encodeURIComponent(paymentMethodId)}`),
  operation: (id: string) => request<OperationDetailView>('GET', `/operations/${id}`),
  deleteOperation: (id: string) => request<boolean>('DELETE', `/operations/${id}`),
  workspaces: (query = '') => request<WorkspaceSummaryView[]>('GET', `/workspaces${query ? `?query=${encodeURIComponent(query)}` : ''}`),
  refreshWorkspacePeople: (id: string, executorAccountId: string) => request<WorkspaceDetailView>('POST', `/workspaces/${id}/people/refresh`, { executorAccountId }),
  refreshWorkspaceSettings: (id: string, executorAccountId: string) => request<WorkspaceDetailView>('POST', `/workspaces/${id}/settings/refresh`, { executorAccountId }),
  renameWorkspace: (id: string, executorAccountId: string, name: string) => request<WorkspaceDetailView>('PATCH', `/workspaces/${id}`, { executorAccountId, name }),
  invite: (id: string, body: WorkspaceInvitationMutationInput & { executorAccountId: string }) => request<unknown>('POST', `/workspaces/${id}/invitations`, body),
  revokeInvitation: (id: string, executorAccountId: string, email: string) =>
    request<unknown>('DELETE', `/workspaces/${id}/invitations`, {
      executorAccountId,
      email,
    }),
  updateMemberRole: (id: string, remoteUserId: string, executorAccountId: string, role: EditableMemberRole) =>
    request<WorkspaceDetailView>('PATCH', `/workspaces/${id}/members/${encodeURIComponent(remoteUserId)}`, { executorAccountId, role }),
  updateMemberSeat: (id: string, remoteUserId: string, executorAccountId: string, seat: SeatType) =>
    request<WorkspaceDetailView>('PATCH', `/workspaces/${id}/members/${encodeURIComponent(remoteUserId)}`, { executorAccountId, seat }),
  updateWorkspaceSetting: (id: string, executorAccountId: string, input: WorkspaceSettingMutationInput) =>
    request<WorkspaceDetailView>('PATCH', `/workspaces/${id}/settings`, { executorAccountId, ...input }),
  removeMember: (id: string, remoteUserId: string, executorAccountId: string) => request<WorkspaceMemberRemovalResult>('DELETE', `/workspaces/${id}/members/${encodeURIComponent(remoteUserId)}`, { executorAccountId }),
  workspaceBilling: (id: string, executorAccountId?: string) =>
    request<BillingDetailView | undefined>('GET', `/workspaces/${id}/billing${executorAccountId ? `?executorAccountId=${encodeURIComponent(executorAccountId)}` : ''}`),
  refreshWorkspaceBilling: (id: string, executorAccountId: string) => request<WorkspaceDetailView>('POST', `/workspaces/${id}/billing/refresh`, { executorAccountId }),
  workspaceInvoice: (id: string, invoiceId: string) => request<Record<string, unknown>>('GET', `/workspaces/${id}/billing/invoices/${encodeURIComponent(invoiceId)}`),
  workspaceSubscription: (id: string, executorAccountId?: string) =>
    request<SubscriptionDetailView | undefined>('GET', `/workspaces/${id}/subscription${executorAccountId ? `?executorAccountId=${encodeURIComponent(executorAccountId)}` : ''}`),
  cancelWorkspaceRenewal: (id: string, executorAccountId: string) =>
    request<SubscriptionDetailView>('POST', `/workspaces/${id}/subscription/cancel-renewal`, { executorAccountId }),
  addWorkspacePaymentMethod: (id: string, executorAccountId: string, body: AddSubscriptionPaymentMethodRequest) =>
    request<SubscriptionPaymentMethodBindingResult>('POST', `/workspaces/${id}/payment-methods`, { executorAccountId, ...body }),
  setWorkspaceDefaultPaymentMethod: (id: string, executorAccountId: string, paymentMethodId: string) =>
    request<SubscriptionPaymentMethodBindingResult>('POST', `/workspaces/${id}/payment-methods/${encodeURIComponent(paymentMethodId)}/default`, { executorAccountId }),
  removeWorkspacePaymentMethod: (id: string, executorAccountId: string, paymentMethodId: string) =>
    request<SubscriptionPaymentMethodBindingResult>('DELETE', `/workspaces/${id}/payment-methods/${encodeURIComponent(paymentMethodId)}`, { executorAccountId }),
  previewWorkspacePromotion: (id: string, executorAccountId: string, promoCode: string) =>
    request<WorkspacePromotionPreviewView>('POST', `/workspaces/${id}/promotion/preview`, { executorAccountId, promoCode }),
  applyWorkspacePromotion: (id: string, executorAccountId: string, promoCode: string, acknowledgeRenewal: boolean) =>
    request<WorkspacePromotionApplyResultView>('POST', `/workspaces/${id}/promotion/apply`, { executorAccountId, promoCode, acknowledgeRenewal }),
  previewWorkspaceSeats: (id: string, body: WorkspaceSeatAdjustPreviewRequest) =>
    request<WorkspaceSeatAdjustPreviewView>('POST', `/workspaces/${id}/seats/preview`, body),
  updateWorkspaceSeats: (id: string, body: WorkspaceSeatAdjustUpdateRequest) =>
    request<WorkspaceSeatAdjustUpdateResultView>('POST', `/workspaces/${id}/seats/update`, body),
  lookupPromotion: (accountId: string, target: { kind: 'personal' | 'workspace'; workspaceId?: string }, promoCode: string) =>
    request<PromotionLookupView>('POST', `/accounts/${accountId}/promotion/lookup`, { target, promoCode }),
  createSeatSlot: (workspaceId: string, executorAccountId: string, body: SeatSlotInput) => request<unknown>('POST', `/workspaces/${workspaceId}/seat-slots`, { ...body, executorAccountId }),
  updateSeatSlot: (workspaceId: string, slotId: string, executorAccountId: string, body: Partial<SeatSlotInput>) => request<unknown>('PATCH', `/workspaces/${workspaceId}/seat-slots/${slotId}`, { ...body, executorAccountId }),
  deleteSeatSlot: (workspaceId: string, slotId: string, executorAccountId: string) => request<boolean>('DELETE', `/workspaces/${workspaceId}/seat-slots/${slotId}`, { executorAccountId }),
  applySeatSlot: (workspaceId: string, slotId: string, executorAccountId: string) => request<unknown>('POST', `/workspaces/${workspaceId}/seat-slots/${slotId}/apply`, { executorAccountId }),
  teamOrders: () => request<TeamOrderDashboardView>('GET', '/team-orders'),
  saveTeamOrderConfiguration: (body: Record<string, unknown>) => request<void>('PUT', '/team-orders/configuration', body),
  saveTeamOrderMaintenance: (workspaceId: string, body: Record<string, unknown>) => request<void>('PUT', `/team-orders/maintenances/${workspaceId}`, body),
  runTeamOrders: (body: Record<string, unknown>) => request<unknown>('POST', '/team-orders/run', body),
  controlTeamOrder: (workspaceId: string, action: string) => request<unknown>('POST', `/team-orders/maintenances/${workspaceId}/${encodeURIComponent(action)}`),
  retryTeamOrder: (id: string) => request<unknown>('POST', `/team-orders/orders/${id}/retry`),
  deleteTeamOrder: (id: string) => request<boolean>('DELETE', `/team-orders/orders/${id}`),
  notificationPolicies: () => request<NotificationPolicyView[]>('GET', '/settings/notification-policies'),
  saveNotificationPolicy: (kind: string, body: SaveNotificationPolicyRequest) => request<NotificationPolicyView[]>('PUT', `/settings/notification-policies/${encodeURIComponent(kind)}`, body),
  testNotificationPolicy: (kind: string) => request<NotificationDeliveryView>('POST', `/settings/notification-policies/${encodeURIComponent(kind)}/test`),
  notificationDeliveries: () => request<NotificationDeliveryView[]>('GET', '/settings/notification-deliveries'),
  retryNotificationDelivery: (id: string) => request<NotificationDeliveryView>('POST', `/settings/notification-deliveries/${id}/retry`),
  systemSettings: () => request<Array<{ key: string; value?: Record<string, unknown> }>>('GET', '/settings/system'),
  saveSystemSetting: (key: string, value: Record<string, unknown>) => request<Record<string, unknown>>('PUT', `/settings/system/${encodeURIComponent(key)}`, value),
  createPatCredential: (accountId: string, workspaceId: string, body: Record<string, unknown>) =>
    request<{ id: string }>('POST', `/accounts/${accountId}/workspaces/${workspaceId}/credentials/pat`, body),
  createOauthCredential: (accountId: string, workspaceId: string) => request<CodexAuthStart>('POST', `/accounts/${accountId}/workspaces/${workspaceId}/credentials/oauth`),
  completeOauthCredential: (sessionId: string, callbackUrl: string, poolGroupId?: string) =>
    request<{ id: string }>('PUT', `/credentials/oauth/${sessionId}`, {
      callbackUrl,
      poolGroupId,
    }),
  updateCredential: (credentialId: string, body: Record<string, unknown>) => request<unknown>('PATCH', `/credentials/${credentialId}`, body),
  deployCredential: (credentialId: string, body: Record<string, unknown>) => request<unknown>('POST', `/credentials/${credentialId}/deploy`, body),
  deleteCredential: (credentialId: string) => request<boolean>('DELETE', `/credentials/${credentialId}`),
  refreshCredentialQuota: (credentialId: string) => request<unknown>('POST', `/credentials/${credentialId}/quota/refresh`),
  credentialPoolGroups: () => request<CredentialPoolGroupView[]>('GET', '/credential-pool-groups'),
  createCredentialPoolGroup: (name: string) =>
    request<CredentialPoolGroupView[]>('POST', '/credential-pool-groups', {
      name,
    }),
  updateCredentialPoolGroup: (id: string, body: Record<string, unknown>) => request<CredentialPoolGroupView[]>('PATCH', `/credential-pool-groups/${id}`, body),
  deleteCredentialPoolGroup: (id: string) => request<CredentialPoolGroupView[]>('DELETE', `/credential-pool-groups/${id}`),
  overviewRenewals: () => request<RenewalOperationalOverviewView[]>('GET', '/overview/renewals'),
  overviewSeats: () => request<SeatOperationalOverviewView[]>('GET', '/overview/seats'),
  artifacts: (query: URLSearchParams) => request<ArtifactView[]>('GET', `/artifacts?${query}`),
  uploadRrweb: (body: Uint8Array, fileName: string, recordedAt: string) =>
    requestBytes('POST', '/artifacts/rrweb', body, {
      'Content-Type': 'application/gzip',
      'x-artifact-file-name': fileName,
      'x-recorded-at': recordedAt,
    }),
  artifactContent: (kind: string, id: string) => requestRaw(`/artifacts/${encodeURIComponent(kind)}/${id}`),
  deleteArtifact: (kind: string, id: string) => request<boolean>('DELETE', `/artifacts/${encodeURIComponent(kind)}/${id}`),
  claimQuarantinedCredential: (id: string, body: QuarantinedCredentialClaimInput) => request<unknown>('POST', `/artifacts/quarantine/${id}/claim`, body),
  discardQuarantinedCredential: (id: string) => request<unknown>('DELETE', `/artifacts/quarantine/${id}`),
};
