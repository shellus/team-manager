import {
  extractTenantIdFromAdminCookies,
  mergeAdminPortalSetCookies,
  serializeAdminPortalCookieHeader
} from '@team-manager/shared';
import type { HttpHeaderList, Transport } from './transport.js';

export const ADMIN_PORTAL_BASE_URL = 'https://admin.openai.com';
export const ADMIN_PORTAL_UPSTREAM = 'openai-admin-portal';

export interface AdminPortalContext {
  workspaceId: string;
  cookies: Record<string, string>;
  tenantId?: string;
  actorId?: string;
  proxy?: string;
  onSetCookieHeaders?: (headers: HttpHeaderList) => Promise<void> | void;
  onContextResolved?: (context: { tenantId?: string; actorId?: string }) => Promise<void> | void;
  onAuthFailure?: () => Promise<void> | void;
}

export interface AdminPortalSwitcherDirectoryResponse extends Record<string, unknown> {
  actorId?: string;
  tenantId?: string;
  workspaceId?: string;
  canAccessTenant?: boolean;
  tenantName?: string;
  workspaceMembershipIds?: string[];
  workspaces?: Array<{
    id?: string;
    name?: string;
  }>;
}

export interface AdminPortalWorkspaceTokenResponse extends Record<string, unknown> {
  enabled?: boolean;
  exchanged?: boolean;
  userId?: string;
  workspaceId?: string;
  tenantId?: string;
  sessionKey?: string;
}

export interface AdminPortalBillingSubscriptionResponse extends Record<string, unknown> {
  subscription_id?: string;
  workspace_name?: string;
  member_count?: number;
  will_renew?: boolean;
  active_until?: string;
  cancellation_outcome?: string | null;
  is_deactivated?: boolean;
  is_usage_based?: boolean;
  is_trial?: boolean;
  trial_days_remaining?: number | null;
  is_delinquent?: boolean;
  can_cancel?: boolean;
  can_convert_to_usage_based?: boolean;
  can_undo_cancellation?: boolean;
  codex_seat_count?: number;
  cancellation_resets_seat_changes?: boolean;
  auto_reload_enabled?: boolean;
}

export interface AdminPortalSeatCapacityItem extends Record<string, unknown> {
  type?: string;
  paid?: number;
  held?: number;
  renewal_requested?: number;
  available?: number;
  pending_unoccupied_removal?: number;
  pending_occupied_downgrades?: unknown[];
  pending_unoccupied_downgrades?: unknown[];
}

export interface AdminPortalBillingOverviewResponse extends Record<string, unknown> {
  billing?: {
    workspace_id?: string;
    organization_id?: string;
    render_mode?: string;
    seat_type_counts?: Record<string, number>;
    subscription?: {
      id?: string;
      plan_type?: string;
      seats_in_use?: number;
      seats_entitled?: number;
      seat_capacity?: AdminPortalSeatCapacityItem[];
      assigned?: Record<string, number>;
      billing_period?: string | null;
      scheduled_billing_period?: string | null;
      billing_currency?: string;
      active_start?: string | null;
      active_until?: string | null;
      will_renew?: boolean;
      cancellation_outcome?: string | null;
      is_delinquent?: boolean;
      use_non_profit_pricing?: boolean;
      non_profit_org_discount_applied?: boolean | null;
    };
    seat_options?: {
      minimum_total_seats?: number;
      maximum_total_seats?: number;
      include_premium?: boolean;
      can_manage_seats?: boolean;
    };
  };
  errors?: unknown[];
}

export interface AdminPortalAppliedDiscount extends Record<string, unknown> {
  discount_type?: string;
  amount?: number;
  duration_num_periods?: number | null;
  discount_expires_at?: string | null;
  discount_start_in_num_periods?: number | null;
  promo_campaign_id?: string | null;
  quantity_off?: number | null;
}

