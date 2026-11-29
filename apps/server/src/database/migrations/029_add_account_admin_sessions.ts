import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    create table account_admin_sessions (
      account_id uuid primary key references accounts(id) on delete cascade,
      ciphertext text not null,
      nonce text not null,
      auth_tag text not null,
      key_version text not null,
      plaintext_sha256 text not null,
      cookie_names jsonb not null default '{"items":[]}'::jsonb,
      tenant_id text,
      actor_id text,
      source text not null default 'manual',
      status text not null default 'unknown' check (status in ('unknown', 'valid', 'invalid')),
      checked_at timestamptz,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    )
  `.execute(db);

  await sql`
    create trigger trg_account_admin_sessions_updated_at
    before update on account_admin_sessions
    for each row execute function set_updated_at()
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop trigger if exists trg_account_admin_sessions_updated_at on account_admin_sessions`.execute(db);
  await sql`drop table if exists account_admin_sessions`.execute(db);
}
