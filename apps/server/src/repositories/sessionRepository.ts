import type { Kysely } from 'kysely';
import {
  extractTenantIdFromAdminCookies,
  hasAdminPortalAuthCookie,
  mergeAdminPortalSetCookies,
  serializeAdminPortalCookieHeader,
  type AdminPortalSessionStatusView,
  type ChatGptSessionInput
} from '@team-manager/shared';
import type { Database } from '../database/schema.js';
import { SecretCipher, sha256, type EncryptedValue } from '../secretCipher.js';
import type { HttpHeaderList } from '../transport.js';

export type AccessContext =
  | { kind: 'personal'; personalSpaceId: string }
  | { kind: 'workspace'; workspaceId: string };

export interface SaveSessionRevisionInput {
  accountId: string;
  session: unknown;
  source: string;
  sourceUpdatedAt?: Date | string | null;
  observedEmail?: string | null;
  observedPersonalAccountId?: string | null;
}

export interface StoredAdminPortalSession {
  cookies: Record<string, string>;
  cookieHeader: string;
  cookieNames: string[];
  hasAuthCookie: boolean;
  tenantId?: string;
  actorId?: string;
  source: string;
  status: 'unknown' | 'valid' | 'invalid';
  checkedAt?: string;
  updatedAt: string;
}

export interface SaveAdminPortalSessionInput {
  accountId: string;
  cookies: Record<string, string>;
  source?: string;
  tenantId?: string | null;
  actorId?: string | null;
  status?: 'unknown' | 'valid' | 'invalid';
  checkedAt?: Date | string | null;
}

export class SessionRepository {
  constructor(
    private readonly db: Kysely<Database>,
    private readonly cipher: SecretCipher
  ) {}

  async saveRevision(input: SaveSessionRevisionInput): Promise<string> {
    const plaintext = stableJson(input.session);
    const digest = sha256(plaintext);
    const execute = async (trx: Kysely<Database>) => {
      const existing = await trx.selectFrom('account_session_revisions')
        .select('id').where('account_id', '=', input.accountId).where('plaintext_sha256', '=', digest).executeTakeFirst();
      const id = existing?.id ?? await this.insertRevision(trx as Kysely<Database>, input, plaintext, digest);
      await trx.updateTable('accounts').set({ current_session_revision_id: id })
        .where('id', '=', input.accountId).executeTakeFirstOrThrow();
      await trx.deleteFrom('account_session_revisions')
        .where('account_id', '=', input.accountId).where('id', '!=', id).execute();
      return id;
    };
    return this.db.isTransaction ? execute(this.db) : this.db.transaction().execute(execute);
  }

  async currentSession(accountId: string): Promise<unknown | undefined> {
    const row = await this.db.selectFrom('accounts as a')
      .innerJoin('account_session_revisions as r', 'r.id', 'a.current_session_revision_id')
      .select(['r.ciphertext', 'r.nonce', 'r.auth_tag', 'r.key_version'])
      .where('a.id', '=', accountId).executeTakeFirst();
    if (!row) return undefined;
    return JSON.parse(this.cipher.decrypt(toEncrypted(row), `account-session:${accountId}`));
  }

  async replaceCurrent(input: {
    accountId: string;
    personalSpaceId: string;
    session: ChatGptSessionInput;
    source: string;
    sourceUpdatedAt?: Date | string | null;
  }): Promise<string> {
    const execute = async (trx: Kysely<Database>) => {
      const sessions = trx === this.db ? this : new SessionRepository(trx, this.cipher);
      const workspace = await trx.selectFrom('workspaces').select('id')
        .where('external_id', '=', input.session.account.id).executeTakeFirst();
      const revisionId = await sessions.saveRevision({
        accountId: input.accountId,
        session: input.session,
        source: input.source,
        sourceUpdatedAt: input.sourceUpdatedAt,
        observedEmail: input.session.user.email,
        observedPersonalAccountId: workspace || input.session.account.structure === 'workspace' ? null : input.session.account.id
      });
      await sessions.invalidateAccessTokens(input.accountId);
      if (workspace) {
        await sessions.saveAccessToken(
          input.accountId,
          { kind: 'workspace', workspaceId: workspace.id },
          input.session.accessToken,
          { status: 'unknown' }
        );
      } else if (input.session.account.structure !== 'workspace') {
        await trx.updateTable('personal_spaces').set({ remote_account_id: input.session.account.id })
          .where('id', '=', input.personalSpaceId).executeTakeFirstOrThrow();
        await sessions.saveAccessToken(
          input.accountId,
          { kind: 'personal', personalSpaceId: input.personalSpaceId },
          input.session.accessToken,
          { status: 'unknown' }
        );
      }
      return revisionId;
    };
    return this.db.isTransaction ? execute(this.db) : this.db.transaction().execute(execute);
  }