export interface AdminPortalBillingScheduleResponse extends Record<string, unknown> {
  subscription_id?: string;
  pricing_scope?: string;
  price_country?: string | null;
  applied_discounts?: AdminPortalAppliedDiscount[];
  current_price_interval?: string;
  scheduled_price_interval?: string | null;
  effective_on?: string | null;
  currency?: string;
  current?: {
    amount?: number;
    tax_behavior?: string;
    seat_counts?: Record<string, number>;
    uses_non_profit_pricing?: boolean;
  };
  monthly_seat_prices?: Record<string, number>;
  plan_seat_prices?: {
    current_unit?: Record<string, number>;
    current_total?: Record<string, number>;
    renewal_total?: Record<string, number>;
  };
  minor_unit_exponent?: number;
  tax_percent?: number;
  can_edit?: boolean;
  renewal?: {
    seat_counts?: Record<string, number>;
    uses_non_profit_pricing?: boolean;
    month?: { amount?: number; tax_behavior?: string };
    year?: { amount?: number; tax_behavior?: string };
  };
}

export interface AdminPortalPaymentMethodsResponse extends Record<string, unknown> {
  payment_methods?: Array<{
    id?: string;
    type?: string;
    card?: {
      brand?: string;
      exp_month?: number;
      exp_year?: number;
      last4?: string;
    };
  }>;
  default_payment_method_id?: string | null;
  backup_payment_method_enabled?: boolean;
}

export interface AdminPortalTransactionHistoryResponse extends Record<string, unknown> {
  transactions?: Array<{
    type?: string;
    id?: string;
    created_at?: string;
    amount?: number;
    currency?: string;
    status?: string;
    invoice_url?: string;
    product?: {
      type?: string;
      plan?: string;
    };
  }>;
  next_cursor?: string | null;
}

export interface AdminPortalSeatPreferencesResponse extends Record<string, unknown> {
  default_seat_type?: string;
  auto_accept_requests?: boolean;
  auto_approve_seat_upgrades?: boolean;
  capabilities?: Record<string, unknown>;
}

export interface AdminPortalSeatBannerOptionsResponse extends Record<string, unknown> {
  minimum_total_seats?: number;
  maximum_total_seats?: number;
  include_premium?: boolean;
  can_manage_seats?: boolean;
}

export interface AdminPortalWalletResponse extends Record<string, unknown> {
  feature_enabled?: boolean;
  should_show_wallet?: boolean;
  can_redeem?: boolean;
  display_currency?: string;
  customer_balance?: {
    balance?: number;
    currency?: string;
    balances?: Record<string, number>;
    refreshed_at?: string;
    has_redeemed_gift_card?: boolean;
  };
}

export interface AdminPortalAutoReloadResponse extends Record<string, unknown> {
  settings?: {
    is_enabled?: boolean;
    recharge_threshold?: number | null;
    recharge_target?: number | null;
    recharge_monthly_limit?: number | null;
    recharge_monthly_remaining?: number | null;
    auto_reload_credit_discount_policy?: string | null;
    payment_method?: unknown;
  };
  can_manage?: boolean;
}

export interface AdminPortalSeatQuantityPayload {
  seat_type: 'default' | 'prolite';
  quantity: number;
}

export interface AdminPortalSeatRecurringSummary extends Record<string, unknown> {
  price_interval?: string;
  seat_quantities?: Array<{ seat_type?: string; quantity?: number }>;
  subtotal_amount?: number;
  discount_amount?: number;
  line_items?: Array<{
    seat_type?: string;
    quantity?: number;
    unit_amount?: number;
    subtotal_amount?: number;
    tax_behavior?: string;
  }>;
  amount_due?: {
    amount?: number;
    tax_amount?: number;
    amount_excluding_tax?: number;
  };
  discounts?: unknown[];
}

