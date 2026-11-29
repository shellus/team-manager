export interface AdminPortalCookieRecord {
  name: string;
  value: string;
  domain?: string;
  path?: string;
  expires?: number;
  httpOnly?: boolean;
  secure?: boolean;
  sameSite?: string;
}

export interface ParsedAdminPortalSessionInput {
  cookies: Record<string, string>;
  cookieHeader: string;
  cookieNames: string[];
  tenantId?: string;
  actorId?: string;
  source?: string;
  hasAuthCookie: boolean;
}

export type AdminPortalSessionParseResult =
  | ParsedAdminPortalSessionInput
  | { error: string };

export interface AdminPortalSessionInputInspection {
  valid: boolean;
  message: string;
  cookieCount?: number;
  cookieNames?: string[];
  hasAuthCookie?: boolean;
  tenantId?: string;
  actorId?: string;
}

const ADMIN_AUTH_COOKIE_PATTERNS = [
  /^oai-access-token(?:\.|$)/i,
  /^__session(?:\.|$)/i,
  /^admin-portal-auth-cookie-generation$/i,
  /^admin-portal-workspace-token-login$/i
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function readOptionalText(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function isSafeCookieName(name: string): boolean {
  return Boolean(name) && !/[=\s;\r\n]/.test(name);
}

function isSafeCookieValue(value: string): boolean {
  return !/[\r\n]/.test(value);
}

function matchesAdminPortalDomain(domain: unknown): boolean {
  if (typeof domain !== 'string' || !domain.trim()) return true;
  const normalized = domain.trim().toLowerCase().replace(/^\./, '');
  return normalized === 'admin.openai.com' || normalized === 'openai.com';
}

function domainPriority(domain: unknown): number {
  if (typeof domain !== 'string' || !domain.trim()) return 2;
  const normalized = domain.trim().toLowerCase().replace(/^\./, '');
  if (normalized === 'admin.openai.com') return 3;
  if (normalized === 'openai.com') return 1;
  return 0;
}

export function serializeAdminPortalCookieHeader(cookies: Record<string, string>): string {
  return Object.entries(cookies)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, value]) => `${name}=${value}`)
    .join('; ');
}

export function extractTenantIdFromAdminCookies(cookies: Record<string, string>): string | undefined {
  for (const [name, value] of Object.entries(cookies)) {
    if (/^oai-tenant(?:\.|$)/i.test(name) && value.trim()) {
      const decoded = safeDecodeURIComponent(value.trim());
      if (/^tenant_[a-z0-9_-]+$/i.test(decoded)) return decoded;
    }
  }
  return undefined;
}

export function hasAdminPortalAuthCookie(cookieNames: readonly string[]): boolean {
  return cookieNames.some((name) => ADMIN_AUTH_COOKIE_PATTERNS.some((pattern) => pattern.test(name)));
}