  async saveAccessToken(accountId: string, context: AccessContext, accessToken: string, input: {
    expiresAt?: Date | string | null;
    checkedAt?: Date | string | null;
    status?: 'unknown' | 'valid' | 'invalid';
  } = {}): Promise<void> {
    const contextKey = context.kind === 'personal' ? `personal:${context.personalSpaceId}` : `workspace:${context.workspaceId}`;
    const encrypted = this.cipher.encrypt(accessToken, `access-context:${accountId}:${contextKey}`);
    const values = {
      account_id: accountId,
      personal_space_id: context.kind === 'personal' ? context.personalSpaceId : null,
      workspace_id: context.kind === 'workspace' ? context.workspaceId : null,
      ciphertext: encrypted.ciphertext,
      nonce: encrypted.nonce,
      auth_tag: encrypted.authTag,
      key_version: encrypted.keyVersion,
      expires_at: input.expiresAt ?? null,
      checked_at: input.checkedAt ?? null,
      status: input.status ?? 'unknown'
    };
    await this.db.insertInto('account_access_contexts').values(values)
      .onConflict((oc) => oc.columns(['account_id', 'personal_space_id', 'workspace_id']).doUpdateSet(values)).execute();
  }

  async accessToken(accountId: string, context: AccessContext): Promise<string | undefined> {
    let query = this.db.selectFrom('account_access_contexts').selectAll().where('account_id', '=', accountId);
    query = context.kind === 'personal'
      ? query.where('personal_space_id', '=', context.personalSpaceId).where('workspace_id', 'is', null)
      : query.where('workspace_id', '=', context.workspaceId).where('personal_space_id', 'is', null);
    const row = await query.executeTakeFirst();
    if (!row || row.status === 'invalid' || (row.expires_at && new Date(row.expires_at).getTime() <= Date.now())) return undefined;
    const contextKey = context.kind === 'personal' ? `personal:${context.personalSpaceId}` : `workspace:${context.workspaceId}`;
    return this.cipher.decrypt(toEncrypted(row), `access-context:${accountId}:${contextKey}`);
  }

  async invalidateWorkspaceAccessTokens(accountId: string): Promise<number> {
    const result = await this.db.updateTable('account_access_contexts').set({
      status: 'invalid',
      checked_at: new Date()
    }).where('account_id', '=', accountId).where('workspace_id', 'is not', null).executeTakeFirst();
    return Number(result.numUpdatedRows);
  }

  async invalidateAccessTokens(accountId: string): Promise<number> {
    const result = await this.db.updateTable('account_access_contexts').set({
      status: 'invalid',
      checked_at: new Date()
    }).where('account_id', '=', accountId).executeTakeFirst();
    return Number(result.numUpdatedRows);
  }