export interface AdminPortalSeatPreviewResponse extends Record<string, unknown> {
  amount_due?: {
    amount?: number;
    tax_amount?: number;
    amount_excluding_tax?: number;
  };
  applied_balance?: number;
  currency?: string;
  change_effective_at?: string;
  current_recurring?: AdminPortalSeatRecurringSummary;
  proposed_recurring?: AdminPortalSeatRecurringSummary;
  effective_on?: string | null;
  default_payment_method?: {
    card_brand?: string;
    card_last4?: string;
  } | null;
  operation_requires_payment?: boolean | null;
  proposed_downgrades?: unknown[];
  proration_quote_id?: string | null;
  billing_adjustment?: { type?: string } | null;
}

export interface AdminPortalBillingBundle {
  context: { tenantId?: string; actorId?: string };
  subscription: AdminPortalBillingSubscriptionResponse;
  overviewDetails: AdminPortalBillingOverviewResponse;
  overviewCore: AdminPortalBillingOverviewResponse | null;
  billingSchedule: AdminPortalBillingScheduleResponse | null;
  paymentMethods: AdminPortalPaymentMethodsResponse | null;
  transactionHistory: AdminPortalTransactionHistoryResponse | null;
  seatPreferences: AdminPortalSeatPreferencesResponse | null;
  wallet: AdminPortalWalletResponse | null;
  autoReload: AdminPortalAutoReloadResponse | null;
}

export class AdminPortalApiError extends Error {
  public readonly code?: string;
  public readonly redirectTo?: string;

  constructor(
    public readonly status: number,
    public readonly body: string,
    public readonly context: string
  ) {
    const parsed = parseAdminErrorBody(body);
    const detail = parsed.message || body.slice(0, 200);
    super(
      status === 401
        ? `admin.openai.com 会话无效或已过期（401${parsed.code ? ` ${parsed.code}` : ''}），请重新导入 Admin Console Session`
        : `admin-portal ${status} @ ${context}: ${detail}`
    );
    this.name = 'AdminPortalApiError';
    this.code = parsed.code;
    this.redirectTo = parsed.redirectTo;
  }
}

function parseAdminErrorBody(body: string): { code?: string; message?: string; redirectTo?: string } {
  try {
    const data = JSON.parse(body) as {
      error?: { code?: unknown; message?: unknown } | unknown;
      detail?: unknown;
      message?: unknown;
      redirectTo?: unknown;
    };
    const errObj = data.error && typeof data.error === 'object' ? data.error as { code?: unknown; message?: unknown } : undefined;
    const code = typeof errObj?.code === 'string' ? errObj.code : undefined;
    const message = typeof errObj?.message === 'string'
      ? errObj.message
      : typeof data.detail === 'string'
        ? data.detail
        : typeof data.message === 'string'
          ? data.message
          : undefined;
    const redirectTo = typeof data.redirectTo === 'string' ? data.redirectTo : undefined;
    return { code, message, redirectTo };
  } catch {
    return {};
  }
}

/**
 * admin.openai.com 独立 Cookie 会话封装。
 * 所有请求经由 Transport 发出并记录完整私有上游追踪（upstream: openai-admin-portal）。
 */
export class AdminPortalApi {
  private cookies: Record<string, string>;
  private tenantId?: string;
  private actorId?: string;
  private contextResolved = false;

  constructor(
    private readonly ctx: AdminPortalContext,
    private readonly transport: Transport
  ) {
    this.cookies = { ...ctx.cookies };
    this.tenantId = ctx.tenantId?.trim() || extractTenantIdFromAdminCookies(this.cookies);
    this.actorId = ctx.actorId?.trim() || undefined;
  }

