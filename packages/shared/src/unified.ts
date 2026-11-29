import type { SeatSlotRole, AccountLimitType, AutomationOperationView, CodexQuotaSnapshot, PersonalPaymentMethodView, ResidentialProxyConfig, SeatSlotExpirationStatus, SeatSlotRelationStatus, SeatType } from './index.js';
import type { ChatGptSessionInput } from './sessionInput.js';

export type PersonalPlan = 'free' | 'go' | 'plus' | 'pro_5x' | 'pro_20x' | 'unknown';
export type PrimaryPlan = PersonalPlan | 'business_fixed_seat' | 'business_usage_based' | 'team_member';
export type PersonalSubscriptionMode = 'change_existing';
export type NormalizedWorkspaceRole = 'owner' | 'admin' | 'member' | 'analytics_viewer' | 'unknown';
export type AccountLifecycleKind = 'renews' | 'expires' | 'valid_until' | 'expired';
export type AccessContextHealthStatus = 'valid' | 'invalid' | 'unknown' | 'missing';

export interface AccountPlanLifecycleView {
  kind: AccountLifecycleKind;
  at: string;
}

export interface AccountAccessContextHealthView {
  kind: 'personal' | 'workspace';
  workspaceName?: string;
  status: AccessContextHealthStatus;
  checkedAt?: string;
  expiresAt?: string;
}

export interface AccountGroupView {
  id: string;
  name: string;
  sortOrder: number;
  isDefault: boolean;
  accountCount: number;
}

export interface UnifiedAccountSummaryView {
  id: string;
  email: string;
  remark?: string;
  group: Pick<AccountGroupView, 'id' | 'name'>;
  isBanned: boolean;
  hasSession: boolean;
  hasAdminSession?: boolean;
  hasManageableWorkspace: boolean;
  isWorkspaceMember: boolean;
  hasWorkspaceCredential: boolean;
  primaryPlan: PrimaryPlan;
  primaryPlanSeatUsage?: { occupied: number; capacity?: number };
  primaryPlanLifecycle?: AccountPlanLifecycleView;
  latestOperation?: AutomationOperationView;
  limitType: AccountLimitType;
  workspaceCount: number;
  credentialCount: number;
  lastError?: string;
  createdAt: string;
  updatedAt: string;
}

export type AdminPortalSessionHealthStatus = 'valid' | 'invalid' | 'unknown' | 'missing';

export interface AdminPortalSessionStatusView {
  configured: boolean;
  status: AdminPortalSessionHealthStatus;
  cookieCount: number;
  cookieNames: string[];
  hasAuthCookie: boolean;
  tenantId?: string;
  actorId?: string;
  source?: string;
  checkedAt?: string;
  updatedAt?: string;
}

export interface AdminPortalSessionCheckResult {
  valid: boolean;
  status: AdminPortalSessionStatusView;
  workspaceId?: string;
  workspaceExternalId?: string;
  actorId?: string;
  tenantId?: string;
  error?: string;
}

export interface BulkUpdateAccountsRequest {
  accountIds: string[];
  groupId?: string;
  isBanned?: boolean;
}

export interface BulkUpdateAccountsResult {
  updatedCount: number;
}

export interface AccountDeletionWorkspacePreview {
  id: string;
  name?: string;
  externalId: string;
  activeMembershipCount: number;
  credentialCount: number;
  seatSlotCount: number;
  orderCount: number;
}

export interface AccountDeletionPreview {
  account: { id: string; email: string };
  ownedWorkspaces: AccountDeletionWorkspacePreview[];
  resources: {
    personalSpaces: number;
    sessionRecords: number;
    accessContexts: number;
    memberships: number;
    invitations: number;
    credentials: number;
    seatSlots: number;
    operations: number;
    maintenances: number;
    orders: number;
    activityLogs: number;
  };
  remoteWorkspaceDeletion: false;
}

export interface AccountDeletionResult {
  deleted: true;
  deletedWorkspaceCount: number;
  removedCredentialArtifactCount: number;
  credentialArtifactCleanupFailures: number;
}

