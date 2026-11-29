import assert from 'node:assert/strict';
import test from 'node:test';
import {
  inspectAdminPortalSessionInput,
  mergeAdminPortalSetCookies,
  parseAdminPortalSessionInput
} from '@team-manager/shared';
import { ADMIN_PORTAL_BASE_URL, ADMIN_PORTAL_UPSTREAM, AdminPortalApi, AdminPortalApiError } from './adminPortalApi.js';
import type { HttpRequest, HttpResponse, Transport } from './transport.js';
import {
  assertSeatAdjustmentSafetyGate,
  buildAdminBillingSnapshotPayload,
  buildAdminSubscriptionSnapshot,
  buildSeatAdjustPreviewView,
  validateSeatAdjustmentTarget
} from './services/workspaceOperationService.js';

test('parseAdminPortalSessionInput 支持 Cookie Header 字符串与 Playwright JSON 数组', () => {
  const fromHeader = parseAdminPortalSessionInput(
    'Cookie: admin-portal-auth-cookie-generation=gen1; oai-access-token.gen1=tok_abc; oai-tenant.gen1=tenant_123456; __session.gen1=sess_xyz'
  );
  assert.equal('error' in fromHeader, false);
  if (!('error' in fromHeader)) {
    assert.equal(fromHeader.hasAuthCookie, true);
    assert.equal(fromHeader.tenantId, 'tenant_123456');
    assert.deepEqual(fromHeader.cookieNames, [
      '__session.gen1',
      'admin-portal-auth-cookie-generation',
      'oai-access-token.gen1',
      'oai-tenant.gen1'
    ]);
  }

  const fromPlaywright = parseAdminPortalSessionInput([
    { name: 'oai-access-token.g2', value: 'tok_2', domain: 'admin.openai.com' },
    { name: 'oai-did', value: 'did_shared', domain: '.openai.com' },
    { name: 'oai-did', value: 'did_admin', domain: 'admin.openai.com' },
    { name: 'other_site', value: 'ignored', domain: 'chatgpt.com' }
  ]);
  assert.equal('error' in fromPlaywright, false);
  if (!('error' in fromPlaywright)) {
    assert.equal(fromPlaywright.cookies['oai-access-token.g2'], 'tok_2');
    assert.equal(fromPlaywright.cookies['oai-did'], 'did_admin');
    assert.equal('other_site' in fromPlaywright.cookies, false);
    assert.equal(fromPlaywright.hasAuthCookie, true);
  }

  const inspection = inspectAdminPortalSessionInput('foo=bar');
  assert.equal(inspection.valid, true);
  assert.equal(inspection.hasAuthCookie, false);

  const empty = parseAdminPortalSessionInput('   ');
  assert.equal('error' in empty, true);
});

test('mergeAdminPortalSetCookies 轮换新 Cookie 并删除已过期 Cookie', () => {
  const result = mergeAdminPortalSetCookies(
    {
      'oai-access-token.g1': 'old_token',
      '__session.g1': 'old_session',
      'oai-did': 'keep_me'
    },
    [
      ['set-cookie', 'oai-access-token.g1=new_token; Path=/; HttpOnly; Secure'],
      ['Set-Cookie', '__session.g1=; Max-Age=0; Path=/'],
      ['set-cookie', 'other=ignored; Domain=chatgpt.com; Path=/']
    ]
  );
  assert.equal(result.changed, true);
  assert.equal(result.cookies['oai-access-token.g1'], 'new_token');
  assert.equal('__session.g1' in result.cookies, false);
  assert.equal(result.cookies['oai-did'], 'keep_me');
  assert.equal('other' in result.cookies, false);
  assert.deepEqual(result.rotatedNames, ['oai-access-token.g1', '__session.g1']);
});