function safeDecodeURIComponent(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

type CookieMapParseResult =
  | { ok: true; cookies: Record<string, string> }
  | { ok: false; error: string };

function parseCookieHeaderString(header: string): CookieMapParseResult {
  const stripped = header.trim().replace(/^cookie\s*:\s*/i, '').trim();
  if (!stripped) return { ok: false, error: 'Admin Console Cookie 不能为空' };
  const cookies: Record<string, string> = {};
  for (const segment of stripped.split(';')) {
    const part = segment.trim();
    if (!part) continue;
    const eqIndex = part.indexOf('=');
    if (eqIndex <= 0) continue;
    const name = part.slice(0, eqIndex).trim();
    const value = part.slice(eqIndex + 1).trim();
    if (!isSafeCookieName(name) || !isSafeCookieValue(value)) {
      return { ok: false, error: `包含非法 Cookie 字段：${name || '(空)'}` };
    }
    if (value) cookies[name] = value;
  }
  if (Object.keys(cookies).length === 0) {
    return { ok: false, error: '未解析到有效的 Cookie 键值对' };
  }
  return { ok: true, cookies };
}

function parseCookieArray(items: unknown[]): CookieMapParseResult {
  const cookies: Record<string, string> = {};
  const priorities = new Map<string, number>();
  for (const entry of items) {
    if (!isRecord(entry)) continue;
    if (!matchesAdminPortalDomain(entry.domain)) continue;
    const name = readOptionalText(entry.name);
    const value = typeof entry.value === 'string' ? entry.value : undefined;
    if (!name || value === undefined || !value.length) continue;
    if (!isSafeCookieName(name) || !isSafeCookieValue(value)) {
      return { ok: false, error: `包含非法 Cookie 字段：${name}` };
    }
    const priority = domainPriority(entry.domain);
    const currentPriority = priorities.get(name) ?? -1;
    if (priority >= currentPriority) {
      cookies[name] = value;
      priorities.set(name, priority);
    }
  }
  if (Object.keys(cookies).length === 0) {
    return { ok: false, error: 'Cookie 数组中未找到适用于 admin.openai.com 的有效 Cookie' };
  }
  return { ok: true, cookies };
}

function parseCookieRecord(record: Record<string, unknown>): CookieMapParseResult {
  const cookies: Record<string, string> = {};
  for (const [key, value] of Object.entries(record)) {
    if (typeof value !== 'string') continue;
    const name = key.trim();
    const trimmed = value.trim();
    if (!name || !trimmed) continue;
    if (!isSafeCookieName(name) || !isSafeCookieValue(trimmed)) {
      return { ok: false, error: `包含非法 Cookie 字段：${name}` };
    }
    cookies[name] = trimmed;
  }
  if (Object.keys(cookies).length === 0) {
    return { ok: false, error: '未解析到有效的 Cookie 键值对' };
  }
  return { ok: true, cookies };
}

function buildParsedResult(
  cookies: Record<string, string>,
  meta: { tenantId?: string; actorId?: string; source?: string } = {}
): ParsedAdminPortalSessionInput {
  const cookieNames = Object.keys(cookies).sort((a, b) => a.localeCompare(b));
  const tenantId = meta.tenantId ?? extractTenantIdFromAdminCookies(cookies);
  return {
    cookies,
    cookieHeader: serializeAdminPortalCookieHeader(cookies),
    cookieNames,
    ...(tenantId ? { tenantId } : {}),
    ...(meta.actorId ? { actorId: meta.actorId } : {}),
    ...(meta.source ? { source: meta.source } : {}),
    hasAuthCookie: hasAdminPortalAuthCookie(cookieNames)
  };
}

function finalizeCookieMap(
  parsed: CookieMapParseResult,
  meta: { tenantId?: string; actorId?: string; source?: string } = {}
): AdminPortalSessionParseResult {
  return parsed.ok ? buildParsedResult(parsed.cookies, meta) : { error: parsed.error };
}

/**
 * 解析 admin.openai.com 会话输入。
 * 兼容：
 * 1. Cookie Header 字符串（支持可选 `Cookie:` 前缀）
 * 2. Playwright / 浏览器导出 cookies JSON 数组（字符串或已解析数组）
 * 3. 结构化对象 `{ cookieHeader | cookies | raw, tenantId?, actorId?, source? }`
 * 4. 扁平 `{ cookieName: cookieValue }` 对象
 */
export function parseAdminPortalSessionInput(raw: unknown): AdminPortalSessionParseResult {
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return { error: 'Admin Console Session 不能为空' };
    if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
      try {
        return parseAdminPortalSessionInput(JSON.parse(trimmed));
      } catch {
        // 如果不是合法 JSON，回退按 Cookie Header 字符串解析
      }
    }
    return finalizeCookieMap(parseCookieHeaderString(trimmed));
  }

  if (Array.isArray(raw)) {
    return finalizeCookieMap(parseCookieArray(raw));
  }

  if (!isRecord(raw)) {
    return { error: '不支持的 Admin Console Session 格式，请提供 Cookie 字符串或 cookies JSON' };
  }

  const meta = {
    tenantId: readOptionalText(raw.tenantId ?? raw.tenant_id),
    actorId: readOptionalText(raw.actorId ?? raw.actor_id ?? raw.userId ?? raw.user_id),
    source: readOptionalText(raw.source)
  };

  if (raw.raw !== undefined) {
    const inner = parseAdminPortalSessionInput(raw.raw);
    if ('error' in inner) return inner;
    return buildParsedResult(inner.cookies, {
      tenantId: meta.tenantId ?? inner.tenantId,
      actorId: meta.actorId ?? inner.actorId,
      source: meta.source ?? inner.source
    });
  }

  if (typeof raw.cookieHeader === 'string' || typeof raw.cookie_header === 'string') {
    const header = (raw.cookieHeader ?? raw.cookie_header) as string;
    return finalizeCookieMap(parseCookieHeaderString(header), meta);
  }

  if (raw.cookies !== undefined) {
    if (typeof raw.cookies === 'string') {
      return finalizeCookieMap(parseCookieHeaderString(raw.cookies), meta);
    }
    if (Array.isArray(raw.cookies)) {
      return finalizeCookieMap(parseCookieArray(raw.cookies), meta);
    }
    if (isRecord(raw.cookies)) {
      return finalizeCookieMap(parseCookieRecord(raw.cookies), meta);
    }
    return { error: 'cookies 字段格式无效' };
  }

  const reservedKeys = new Set(['tenantId', 'tenant_id', 'actorId', 'actor_id', 'userId', 'user_id', 'source']);
  const candidateCookies = Object.fromEntries(
    Object.entries(raw).filter(([key]) => !reservedKeys.has(key))
  );
  return finalizeCookieMap(parseCookieRecord(candidateCookies), meta);
}