export interface WorkspaceDeletionPreview {
  workspace: { id: string; externalId: string; name?: string; status: string };
  activeOwnerCount: number;
  resources: {
    memberships: number;
    invitations: number;
    credentials: number;
    seatSlots: number;
    operations: number;
    maintenances: number;
    orders: number;
    activityLogs: number;
    accessContexts: number;
    oauthSessions: number;
    billingSnapshots: number;
    paymentMethods: number;
    settingSnapshots: number;
    subscriptionSnapshots: number;
    orderConfigurations: number;
  };
  remoteWorkspaceDeletion: false;
}

export interface WorkspaceDeletionResult {
  deleted: true;
  workspaceId: string;
  resources: WorkspaceDeletionPreview['resources'];
  removedCredentialArtifactCount: number;
  credentialArtifactCleanupFailures: number;
}

export interface PersonalSubscriptionSnapshotView {
  plan: PersonalPlan;
  rawPlanCode?: string;
  status: string;
  willRenew?: boolean;
  effectiveAt?: string;
  endsAt?: string;
  observedAt: string;
}

export interface SubscriptionDetailView {
  plan: string;
  rawPlanCode?: string;
  status: string;
  willRenew?: boolean;
  effectiveAt?: string;
  endsAt?: string;
  fixedSeatCapacity?: number;
  subscriptionSeatsInUse?: number;
  observedAt: string;
}

export interface WorkspacePromotionReasonView {
  title?: string;
  message?: string;
  code?: string;
}

export interface WorkspacePromotionMetadataView {
  planName: string;
  title?: string;
  summary?: string;
  quantityOff?: number;
  discountValue?: number;
  discountCurrency?: string;
  durationPeriods?: number;
  durationPeriod?: string;
  noAutoRenewalAtDiscountEnd?: boolean;
  promotionType?: string;
  pricePeriod?: string;
  processor?: string;
}

export interface WorkspacePromotionSubscriptionView {
  planType?: string;
  seatsInUse?: number;
  seatsEntitled?: number;
  activeUntil?: string;
  billingPeriod?: string;
  billingCurrency?: string;
  willRenew?: boolean;
  cancellationOutcome?: string;
}

export interface WorkspacePromotionPreviewView {
  promoCode: string;
  isEligible: boolean;
  ineligibleReason?: WorkspacePromotionReasonView;
  metadata?: WorkspacePromotionMetadataView;
  subscription: WorkspacePromotionSubscriptionView;
  wouldEnableRenewal: boolean;
}

export interface WorkspacePromotionApplyResultView {
  promoCode: string;
  accepted: true;
  verified: boolean;
  before: WorkspacePromotionSubscriptionView;
  after?: WorkspacePromotionSubscriptionView;
  renewalEnabled?: boolean;
  verificationError?: string;
}

export type PromotionContextKind = 'personal' | 'workspace';

export interface PromotionContextTarget {
  kind: PromotionContextKind;
  workspaceId?: string;
}

export interface PromotionLookupRequest {
  target: PromotionContextTarget;
  promoCode: string;
}

export interface PromotionLookupView {
  promoCode: string;
  target: PromotionContextTarget;
  targetLabel: string;
  isEligible: boolean;
  ineligibleReason?: WorkspacePromotionReasonView;
  metadata?: WorkspacePromotionMetadataView;
  subscription?: WorkspacePromotionSubscriptionView;
  wouldEnableRenewal?: boolean;
}

export interface SnapshotView<T = Record<string, unknown>> {
  payload: T;
  observedAt: string;
}

export interface BillingInvoiceView {
  id: string;
  number?: string;
  externalId?: string;
  total?: number;
  amountDue?: number;
  amountPaid?: number;
  amountRemaining?: number;
  subtotal?: number;
  tax?: number;
  currency?: string;
  status?: string;
  createdAt?: string;
  nextPaymentAttempt?: string;
  periodStart?: string;
  periodEnd?: string;
  billingReason?: string;
  lineDescription?: string;
  lineQuantity?: number;
  lineUnitAmount?: number;
  hostedInvoiceUrl?: string;
  invoicePdfUrl?: string;
}

export interface BillingIdentityView {
  name?: string;
  email?: string;
  taxId?: string;
  address?: string;
}

export interface BillingSeatTypeCountsView {
  default: number;
  usageBased: number;
  prolite?: number;
}