  private headers(
    method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
    extra: Record<string, string> = {},
    options: { csrContext?: boolean } = {}
  ): Record<string, string> {
    const cookieHeader = serializeAdminPortalCookieHeader(this.cookies);
    const includeCsrContext = options.csrContext !== false;
    return {
      Accept: 'application/json',
      Cookie: cookieHeader,
      Referer: `${ADMIN_PORTAL_BASE_URL}/workspace/${encodeURIComponent(this.ctx.workspaceId)}/billing`,
      'Sec-Fetch-Dest': 'empty',
      'Sec-Fetch-Mode': 'cors',
      'Sec-Fetch-Site': 'same-origin',
      ...(method !== 'GET' ? { Origin: ADMIN_PORTAL_BASE_URL } : {}),
      ...(includeCsrContext ? {
        'x-admin-portal-client': 'csr',
        ...(this.tenantId ? { 'x-admin-portal-tenant': this.tenantId } : {}),
        ...(this.actorId ? { 'x-admin-portal-user': this.actorId } : {})
      } : {}),
      ...extra
    };
  }

  private async request<T>(
    method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
    path: string,
    body?: unknown,
    options: { requireContext?: boolean; csrContext?: boolean } = {}
  ): Promise<T> {
    if (options.requireContext !== false && !this.contextResolved && (!this.tenantId || !this.actorId)) {
      await this.resolveContext();
    }
    const extra: Record<string, string> = {};
    let payload: string | undefined;
    if (body !== undefined) {
      extra['Content-Type'] = 'application/json';
      payload = JSON.stringify(body);
    }
    const res = await this.transport.fetch({
      method,
      baseUrl: ADMIN_PORTAL_BASE_URL,
      path,
      upstream: ADMIN_PORTAL_UPSTREAM,
      headers: this.headers(method, extra, { csrContext: options.csrContext }),
      body: payload,
      proxy: this.ctx.proxy?.trim() || undefined
    });

    if (res.headers && res.headers.length > 0) {
      const merged = mergeAdminPortalSetCookies(this.cookies, res.headers);
      if (merged.changed && Object.keys(merged.cookies).length > 0) {
        this.cookies = merged.cookies;
        const rotatedTenant = extractTenantIdFromAdminCookies(this.cookies);
        if (rotatedTenant && !this.tenantId) this.tenantId = rotatedTenant;
        await this.ctx.onSetCookieHeaders?.(res.headers);
      }
    }

    if (res.status === 401) {
      await this.ctx.onAuthFailure?.();
      throw new AdminPortalApiError(res.status, res.body, `${method} ${path}`);
    }
    if (res.status < 200 || res.status >= 300) {
      throw new AdminPortalApiError(res.status, res.body, `${method} ${path}`);
    }
    if (!res.body.trim()) return {} as T;
    try {
      return JSON.parse(res.body) as T;
    } catch {
      throw new AdminPortalApiError(502, res.body, `${method} ${path} (non-JSON response)`);
    }
  }

  /** 通过 workspace-token 与 switcher-directory 解析并校验 tenantId 与 actorId。 */
  async resolveContext(force = false): Promise<{ tenantId?: string; actorId?: string }> {
    if (this.contextResolved && !force && this.tenantId && this.actorId) {
      return { tenantId: this.tenantId, actorId: this.actorId };
    }

    let tokenVerified = false;
    let tokenError: unknown;
    const needsTokenProbe = force || !this.actorId || !this.tenantId;
    if (needsTokenProbe) {
      try {
        const tokenInfo = await this.exchangeWorkspaceToken(false);
        tokenVerified = true;
        if (tokenInfo.tenantId?.trim()) this.tenantId = tokenInfo.tenantId.trim();
        if (tokenInfo.userId?.trim()) this.actorId = tokenInfo.userId.trim();
      } catch (error) {
        if (error instanceof AdminPortalApiError && error.status === 401) throw error;
        tokenError = error;
      }
    }

    let directoryVerified = false;
    let directoryError: unknown;
    try {
      const directory = await this.getSwitcherDirectory();
      directoryVerified = true;
      if (directory.tenantId?.trim()) this.tenantId = directory.tenantId.trim();
      if (directory.actorId?.trim()) this.actorId = directory.actorId.trim();
    } catch (error) {
      if (error instanceof AdminPortalApiError && error.status === 401) throw error;
      directoryError = error;
    }

    if (force && (tokenError || directoryError)) {
      throw tokenError ?? directoryError;
    }
    if (!tokenVerified && !directoryVerified) {
      throw directoryError ?? tokenError ?? new AdminPortalApiError(502, '', 'resolveContext');
    }
    if (directoryError instanceof AdminPortalApiError && (directoryError.status === 403 || directoryError.status === 409)) {
      throw directoryError;
    }
    if (!this.tenantId || !this.actorId) {
      throw directoryError ?? tokenError ?? new AdminPortalApiError(
        502,
        JSON.stringify({
          error: {
            code: 'incomplete_admin_context',
            message: '无法从 admin.openai.com 解析完整的 tenantId 与 actorId'
          }
        }),
        'resolveContext'
      );
    }

    this.contextResolved = true;
    await this.ctx.onContextResolved?.({ tenantId: this.tenantId, actorId: this.actorId });
    return { tenantId: this.tenantId, actorId: this.actorId };
  }