export function inspectAdminPortalSessionInput(raw: unknown): AdminPortalSessionInputInspection {
  const parsed = parseAdminPortalSessionInput(raw);
  if ('error' in parsed) {
    return { valid: false, message: parsed.error };
  }
  return {
    valid: true,
    message: parsed.hasAuthCookie
      ? `识别到 ${parsed.cookieNames.length} 个 admin.openai.com Cookie（含核心认证 Cookie）`
      : `识别到 ${parsed.cookieNames.length} 个 Cookie，但未检测到常见认证 Cookie（如 oai-access-token.* / __session.*）`,
    cookieCount: parsed.cookieNames.length,
    cookieNames: parsed.cookieNames,
    hasAuthCookie: parsed.hasAuthCookie,
    ...(parsed.tenantId ? { tenantId: parsed.tenantId } : {}),
    ...(parsed.actorId ? { actorId: parsed.actorId } : {})
  };
}

/**
 * 合并响应 Set-Cookie 头到现有 admin.openai.com Cookie 映射中。
 * 支持轮换 oai-access-token.* / __session.* / admin-portal-auth-cookie-generation 等 Cookie，
 * 同时处理 Max-Age=0 或空值的删除语义。
 */
export function mergeAdminPortalSetCookies(
  currentCookies: Record<string, string>,
  headers?: ReadonlyArray<readonly [string, string | null]>
): { changed: boolean; cookies: Record<string, string>; rotatedNames: string[] } {
  if (!headers || headers.length === 0) {
    return { changed: false, cookies: currentCookies, rotatedNames: [] };
  }
  const next: Record<string, string> = { ...currentCookies };
  const rotatedNames: string[] = [];
  let changed = false;

  for (const [rawKey, rawValue] of headers) {
    if (rawKey.toLowerCase() !== 'set-cookie' || typeof rawValue !== 'string') continue;
    const segments = rawValue.split(';').map((item) => item.trim()).filter(Boolean);
    if (segments.length === 0) continue;
    const first = segments[0]!;
    const eqIndex = first.indexOf('=');
    if (eqIndex <= 0) continue;
    const name = first.slice(0, eqIndex).trim();
    const value = first.slice(eqIndex + 1).trim();
    if (!isSafeCookieName(name) || !isSafeCookieValue(value)) continue;

    let domain: string | undefined;
    let isDelete = value.length === 0;
    for (const attr of segments.slice(1)) {
      const attrEq = attr.indexOf('=');
      const attrName = (attrEq >= 0 ? attr.slice(0, attrEq) : attr).trim().toLowerCase();
      const attrVal = attrEq >= 0 ? attr.slice(attrEq + 1).trim() : '';
      if (attrName === 'domain') domain = attrVal;
      if (attrName === 'max-age' && Number(attrVal) <= 0) isDelete = true;
      if (attrName === 'expires') {
        const parsedDate = Date.parse(attrVal);
        if (Number.isFinite(parsedDate) && parsedDate <= Date.now()) isDelete = true;
      }
    }
    if (domain && !matchesAdminPortalDomain(domain)) continue;

    if (isDelete) {
      if (name in next) {
        delete next[name];
        changed = true;
        rotatedNames.push(name);
      }
    } else if (next[name] !== value) {
      next[name] = value;
      changed = true;
      rotatedNames.push(name);
    }
  }

  return { changed, cookies: next, rotatedNames };
}