export interface BillingAppliedDiscountView {
  discountType?: string;
  amount?: number;
  currency?: string;
  durationNumPeriods?: number;
  expiresAt?: string;
  promoCampaignId?: string;
  quantityOff?: number;
}

export interface BillingUpcomingSeatChangeView {
  seatType: 'default' | 'prolite';
  currentQuantity: number;
  renewalQuantity: number;
  delta: number;
  effectiveOn?: string;
  pendingUnoccupiedRemoval?: number;
}

export interface BillingSeatOptionsView {
  minimumTotalSeats?: number;
  maximumTotalSeats?: number;
  includePremium?: boolean;
  canManageSeats?: boolean;
}

export interface BillingScheduleSummaryView {
  currentInterval?: string;
  scheduledInterval?: string | null;
  effectiveOn?: string;
  currency?: string;
  currentAmountMinor?: number;
  renewalAmountMinor?: number;
  currentSeatCounts?: { default: number; prolite: number };
  renewalSeatCounts?: { default: number; prolite: number };
  unitPrices?: { default?: number; prolite?: number };
  taxPercent?: number;
}

export interface BillingWalletSummaryView {
  displayCurrency?: string;
  balance?: number;
  refreshedAt?: string;
}

export interface BillingAutoReloadSummaryView {
  isEnabled: boolean;
  rechargeThreshold?: number | null;
  rechargeTarget?: number | null;
  rechargeMonthlyLimit?: number | null;
  rechargeMonthlyRemaining?: number | null;
}

export interface BillingSeatPreferencesSummaryView {
  defaultSeatType?: string;
  autoAcceptRequests?: boolean;
  autoApproveSeatUpgrades?: boolean;
}

export interface BillingDetailView {
  expectedPaymentAt?: string;
  observedAt: string;
  source?: 'admin_portal' | 'chatgpt_backend';
  upcomingInvoice?: BillingInvoiceView;
  invoices: BillingInvoiceView[];
  paymentMethods: PersonalPaymentMethodView[];
  billingIdentity?: BillingIdentityView;
  seatTypeCounts?: BillingSeatTypeCountsView;
  appliedDiscounts?: BillingAppliedDiscountView[];
  upcomingSeatChanges?: BillingUpcomingSeatChangeView[];
  seatOptions?: BillingSeatOptionsView;
  billingSchedule?: BillingScheduleSummaryView;
  wallet?: BillingWalletSummaryView;
  autoReload?: BillingAutoReloadSummaryView;
  seatPreferences?: BillingSeatPreferencesSummaryView;
}

export interface WorkspaceSeatAmountBreakdownView {
  amount: number;
  taxAmount: number;
  amountExcludingTax: number;
}

export interface WorkspaceSeatLineItemView {
  seatType: 'default' | 'prolite';
  quantity: number;
  unitAmount: number;
  subtotalAmount: number;
  taxBehavior?: string;
}

export interface WorkspaceSeatRecurringSummaryView {
  priceInterval?: string;
  seatQuantities: Array<{ seatType: 'default' | 'prolite'; quantity: number }>;
  subtotalAmount: number;
  discountAmount: number;
  amountDue: WorkspaceSeatAmountBreakdownView;
  lineItems: WorkspaceSeatLineItemView[];
}

export interface WorkspaceSeatAdjustPreviewRequest {
  executorAccountId: string;
  defaultSeats: number;
  proliteSeats?: number;
  autoApplySeatsPromo?: boolean;
  flowId?: string;
  mutationAttemptId?: string;
}

export interface WorkspaceSeatAdjustPreviewView {
  flowId: string;
  mutationAttemptId: string;
  currency: string;
  changeEffectiveAt?: string;
  effectiveOn?: string | null;
  prorationQuoteId?: string | null;
  operationRequiresPayment?: boolean | null;
  amountDue: WorkspaceSeatAmountBreakdownView;
  appliedBalance?: number;
  currentRecurring: WorkspaceSeatRecurringSummaryView;
  proposedRecurring: WorkspaceSeatRecurringSummaryView;
  defaultPaymentMethod?: {
    brand?: string;
    last4?: string;
  };
  occupiedSeats: {
    default: number;
    prolite: number;
    totalFixed: number;
  };
  requestedSeats: {
    default: number;
    prolite: number;
    totalFixed: number;
  };
}