test('AdminPortalApi 自动解析 tenantId/actorId、通过 Transport 发送具名请求并同步 Set-Cookie 轮换', async () => {
  const requests: HttpRequest[] = [];
  let rotatedHeadersCount = 0;
  let resolvedContext: { tenantId?: string; actorId?: string } | undefined;

  const transport: Transport = {
    async fetch(req: HttpRequest): Promise<HttpResponse> {
      requests.push(req);
      if (req.path === '/auth/workspace-token') {
        assert.equal(req.method, 'POST');
        assert.equal(req.headers.Origin, ADMIN_PORTAL_BASE_URL);
        assert.equal(req.headers['Sec-Fetch-Dest'], 'empty');
        assert.equal(req.headers['Sec-Fetch-Mode'], 'cors');
        assert.equal(req.headers['Sec-Fetch-Site'], 'same-origin');
        assert.equal('x-admin-portal-client' in req.headers, false);
        assert.equal('x-admin-portal-tenant' in req.headers, false);
        assert.equal('x-admin-portal-user' in req.headers, false);
        return {
          status: 200,
          body: JSON.stringify({
            enabled: true,
            exchanged: true,
            userId: 'user-actor-1',
            tenantId: 'tenant_abc123',
            workspaceId: 'ws-ext-1'
          })
        };
      }
      if (req.path.includes('/switcher-directory')) {
        assert.equal(req.method, 'GET');
        assert.equal('Origin' in req.headers, false);
        assert.equal(req.headers['x-admin-portal-client'], 'csr');
        assert.equal(req.headers['x-admin-portal-tenant'], 'tenant_abc123');
        assert.equal(req.headers['x-admin-portal-user'], 'user-actor-1');
        return {
          status: 200,
          headers: [['set-cookie', 'oai-access-token.g1=rotated_tok; Path=/; HttpOnly']],
          body: JSON.stringify({
            actorId: 'user-actor-1',
            tenantId: 'tenant_abc123',
            workspaceId: 'ws-ext-1'
          })
        };
      }
      if (req.path.endsWith('/billing/seats/preview')) {
        assert.equal(req.method, 'POST');
        assert.equal(req.headers.Origin, ADMIN_PORTAL_BASE_URL);
        return {
          status: 200,
          body: JSON.stringify({
            amount_due: { amount: 775, tax_amount: 0, amount_excluding_tax: 775 },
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
            proration_quote_id: null
          })
        };
      }
      return { status: 404, body: '{}' };
    }
  };

  const api = new AdminPortalApi({
    workspaceId: 'ws-ext-1',
    cookies: { 'oai-access-token.g1': 'initial_tok', '__session.g1': 'sess_1' },
    proxy: 'http://127.0.0.1:7890',
    onSetCookieHeaders: () => { rotatedHeadersCount += 1; },
    onContextResolved: (ctx) => { resolvedContext = ctx; }
  }, transport);

  const preview = await api.previewSeatUpdate({
    flowId: 'flow-1',
    mutationAttemptId: 'attempt-1',
    updatedSeatQuantities: [{ seat_type: 'default', quantity: 2 }, { seat_type: 'prolite', quantity: 0 }]
  });

  assert.equal(preview.proposed_recurring?.amount_due?.amount, 0);
  assert.equal(rotatedHeadersCount, 1);
  assert.deepEqual(resolvedContext, { tenantId: 'tenant_abc123', actorId: 'user-actor-1' });
  assert.deepEqual(
    requests.map((req) => `${req.method} ${req.path}`),
    [
      'POST /auth/workspace-token',
      'GET /api/csr/workspaces/ws-ext-1/switcher-directory',
      'POST /api/workspaces/ws-ext-1/billing/seats/preview'
    ]
  );

  for (const req of requests) {
    assert.equal(req.baseUrl, ADMIN_PORTAL_BASE_URL);
    assert.equal(req.upstream, ADMIN_PORTAL_UPSTREAM);
    assert.equal(req.proxy, 'http://127.0.0.1:7890');
    assert.equal(req.headers['Sec-Fetch-Dest'], 'empty');
    assert.equal(req.headers['Sec-Fetch-Mode'], 'cors');
    assert.equal(req.headers['Sec-Fetch-Site'], 'same-origin');
  }
  assert.equal(requests[2]?.headers.Origin, ADMIN_PORTAL_BASE_URL);
  assert.equal(requests[2]?.headers['x-admin-portal-client'], 'csr');
  assert.equal(requests[2]?.headers['x-admin-portal-tenant'], 'tenant_abc123');
  assert.equal(requests[2]?.headers['x-admin-portal-user'], 'user-actor-1');
  assert.match(requests[2]?.headers.Cookie ?? '', /oai-access-token\.g1=rotated_tok/);
});