  getSwitcherDirectory(): Promise<AdminPortalSwitcherDirectoryResponse> {
    const id = encodeURIComponent(this.ctx.workspaceId);
    return this.request<AdminPortalSwitcherDirectoryResponse>(
      'GET',
      `/api/csr/workspaces/${id}/switcher-directory`,
      undefined,
      { requireContext: false }
    );
  }

  exchangeWorkspaceToken(forceExchange = false): Promise<AdminPortalWorkspaceTokenResponse> {
    return this.request<AdminPortalWorkspaceTokenResponse>(
      'POST',
      '/auth/workspace-token',
      { workspaceId: this.ctx.workspaceId, forceExchange },
      { requireContext: false, csrContext: false }
    );
  }

  getBillingSubscription(): Promise<AdminPortalBillingSubscriptionResponse> {
    const id = encodeURIComponent(this.ctx.workspaceId);
    return this.request<AdminPortalBillingSubscriptionResponse>('GET', `/api/workspaces/${id}/billing/subscription`);
  }

  getBillingOverview(
    view: 'overview_core' | 'overview_details' = 'overview_details',
    includeSeatOptions = true
  ): Promise<AdminPortalBillingOverviewResponse> {
    const id = encodeURIComponent(this.ctx.workspaceId);
    const query = view === 'overview_details' && includeSeatOptions
      ? `view=${view}&overview_only=true&include_seat_options=true`
      : `view=${view}&overview_only=true`;
    return this.request<AdminPortalBillingOverviewResponse>('GET', `/api/workspaces/${id}/billing?${query}`);
  }

  getBillingSchedule(): Promise<AdminPortalBillingScheduleResponse> {
    const id = encodeURIComponent(this.ctx.workspaceId);
    return this.request<AdminPortalBillingScheduleResponse>('GET', `/api/workspaces/${id}/billing/billing-schedule`);
  }

  getPaymentMethods(): Promise<AdminPortalPaymentMethodsResponse> {
    const id = encodeURIComponent(this.ctx.workspaceId);
    return this.request<AdminPortalPaymentMethodsResponse>('GET', `/api/workspaces/${id}/billing/payment-methods`);
  }

  getTransactionHistory(limit = 10): Promise<AdminPortalTransactionHistoryResponse> {
    const id = encodeURIComponent(this.ctx.workspaceId);
    const normalizedLimit = Math.min(Math.max(Math.trunc(limit), 1), 50);
    return this.request<AdminPortalTransactionHistoryResponse>(
      'GET',
      `/api/workspaces/${id}/billing/transaction-history?limit=${normalizedLimit}`
    );
  }

  getSeatPreferences(): Promise<AdminPortalSeatPreferencesResponse> {
    const id = encodeURIComponent(this.ctx.workspaceId);
    return this.request<AdminPortalSeatPreferencesResponse>('GET', `/api/workspaces/${id}/billing/seat-preferences`);
  }