export interface WorkspaceSeatAdjustUpdateRequest {
  executorAccountId: string;
  defaultSeats: number;
  proliteSeats?: number;
  autoApplySeatsPromo?: boolean;
  flowId: string;
  mutationAttemptId: string;
  prorationQuoteId?: string | null;
}

export interface WorkspaceSeatAdjustUpdateResultView {
  accepted: true;
  flowId: string;
  mutationAttemptId: string;
  requestedSeats: {
    default: number;
    prolite: number;
  };
  refreshed: boolean;
  refreshError?: string;
  subscription?: SubscriptionDetailView;
  billing?: BillingDetailView;
}

export interface AccountActivityView {
  id: string;
  accountId?: string;
  workspaceId?: string;
  kind: string;
  title: string;
  detail?: string;
  occurredAt: string;
}

export interface WorkspaceMemberRemovalResult {
  workspace: WorkspaceDetailView;
  summary: {
    remoteUserId: string;
    email?: string;
    seatType?: SeatType;
    upstreamSuccess?: boolean;
    hasBillingNotice: boolean;
    policy?: {
      kind?: string;
      billedSeatDelta?: number;
      vacancyOrdinal?: number;
      freeVacancyThreshold?: number;
      expiresAt?: string;
      billingStartsAt?: string;
      replacementRequired?: boolean;
    };
  };
}

export interface SeatSlotMutationInput {
  role?: SeatSlotRole | null;
  seatKey?: string;
  email?: string | null;
  contact?: string | null;
  remark?: string | null;
  price?: string | null;
  expiresOn?: string | null;
  expireReminder?: boolean;
  expireRemove?: boolean;
  seatType?: SeatType;
}

export interface WorkspaceInvitationMutationInput extends Pick<SeatSlotMutationInput, 'contact' | 'remark' | 'price' | 'expiresOn' | 'expireReminder' | 'expireRemove'> {
  email: string;
  seat?: SeatType;
  role?: string;
  applyToUpstream?: boolean;
}

export type WorkspaceSettingMutationInput =
  | { key: 'defaultSeat'; value: SeatType }
  | {
      key:
        | 'workspaceReferralsEnabled'
        | 'autoAcceptRequests'
        | 'personalAccessTokensEnabled'
        | 'codexDeviceCodeAuthEnabled'
        | 'codexRemoteControlEnabled'
        | 'automaticReloadEnabled';
      value: boolean;
    };

export interface CredentialPoolGroupView {
  id: string;
  name: string;
  sortOrder: number;
  credentialCount: number;
}

export interface CodexAuthStart {
  sessionId: string;
  authUrl: string;
  expiresAt: number;
  targetChatgptAccountId?: string;
}

export interface ArtifactIndexView {
  id: string;
  kind: 'trace' | 'rrweb' | 'credential' | 'quarantine' | 'orphan';
  storageKey: string;
  contentSha256: string;
  byteSize: number;
  status: string;
  recordedAt: string;
  expiresAt?: string;
  metadata: Record<string, unknown>;
}

export interface PersonalSpaceDetailView {
  subscription?: PersonalSubscriptionSnapshotView;
  billing?: BillingDetailView;
  quota?: SnapshotView & {
    windows?: Array<Record<string, unknown>>;
    raw?: unknown;
  };
  settings?: SnapshotView & {
    values?: Record<string, unknown>;
    profile?: Record<string, unknown>;
    raw?: unknown;
  };
}

export interface OperationEventView {
  id: string;
  phase?: string;
  status: string;
  payload: Record<string, unknown>;
  occurredAt: string;
}

export interface PaymentAttemptSummaryView {
  id: string;
  targetPlan?: string;
  resultCode: string;
  cardBrand?: string;
  cardLast4?: string;
  amount?: string;
  currency?: string;
  submittedAt?: string;
  createdAt: string;
}

export interface OperationDetailView extends AutomationOperationView {
  events: OperationEventView[];
  payment?: PaymentAttemptSummaryView;
  effectiveAt?: string;
}

export interface NotificationDeliveryView {
  id: string;
  kind: string;
  status: string;
  summaryText: string;
  attemptCount: number;
  maxAttempts: number;
  nextRetryAt?: string;
  error?: string;
  deliveredAt?: string;
  channels: string[];
  deliveredChannels: string[];
  pendingChannels: string[];
  createdAt: string;
}