test('AdminPortalApi 即使 Cookie 含 oai-tenant.*，上游探针失败时 resolveContext 必须抛错且不回调 onContextResolved', async () => {
  let resolvedCalled = 0;
  const transport: Transport = {
    async fetch(req: HttpRequest): Promise<HttpResponse> {
      if (req.path === '/auth/workspace-token') {
        return {
          status: 403,
          body: JSON.stringify({ error: { code: 'untrusted_request_origin', message: 'The request must originate from the Admin Portal.' } })
        };
      }
      if (req.path.includes('/switcher-directory')) {
        return {
          status: 409,
          body: JSON.stringify({ error: { code: 'user_context_mismatch', message: 'The authenticated user has changed.' }, redirectTo: '/' })
        };
      }
      return { status: 404, body: '{}' };
    }
  };

  const api = new AdminPortalApi({
    workspaceId: 'ws-ext-1',
    cookies: {
      'oai-tenant.g1': 'tenant_from_cookie',
      'oai-access-token.g1': 'tok_1'
    },
    onContextResolved: () => { resolvedCalled += 1; }
  }, transport);

  await assert.rejects(
    api.resolveContext(true),
    (error: unknown) => error instanceof AdminPortalApiError && error.status === 403 && error.code === 'untrusted_request_origin'
  );
  await assert.rejects(
    api.resolveContext(false),
    (error: unknown) => error instanceof AdminPortalApiError && error.status === 409 && error.code === 'user_context_mismatch'
  );
  assert.equal(resolvedCalled, 0);
});

test('AdminPortalApi force=true 时 workspace-token 成功但 switcher-directory 返回 409 仍必须失败', async () => {
  let resolvedCalled = 0;
  const transport: Transport = {
    async fetch(req: HttpRequest): Promise<HttpResponse> {
      if (req.path === '/auth/workspace-token') {
        return {
          status: 200,
          body: JSON.stringify({ enabled: true, exchanged: false, userId: 'user-1', tenantId: 'tenant_1', workspaceId: 'ws-ext-1' })
        };
      }
      if (req.path.includes('/switcher-directory')) {
        return {
          status: 409,
          body: JSON.stringify({ error: { code: 'user_context_mismatch', message: 'The authenticated user has changed.' } })
        };
      }
      return { status: 404, body: '{}' };
    }
  };

  const api = new AdminPortalApi({
    workspaceId: 'ws-ext-1',
    cookies: { 'oai-tenant.g1': 'tenant_1', 'oai-access-token.g1': 'tok_1' },
    onContextResolved: () => { resolvedCalled += 1; }
  }, transport);

  await assert.rejects(
    api.resolveContext(true),
    (error: unknown) => error instanceof AdminPortalApiError && error.status === 409 && error.code === 'user_context_mismatch'
  );
  assert.equal(resolvedCalled, 0);
});

test('AdminPortalApi 收到 401 时触发 onAuthFailure 并抛出可读错误', async () => {
  let authFailed = false;
  const transport: Transport = {
    async fetch(): Promise<HttpResponse> {
      return {
        status: 401,
        body: JSON.stringify({
          error: { code: 'authentication_required', message: 'Authentication is required.' },
          redirectTo: '/auth/login'
        })
      };
    }
  };
  const api = new AdminPortalApi({
    workspaceId: 'ws-ext-1',
    cookies: { '__session.g1': 'expired' },
    onAuthFailure: () => { authFailed = true; }
  }, transport);

  await assert.rejects(
    api.getBillingSubscription(),
    (error: unknown) => error instanceof AdminPortalApiError && error.status === 401 && error.code === 'authentication_required'
  );
  assert.equal(authFailed, true);
});