  async saveAdminSession(input: SaveAdminPortalSessionInput): Promise<AdminPortalSessionStatusView> {
    const sortedCookies = Object.fromEntries(
      Object.entries(input.cookies)
        .filter(([name, value]) => Boolean(name.trim()) && typeof value === 'string' && value.length > 0)
        .sort(([a], [b]) => a.localeCompare(b))
    );
    const cookieNames = Object.keys(sortedCookies);
    const plaintext = stableJson({ cookies: sortedCookies });
    const digest = sha256(plaintext);
    const encrypted = this.cipher.encrypt(plaintext, `account-admin-session:${input.accountId}`);
    const tenantId = input.tenantId ?? extractTenantIdFromAdminCookies(sortedCookies) ?? null;
    const values = {
      account_id: input.accountId,
      ciphertext: encrypted.ciphertext,
      nonce: encrypted.nonce,
      auth_tag: encrypted.authTag,
      key_version: encrypted.keyVersion,
      plaintext_sha256: digest,
      cookie_names: { items: cookieNames },
      tenant_id: tenantId,
      actor_id: input.actorId ?? null,
      source: input.source?.trim() || 'manual',
      status: input.status ?? 'unknown',
      checked_at: input.checkedAt ?? null
    };
    const row = await this.db.insertInto('account_admin_sessions').values(values)
      .onConflict((oc) => oc.column('account_id').doUpdateSet({
        ciphertext: values.ciphertext,
        nonce: values.nonce,
        auth_tag: values.auth_tag,
        key_version: values.key_version,
        plaintext_sha256: values.plaintext_sha256,
        cookie_names: values.cookie_names,
        tenant_id: values.tenant_id,
        actor_id: values.actor_id,
        source: values.source,
        status: values.status,
        checked_at: values.checked_at
      }))
      .returningAll()
      .executeTakeFirstOrThrow();
    return adminSessionStatusFromRow(row);
  }

  async getAdminSession(accountId: string): Promise<StoredAdminPortalSession | undefined> {
    const row = await this.db.selectFrom('account_admin_sessions')
      .selectAll()
      .where('account_id', '=', accountId)
      .executeTakeFirst();
    if (!row) return undefined;
    const parsed = JSON.parse(this.cipher.decrypt(toEncrypted(row), `account-admin-session:${accountId}`)) as {
      cookies?: Record<string, string>;
    };
    const cookies = parsed.cookies && typeof parsed.cookies === 'object' ? parsed.cookies : {};
    const cookieNames = Object.keys(cookies).sort((a, b) => a.localeCompare(b));
    return {
      cookies,
      cookieHeader: serializeAdminPortalCookieHeader(cookies),
      cookieNames,
      hasAuthCookie: hasAdminPortalAuthCookie(cookieNames),
      ...(row.tenant_id ? { tenantId: row.tenant_id } : {}),
      ...(row.actor_id ? { actorId: row.actor_id } : {}),
      source: row.source,
      status: normalizeAdminSessionStatus(row.status),
      ...(row.checked_at ? { checkedAt: new Date(row.checked_at as unknown as string).toISOString() } : {}),
      updatedAt: new Date(row.updated_at as unknown as string).toISOString()
    };
  }

  async getAdminSessionStatus(accountId: string): Promise<AdminPortalSessionStatusView> {
    const row = await this.db.selectFrom('account_admin_sessions')
      .select(['cookie_names', 'tenant_id', 'actor_id', 'source', 'status', 'checked_at', 'updated_at'])
      .where('account_id', '=', accountId)
      .executeTakeFirst();
    if (!row) return missingAdminSessionStatus();
    return adminSessionStatusFromRow(row);
  }

  async updateAdminSessionMetadata(accountId: string, patch: {
    status?: 'unknown' | 'valid' | 'invalid';
    tenantId?: string | null;
    actorId?: string | null;
    checkedAt?: Date | string | null;
  }): Promise<void> {
    const update: Record<string, unknown> = {};
    if (patch.status !== undefined) update.status = patch.status;
    if (patch.tenantId !== undefined) update.tenant_id = patch.tenantId;
    if (patch.actorId !== undefined) update.actor_id = patch.actorId;
    if (patch.checkedAt !== undefined) update.checked_at = patch.checkedAt;
    if (Object.keys(update).length === 0) return;
    await this.db.updateTable('account_admin_sessions').set(update).where('account_id', '=', accountId).execute();
  }