export interface NotificationPolicyConfiguration {
  advanceDays: number;
  triggerTime: string;
  timeZone: string;
  managementUrl?: string;
  webhookUrl?: string;
  webhookEnabled: boolean;
  feishuWebhookUrl?: string;
  feishuEnabled: boolean;
  telegramBotToken?: string;
  telegramChatId?: string;
  telegramEnabled: boolean;
  wecomWebhookUrl?: string;
  wecomEnabled: boolean;
}

export interface NotificationPolicyView {
  id: string;
  kind: string;
  enabled: boolean;
  configuration: NotificationPolicyConfiguration;
  updatedAt: string;
}

export interface SaveNotificationPolicyRequest {
  enabled: boolean;
  configuration: NotificationPolicyConfiguration;
}

export type OperationalRiskLevel = 'critical' | 'warning' | 'normal' | 'unknown';

export interface OperationalAccountReferenceView {
  id: string;
  email: string;
  remark?: string;
  role?: NormalizedWorkspaceRole;
  isBanned: boolean;
  limitType: AccountLimitType;
}

export type RenewalOperationalStatus =
  | 'normal'
  | 'payment_due'
  | 'expiring_soon'
  | 'expired'
  | 'seat_over_capacity'
  | 'renewal_unknown'
  | 'inactive';

interface RenewalOperationalOverviewBaseView {
  id: string;
  status: string;
  plan: string;
  renewalAt?: string;
  willRenew?: boolean;
  defaultPaymentCardLast4?: string;
  expectedAmount?: string;
  expectedCurrency?: string;
  subscriptionSeatsInUse?: number;
  billedSeatQuantity?: number;
  operationalStatus: RenewalOperationalStatus;
  riskLevel: OperationalRiskLevel;
  risks: string[];
}

export interface RenewalOperationalOverviewView extends RenewalOperationalOverviewBaseView {
  subject: 'workspace';
  workspaceId: string;
  workspaceExternalId: string;
  workspaceName?: string;
  fixedSeatCapacity?: number;
  fixedSeatOccupied?: number;
  fixedSeatAvailable?: number;
  managingAccounts: OperationalAccountReferenceView[];
  preferredManager: OperationalAccountReferenceView;
}

export interface SeatOperationalOverviewView {
  id: string;
  subject: 'member' | 'invitation' | 'vacancy' | 'customer';
  workspaceId: string;
  workspaceName?: string;
  workspaceExternalId: string;
  email?: string;
  seatType: SeatType;
  relationStatus: SeatSlotRelationStatus;
  expirationStatus: SeatSlotExpirationStatus;
  role?: NormalizedWorkspaceRole;
  seatSlotId?: string;
  hasCustomerProfile: boolean;
  contact?: string;
  remark?: string;
  expiresOn?: string;
  price?: string;
  managingAccounts: OperationalAccountReferenceView[];
  preferredManager?: OperationalAccountReferenceView;
  riskLevel: OperationalRiskLevel;
  risks: string[];
}

export interface TeamOrderConfigurationView {
  workspaceId?: string;
  workspaceName?: string;
  promoCode?: string;
  country?: string;
  currency?: string;
  seatQuantity?: number;
  seatQuantities?: SeatQuantity[];
}

export interface SeatQuantity {
  seatType: SeatType;
  quantity: number;
}

export type WorkspaceOrderLinkMode = 'create_workspace' | 'upgrade_existing_workspace';

export interface GenerateWorkspaceOrderLinkRequest {
  mode: WorkspaceOrderLinkMode;
  workspaceId?: string;
  workspaceName?: string;
  country: string;
  currency: string;
  seatQuantity: number;
  seatQuantities?: SeatQuantity[];
  promoCode?: string;
}

