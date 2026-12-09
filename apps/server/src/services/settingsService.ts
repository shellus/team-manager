import type { Kysely } from 'kysely';
import type { Database } from '../database/schema.js';
import { ActivityLogRepository } from '../repositories/activityLogRepository.js';
import { SettingsRepository } from '../repositories/settingsRepository.js';
import type { SecretCipher } from '../secretCipher.js';
import { ServiceError } from '../serviceError.js';

const RETIRED_DEPLOYMENT_SETTING = 'credential_deployment_targets';

export class SettingsService {
  readonly #repo: SettingsRepository;
  readonly #activity: ActivityLogRepository;

  constructor(private readonly db: Kysely<Database>, cipher: SecretCipher) {
    this.#repo = new SettingsRepository(db, cipher);
    this.#activity = new ActivityLogRepository(db);
  }

  async list() {
    const rows = await this.db.selectFrom('system_settings')
      .select(['key', 'value', 'is_secret', 'updated_at'])
      .where('key', '!=', RETIRED_DEPLOYMENT_SETTING)
      .orderBy('key').execute();
    return rows.map(row => ({
      key: row.key,
      value: row.is_secret ? undefined : row.value,
      isSecret: row.is_secret,
      updatedAt: new Date(row.updated_at as any).toISOString()
    }));
  }

  async set(key: string, value: Record<string, unknown>) {
    this.assertAvailable(key);
    await this.#repo.setValue(key, value);
    await this.#activity.log({ kind: 'system_setting_changed', payload: { key } });
    return this.list();
  }

  async remove(key: string) {
    this.assertAvailable(key);
    await this.db.deleteFrom('system_settings').where('key', '=', key).execute();
    await this.#activity.log({ kind: 'system_setting_removed', payload: { key } });
    return this.list();
  }

  private assertAvailable(key: string) {
    if (key.trim() === RETIRED_DEPLOYMENT_SETTING) throw new ServiceError(404, '设置不存在');
  }
}