  async mergeAdminSessionSetCookies(
    accountId: string,
    headers?: HttpHeaderList
  ): Promise<{ changed: boolean; cookies?: Record<string, string>; rotatedNames: string[] }> {
    if (!headers || headers.length === 0) return { changed: false, rotatedNames: [] };
    const existing = await this.getAdminSession(accountId);
    if (!existing) return { changed: false, rotatedNames: [] };
    const merged = mergeAdminPortalSetCookies(existing.cookies, headers);
    if (!merged.changed) return { changed: false, rotatedNames: [] };
    if (Object.keys(merged.cookies).length === 0) return { changed: false, rotatedNames: [] };
    await this.saveAdminSession({
      accountId,
      cookies: merged.cookies,
      source: existing.source,
      tenantId: extractTenantIdFromAdminCookies(merged.cookies) ?? existing.tenantId ?? null,
      actorId: existing.actorId ?? null,
      status: existing.status,
      checkedAt: existing.checkedAt ?? null
    });
    return { changed: true, cookies: merged.cookies, rotatedNames: merged.rotatedNames };
  }

  async deleteAdminSession(accountId: string): Promise<boolean> {
    const result = await this.db.deleteFrom('account_admin_sessions')
      .where('account_id', '=', accountId)
      .executeTakeFirst();
    return Number(result.numDeletedRows) > 0;
  }

  private async insertRevision(db: Kysely<Database>, input: SaveSessionRevisionInput, plaintext: string, digest: string): Promise<string> {
    const encrypted = this.cipher.encrypt(plaintext, `account-session:${input.accountId}`);
    const row = await db.insertInto('account_session_revisions').values({
      account_id: input.accountId,
      ciphertext: encrypted.ciphertext,
      nonce: encrypted.nonce,
      auth_tag: encrypted.authTag,
      key_version: encrypted.keyVersion,
      plaintext_sha256: digest,
      source: input.source,
      source_updated_at: input.sourceUpdatedAt ?? null,
      observed_email: input.observedEmail ?? null,
      observed_personal_account_id: input.observedPersonalAccountId ?? null
    }).returning('id').executeTakeFirstOrThrow();
    return row.id;
  }
}

function stableJson(value: unknown): string {
  return JSON.stringify(value, (_key, item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return item;
    return Object.fromEntries(Object.entries(item as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)));
  });
}

function toEncrypted(row: { ciphertext: string; nonce: string; auth_tag: string; key_version: string }): EncryptedValue {
  return { ciphertext: row.ciphertext, nonce: row.nonce, authTag: row.auth_tag, keyVersion: row.key_version };
}

export function missingAdminSessionStatus(): AdminPortalSessionStatusView {
  return {
    configured: false,
    status: 'missing',
    cookieCount: 0,
    cookieNames: [],
    hasAuthCookie: false
  };
}

export function adminSessionStatusFromRow(row: {
  cookie_names: unknown;
  tenant_id: string | null;
  actor_id: string | null;
  source: string;
  status: string;
  checked_at: unknown;
  updated_at: unknown;
}): AdminPortalSessionStatusView {
  const cookieNames = extractCookieNames(row.cookie_names);
  const checkedAtIso = row.checked_at ? new Date(row.checked_at as string | Date).toISOString() : undefined;
  const updatedAtIso = new Date(row.updated_at as string | Date).toISOString();
  return {
    configured: cookieNames.length > 0,
    status: cookieNames.length > 0 ? normalizeAdminSessionStatus(row.status) : 'missing',
    cookieCount: cookieNames.length,
    cookieNames,
    hasAuthCookie: hasAdminPortalAuthCookie(cookieNames),
    ...(row.tenant_id ? { tenantId: row.tenant_id } : {}),
    ...(row.actor_id ? { actorId: row.actor_id } : {}),
    source: row.source,
    ...(checkedAtIso ? { checkedAt: checkedAtIso } : {}),
    updatedAt: updatedAtIso
  };
}

function extractCookieNames(value: unknown): string[] {
  if (Array.isArray(value)) return value.filter((item): item is string => typeof item === 'string');
  if (value && typeof value === 'object' && Array.isArray((value as { items?: unknown }).items)) {
    return (value as { items: unknown[] }).items.filter((item): item is string => typeof item === 'string');
  }
  return [];
}

function normalizeAdminSessionStatus(value: string): 'unknown' | 'valid' | 'invalid' {
  return value === 'valid' || value === 'invalid' ? value : 'unknown';
}