export interface WorkspaceOrderLinkView {
  taskId: string;
  mode: WorkspaceOrderLinkMode;
  checkoutUrl: string;
  workspaceName: string;
  requestedWorkspaceId?: string;
  actualWorkspaceId?: string;
  workspaceBindingStatus: 'new_workspace' | 'matched' | 'unknown';
  requestedSeatQuantity: number;
  orderSeatQuantity: number;
  country: string;
  currency: string;
  subtotalMinor?: number;
  discountMinor?: number;
  taxMinor?: number;
  totalMinor?: number;
  seatQuantities?: SeatQuantity[];
  checkoutStatus?: string;
  paymentStatus?: string;
  automaticTaxStatus?: string;
  createdAt: string;
  expiresAt: string;
}

export interface TeamOrderMaintenanceView {
  id: string;
  workspaceId: string;
  workspaceName?: string;
  workspaceExternalId: string;
  executorAccountId: string;
  executorEmail: string;
  enabled: boolean;
  status: 'running' | 'scheduled' | 'paused' | 'attention';
  nextRunAt?: string;
  lastRunAt?: string;
  lastSuccessAt?: string;
  lastError?: string;
  pauseReason?: string;
  configuration: TeamOrderConfigurationView;
}

export interface TeamUpgradeOrderView {
  id: string;
  workspaceId: string;
  workspaceName?: string;
  workspaceExternalId: string;
  executorAccountId: string;
  executorEmail: string;
  status: string;
  checkoutUrl?: string;
  expiresAt?: string;
  source: string;
  scheduledFor?: string;
  retryAt?: string;
  attemptCount: number;
  errorMessage?: string;
  createdAt: string;
  updatedAt: string;
  configuration: TeamOrderConfigurationView;
}

export interface TeamOrderDashboardView {
  configured: boolean;
  statistics: {
    maintenanceCount: number;
    runningCount: number;
    readyCount: number;
    attentionCount: number;
  };
  globalConfiguration: TeamOrderConfigurationView;
  configurations: TeamOrderConfigurationView[];
  maintenances: TeamOrderMaintenanceView[];
  orders: TeamUpgradeOrderView[];
}

export interface QuarantinedCredentialClaimInput {
  accountId: string;
  workspaceId: string;
  kind: 'oauth' | 'pat';
  poolGroupId?: string;
}

export interface AccountWorkspaceLinkView {
  id: string;
  externalId: string;
  name?: string;
  status: string;
  plan: string;
  rawPlanCode?: string;
  role: NormalizedWorkspaceRole;
  rawRole?: string;
  seatType?: SeatType;
  membershipStatus: string;
  manageable: boolean;
}

export interface RemovedAccountWorkspaceView extends AccountWorkspaceLinkView {
  removedAt: string;
}

export interface AccountWorkspaceRelationshipSyncResult {
  observedAt: string;
  activeCount: number;
  removedCount: number;
  disabledCredentialCount: number;
}

export interface AccountWorkspaceJoinRequestResult {
  workspaceExternalId: string;
  status: 'joined' | 'requested';
  synchronized: boolean;
  synchronizationError?: string;
}

export interface AccountWorkspaceInvitationAcceptanceResult {
  workspaceExternalId: string;
  status: 'joined' | 'accepted';
  synchronized: boolean;
  synchronizationError?: string;
}

export interface RemovedAccountWorkspaceRecordDeleteResult {
  deleted: true;
  deletedMembershipCount: number;
}

export interface WorkspaceCredentialView {
  id: string;
  accountId: string;
  accountEmail: string;
  workspaceId: string;
  workspaceName?: string;
  kind: 'oauth' | 'pat';
  poolGroup?: { id: string; name: string };
  status: string;
  contentSha256: string;
  byteSize: number;
  createdAt: string;
  latestQuota?: CodexQuotaSnapshot;
  quotaObservedAt?: string;
}

export interface UnifiedAccountDetailView extends UnifiedAccountSummaryView {
  remoteUserId?: string;
  proxyConfigured: boolean;
  residentialProxy?: ResidentialProxyConfig;
  personalPlan: PersonalPlan;
  session?: ChatGptSessionInput;
  adminSession?: AdminPortalSessionStatusView;
  personalSpace: {
    id: string;
    remoteAccountId?: string;
    status: string;
    subscription?: PersonalSubscriptionSnapshotView;
  };
  workspaces: AccountWorkspaceLinkView[];
  removedWorkspaces: RemovedAccountWorkspaceView[];
  credentials: WorkspaceCredentialView[];
  paymentMethods: PersonalPaymentMethodView[];
  operations: AutomationOperationView[];
  accessContexts: AccountAccessContextHealthView[];
}