  getSeatBannerOptions(): Promise<AdminPortalSeatBannerOptionsResponse> {
    const id = encodeURIComponent(this.ctx.workspaceId);
    return this.request<AdminPortalSeatBannerOptionsResponse>('GET', `/api/workspaces/${id}/billing/seats/banner-options`);
  }

  getWallet(): Promise<AdminPortalWalletResponse> {
    const id = encodeURIComponent(this.ctx.workspaceId);
    return this.request<AdminPortalWalletResponse>('GET', `/api/workspaces/${id}/billing/wallet`);
  }

  getAutoReload(): Promise<AdminPortalAutoReloadResponse> {
    const id = encodeURIComponent(this.ctx.workspaceId);
    return this.request<AdminPortalAutoReloadResponse>('GET', `/api/workspaces/${id}/billing/auto-reload`);
  }

  previewSeatUpdate(input: {
    flowId: string;
    mutationAttemptId: string;
    updatedSeatQuantities: AdminPortalSeatQuantityPayload[];
    autoApplySeatsPromo?: boolean;
  }): Promise<AdminPortalSeatPreviewResponse> {
    const id = encodeURIComponent(this.ctx.workspaceId);
    return this.request<AdminPortalSeatPreviewResponse>('POST', `/api/workspaces/${id}/billing/seats/preview`, {
      flow_id: input.flowId,
      mutation_attempt_id: input.mutationAttemptId,
      updated_seat_quantities: input.updatedSeatQuantities,
      auto_apply_seats_promo: input.autoApplySeatsPromo ?? true
    });
  }

  updateSeats(input: {
    flowId: string;
    mutationAttemptId: string;
    updatedSeatQuantities: AdminPortalSeatQuantityPayload[];
    autoApplySeatsPromo?: boolean;
    prorationQuoteId?: string | null;
  }): Promise<Record<string, unknown>> {
    const id = encodeURIComponent(this.ctx.workspaceId);
    return this.request<Record<string, unknown>>('POST', `/api/workspaces/${id}/billing/seats/update`, {
      flow_id: input.flowId,
      mutation_attempt_id: input.mutationAttemptId,
      updated_seat_quantities: input.updatedSeatQuantities,
      auto_apply_seats_promo: input.autoApplySeatsPromo ?? true,
      proration_quote_id: input.prorationQuoteId ?? null
    });
  }

  /**
   * 聚合拉取 admin.openai.com Workspace 账单与订阅新接口。
   * 核心接口（subscription、overview_details）严格校验成功，辅助接口允许容错降级。
   */
  async getBillingBundle(): Promise<AdminPortalBillingBundle> {
    const context = await this.resolveContext();
    const [subscription, overviewDetails] = await Promise.all([
      this.getBillingSubscription(),
      this.getBillingOverview('overview_details', true)
    ]);
    const [overviewCore, billingSchedule, paymentMethods, transactionHistory, seatPreferences, wallet, autoReload] = await Promise.all([
      this.optionalFetch(() => this.getBillingOverview('overview_core', false)),
      this.optionalFetch(() => this.getBillingSchedule()),
      this.optionalFetch(() => this.getPaymentMethods()),
      this.optionalFetch(() => this.getTransactionHistory(10)),
      this.optionalFetch(() => this.getSeatPreferences()),
      this.optionalFetch(() => this.getWallet()),
      this.optionalFetch(() => this.getAutoReload())
    ]);
    return {
      context,
      subscription,
      overviewDetails,
      overviewCore,
      billingSchedule,
      paymentMethods,
      transactionHistory,
      seatPreferences,
      wallet,
      autoReload
    };
  }

  private async optionalFetch<T>(fn: () => Promise<T>): Promise<T | null> {
    try {
      return await fn();
    } catch (error) {
      if (error instanceof AdminPortalApiError && error.status === 401) throw error;
      return null;
    }
  }
}