test('席位调整安全闸门与预览/账单快照解析', () => {
  const target = validateSeatAdjustmentTarget(2, 0);
  assert.deepEqual(target, { default: 2, prolite: 0, totalFixed: 2 });
  assert.throws(() => validateSeatAdjustmentTarget(0, 0), /至少为 1/);
  assert.throws(() => validateSeatAdjustmentTarget(-1, 2), /非负整数/);

  assert.doesNotThrow(() => assertSeatAdjustmentSafetyGate(
    { default: 2, prolite: 0, totalFixed: 2 },
    { default: 2, prolite: 0, totalFixed: 2 }
  ));
  assert.throws(() => assertSeatAdjustmentSafetyGate(
    { default: 1, prolite: 0, totalFixed: 1 },
    { default: 2, prolite: 0, totalFixed: 2 }
  ), /不能小于当前已占用固定席位数/);

  const previewView = buildSeatAdjustPreviewView({
    flowId: 'f-1',
    mutationAttemptId: 'm-1',
    occupied: { default: 2, prolite: 0, totalFixed: 2 },
    requested: { default: 2, prolite: 0, totalFixed: 2 },
    preview: {
      amount_due: { amount: 775, tax_amount: 0, amount_excluding_tax: 775 },
      applied_balance: 0,
      currency: 'aud',
      change_effective_at: 'renewal',
      current_recurring: {
        price_interval: 'month',
        seat_quantities: [{ seat_type: 'default', quantity: 3 }, { seat_type: 'prolite', quantity: 0 }],
        subtotal_amount: 4275,
        discount_amount: 3500,
        line_items: [{ seat_type: 'default', quantity: 3, unit_amount: 1425, subtotal_amount: 4275, tax_behavior: 'exclusive' }],
        amount_due: { amount: 775, tax_amount: 0, amount_excluding_tax: 775 }
      },
      proposed_recurring: {
        price_interval: 'month',
        seat_quantities: [{ seat_type: 'default', quantity: 2 }, { seat_type: 'prolite', quantity: 0 }],
        subtotal_amount: 2850,
        discount_amount: 2850,
        line_items: [{ seat_type: 'default', quantity: 2, unit_amount: 1425, subtotal_amount: 2850, tax_behavior: 'exclusive' }],
        amount_due: { amount: 0, tax_amount: 0, amount_excluding_tax: 0 }
      },
      default_payment_method: { card_brand: 'visa', card_last4: '4242' },
      proration_quote_id: null
    }
  });
  assert.equal(previewView.currency, 'AUD');
  assert.equal(previewView.proposedRecurring.amountDue.amount, 0);
  assert.equal(previewView.currentRecurring.amountDue.amount, 775);
  assert.deepEqual(previewView.defaultPaymentMethod, { brand: 'visa', last4: '4242' });

  const bundle = {
    context: { tenantId: 'tenant_1', actorId: 'user-1' },
    subscription: {
      subscription_id: 'sub-1',
      workspace_name: 'Example Org',
      member_count: 2,
      will_renew: true,
      active_until: '2026-11-29T01:54:09Z',
      is_usage_based: false,
      is_delinquent: false
    },
    overviewDetails: {
      billing: {
        seat_type_counts: { default: 2, prolite: 0, usage_based: 0 },
        subscription: {
          id: 'sub-1',
          plan_type: 'team',
          seat_capacity: [
            { type: 'default', paid: 3, renewal_requested: 2, pending_unoccupied_removal: 1 },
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
    },
    overviewCore: null,
    billingSchedule: {
      currency: 'AUD',
      current_price_interval: 'month',
      effective_on: '2026-11-29T01:54:09Z',
      minor_unit_exponent: 2,
      current: { amount: 4275, seat_counts: { default: 3, prolite: 0 } },
      renewal: { seat_counts: { default: 2, prolite: 0 }, month: { amount: 2850 } },
      applied_discounts: [{ discount_type: 'fixed', amount: 35, duration_num_periods: 48, discount_expires_at: '2030-09-29T01:54:09+00:00', promo_campaign_id: 'promo-partner-demo-AU-AUD' }]
    },
    paymentMethods: {
      payment_methods: [{ id: 'pm_1', type: 'card', card: { brand: 'visa', last4: '4242', exp_month: 12, exp_year: 2030 } }],
      default_payment_method_id: 'pm_1'
    },
    transactionHistory: {
      transactions: [{ id: 'in_1', created_at: '2026-10-29T01:54:31Z', amount: 775, currency: 'aud', status: 'paid', invoice_url: 'https://invoice.stripe.com/i/test', product: { type: 'subscription', plan: 'chatgptteamplan' } }]
    },
    seatPreferences: { default_seat_type: 'default', auto_accept_requests: false, auto_approve_seat_upgrades: false },
    wallet: { display_currency: 'aud', customer_balance: { balance: 0, currency: 'aud', refreshed_at: '2026-11-28T14:30:04Z' } },
    autoReload: { settings: { is_enabled: false } }
  };

  const billingPayload = buildAdminBillingSnapshotPayload(bundle);
  assert.equal(billingPayload.source, 'admin_portal');
  assert.equal((billingPayload.upcomingInvoice as { amount_due?: number }).amount_due, 0);

  const subSnap = buildAdminSubscriptionSnapshot(bundle);
  assert.equal(subSnap.subscription.seats_entitled, 3);
  assert.equal(subSnap.subscription.seats_in_use, 2);
  assert.equal(subSnap.subscription.will_renew, true);
  assert.equal(subSnap.account.workspaceName, 'Example Org');
});