export interface AddSubscriptionPaymentMethodRequest {
  holderName: string;
  postalCode: string;
  card: PaymentCardInput;
}

export interface SubscriptionPaymentMethodBindingResult {
  targetAccountId: string;
  paymentMethods: PersonalPaymentMethodView[];
}

export interface WorkspaceSummaryView {
  id: string;
  externalId: string;
  name?: string;
  status: string;
  plan: string;
  rawPlanCode?: string;
  nextRenewalAt?: string;
  preferredManagerAccountId?: string;
  preferredManagerMissing?: boolean;
  riskLevel?: OperationalRiskLevel;
  risks?: string[];
  manageableAccountCount: number;
  memberCount: number;
  invitationCount: number;
  seatSlotCount: number;
  credentialCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface WorkspaceMembershipView {
  id: string;
  accountId?: string;
  accountEmail?: string;
  remoteUserId?: string;
  email?: string;
  displayName?: string;
  role: NormalizedWorkspaceRole;
  rawRole?: string;
  seatType?: SeatType;
  status: string;
  source: string;
  observedAt: string;
}

export interface WorkspaceInvitationView {
  id: string;
  accountId?: string;
  email: string;
  role: NormalizedWorkspaceRole;
  rawRole?: string;
  seatType?: SeatType;
  status: string;
  invitedAt?: string;
  observedAt: string;
}

export interface SeatSlotView {
  role?: SeatSlotRole;
  id: string;
  seatKey: string;
  email?: string;
  contact?: string;
  remark?: string;
  price?: string;
  expiresOn?: string;
  expireReminder: boolean;
  expireRemove: boolean;
  seatType?: SeatType;
  relationStatus: SeatSlotRelationStatus;
  expirationStatus: SeatSlotExpirationStatus;
  expirationRemoval?: {
    status: 'retrying' | 'running' | 'failed' | 'succeeded';
    attemptCount: number;
    maxAttempts: number;
    nextAttemptAt?: string;
    lastAttemptAt?: string;
    error?: string;
    failedAt?: string;
    succeededAt?: string;
  };
}

export interface WorkspaceDetailView extends WorkspaceSummaryView {
  members: WorkspaceMembershipView[];
  invitations: WorkspaceInvitationView[];
  credentials: WorkspaceCredentialView[];
  seatSlots: SeatSlotView[];
  latestSettings?: { payload: Record<string, unknown>; observedAt: string };
  latestBilling?: { payload: Record<string, unknown>; observedAt: string };
  consistencyRisks: WorkspaceConsistencyRiskView[];
}

export interface WorkspaceConsistencyRiskView {
  key: string;
  severity: 'warning' | 'error';
  title: string;
  detail: string;
  targetTab: 'members' | 'invitations' | 'seats' | 'credentials' | 'billing';
}

export interface PaymentCardInput {
  number: string;
  expiryMonth: number;
  expiryYear: number;
  cvc: string;
}

export interface ChangePersonalSubscriptionRequest {
  targetPlan: Exclude<PersonalPlan, 'free' | 'unknown'>;
  mode: PersonalSubscriptionMode;
  autoPay: boolean;
}

export interface PersonalSubscriptionChangePreviewView {
  currentPlan: PersonalPlan;
  targetPlan: Exclude<PersonalPlan, 'free' | 'unknown'>;
  amountDueMinor: number;
  positiveLineItemMinor: number;
  adjustmentMinor: number;
  currency: string;
  renewalDate?: string;
  defaultPaymentMethod?: {
    brand: string;
    last4: string;
  };
}

export const PERSONAL_PLAN_OPTIONS: ReadonlyArray<{
  plan: Exclude<PersonalPlan, 'free' | 'unknown'>;
  label: string;
  planName: string;
}> = [
  { plan: 'go', label: 'Go', planName: 'chatgptgoplan' },
  { plan: 'plus', label: 'Plus', planName: 'chatgptplusplan' },
  { plan: 'pro_5x', label: 'Pro 5x', planName: 'chatgptprolite' },
  { plan: 'pro_20x', label: 'Pro 20x', planName: 'chatgptpro' },
];
