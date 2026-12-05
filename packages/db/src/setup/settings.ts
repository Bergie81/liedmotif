// Settings repository: typed reads/writes over the `app_settings` key/value store.
//
// Each settings object lives under one key as a single typed JSON value, with no
// dedicated table (see `schema/settings.ts`): `instance` (name / public URL,
// recorded at first run), `usageLimits` (the Admin's cost-control object),
// `memberPool` (the shared Member ceiling), `unitCosts`
// (the Admin's price per Track / Cover), `backupSchedule` / `backupRequest`
// (instance backups), `assistant` (the Assistant access every Member starts
// from), `updateCheck` (the last check for a new release), `updatePreference`,
// `updateDismissedVersion`, `updateHelperSeenAt`, `updateRequest` /
// `updateAttempt` / `updateAutomaticVersion` (updates through the Update
// helper), `lastPlaybackAt` (when anybody last played a Track), and
// `instanceAlerts`. Defaults are merged on read. Writes patch the
// stored jsonb rather than restating it, except the ones that replace a whole
// value: `backupRequest`, `updateRequest`, and `instanceAlerts`, where a
// recovery removes keys a patch could not.

import { eq, sql } from 'drizzle-orm';
import {
  DEFAULT_ASSISTANT_ACCESS,
  DEFAULT_BACKUP_SCHEDULE,
  DEFAULT_MEMBERS_POOL,
  DEFAULT_UNIT_COSTS,
  DEFAULT_UPDATE_CHECK,
  DEFAULT_UPDATE_PREFERENCE,
  UPDATE_PREFERENCES,
  updateAttemptSchema,
  updateRequestSchema,
  type AssistantAccess,
  type BackupRequest,
  type BackupSchedule,
  type MembersPool,
  type ReleaseLookup,
  type UnitCosts,
  type UpdateAttempt,
  type UpdateCheck,
  type UpdatePreference,
  type UpdateRequest,
} from '@liedmotif/shared';
import type { Database } from '../client';
import { withTransaction, type DbOrTx } from '../transactions';
import { APP_SETTINGS_KEYS, appSettings, defaultUsageLimits } from '../schema';
import type { InstanceAlertsState, InstanceSettings, UsageLimits } from '../schema/types';

/** Read one settings value by key, or `null` when it has never been written. */
export async function readSetting<T>(db: DbOrTx, key: string): Promise<T | null> {
  const rows = await db.select().from(appSettings).where(eq(appSettings.key, key)).limit(1);
  return (rows[0]?.value as T | undefined) ?? null;
}

/** Upsert one settings value by key (insert, or overwrite the existing value). */
export async function writeSetting(db: DbOrTx, key: string, value: unknown): Promise<void> {
  await db
    .insert(appSettings)
    .values({ key, value })
    .onConflictDoUpdate({ target: appSettings.key, set: { value, updatedAt: new Date() } });
}

/**
 * One settings object's effective value: the stored object over the shipped
 * defaults. Spreading over defaults makes a later shape extension safe — a row
 * written before a new field existed still reads complete.
 */
async function getSetting<T extends object>(db: DbOrTx, key: string, defaults: T): Promise<T> {
  const stored = await readSetting<Partial<T>>(db, key);
  return { ...defaults, ...stored };
}

/**
 * Apply a partial patch to one settings object and return the full effective
 * result. A single atomic upsert: the conflict branch merges ONLY the patch keys
 * over the stored jsonb (`value || patch`), so two concurrent patches to
 * different fields both survive — including when they race on creating the very
 * first row. The caller (route) has already validated the patch.
 */
async function updateSetting<T extends object>(
  db: DbOrTx,
  key: string,
  defaults: T,
  patch: Partial<T>,
): Promise<T> {
  const [row] = await db
    .insert(appSettings)
    .values({ key, value: { ...defaults, ...patch } })
    .onConflictDoUpdate({
      target: appSettings.key,
      set: {
        value: sql`${appSettings.value} || ${JSON.stringify(patch)}::jsonb`,
        updatedAt: new Date(),
      },
    })
    .returning({ value: appSettings.value });
  return { ...defaults, ...(row!.value as Partial<T>) };
}

const DEFAULT_INSTANCE_SETTINGS: InstanceSettings = { name: '', publicUrl: '' };

/** The current instance configuration, or `null` before the wizard writes it. */
export async function getInstanceSettings(db: Database): Promise<InstanceSettings | null> {
  return readSetting<InstanceSettings>(db, APP_SETTINGS_KEYS.instance);
}

/**
 * Merge a partial instance configuration over whatever is stored and persist it.
 * Returns the resulting full object. Missing required fields default to empty so a
 * first write is well-formed.
 */
export async function upsertInstanceSettings(
  db: Database,
  patch: Partial<InstanceSettings>,
): Promise<InstanceSettings> {
  return updateSetting(db, APP_SETTINGS_KEYS.instance, DEFAULT_INSTANCE_SETTINGS, patch);
}

/** Mark setup complete with an ISO timestamp (convenience marker for diagnostics). */
export async function markSetupComplete(db: Database, at: Date = new Date()): Promise<void> {
  await upsertInstanceSettings(db, { setupCompletedAt: at.toISOString() });
}

/** What Instance alerts last announced; empty until something has been. */
export async function readInstanceAlertsState(db: DbOrTx): Promise<InstanceAlertsState> {
  return getSetting<InstanceAlertsState>(db, APP_SETTINGS_KEYS.instanceAlerts, {});
}

export async function writeInstanceAlertsState(
  db: Database,
  state: InstanceAlertsState,
): Promise<void> {
  await writeSetting(db, APP_SETTINGS_KEYS.instanceAlerts, state);
}

/** The effective usage limits — stored values over the documented defaults. */
export async function getUsageLimits(db: Database): Promise<UsageLimits> {
  return getSetting(db, APP_SETTINGS_KEYS.usageLimits, defaultUsageLimits());
}

/**
 * The effective Members Pool — the shared ceiling over ALL Members,
 * stored values over the shipped defaults. Window rollover follows the Admin's
 * `usageLimits.resetTimezone`; the Pool deliberately has none of its own.
 */
export async function getMembersPool(db: DbOrTx): Promise<MembersPool> {
  return getSetting(db, APP_SETTINGS_KEYS.memberPool, DEFAULT_MEMBERS_POOL);
}

/** Merge a partial Pool change over the current Pool and persist it. */
export async function updateMembersPool(
  db: Database,
  patch: Partial<MembersPool>,
): Promise<MembersPool> {
  return updateSetting(db, APP_SETTINGS_KEYS.memberPool, DEFAULT_MEMBERS_POOL, patch);
}

/**
 * What every Member gets of the Assistant unless the Admin gave them values of
 * their own: stored values over the shipped default.
 */
export async function getAssistantAccess(db: DbOrTx): Promise<AssistantAccess> {
  return getSetting(db, APP_SETTINGS_KEYS.assistant, DEFAULT_ASSISTANT_ACCESS);
}

/** Merge a partial change over the instance's Assistant default and persist it. */
export async function updateAssistantAccess(
  db: Database,
  patch: Partial<AssistantAccess>,
): Promise<AssistantAccess> {
  return updateSetting(db, APP_SETTINGS_KEYS.assistant, DEFAULT_ASSISTANT_ACCESS, patch);
}

/** The Admin's Unit costs — stored prices over the shipped defaults. */
export async function getUnitCosts(db: DbOrTx): Promise<UnitCosts> {
  return getSetting(db, APP_SETTINGS_KEYS.unitCosts, DEFAULT_UNIT_COSTS);
}

/** Merge a partial price change over the current Unit costs and persist it. */
export async function updateUnitCosts(db: Database, patch: Partial<UnitCosts>): Promise<UnitCosts> {
  return updateSetting(db, APP_SETTINGS_KEYS.unitCosts, DEFAULT_UNIT_COSTS, patch);
}

/** Merge a partial limit change over the current limits and persist it. */
export async function updateUsageLimits(
  db: Database,
  patch: Partial<UsageLimits>,
): Promise<UsageLimits> {
  return updateSetting(db, APP_SETTINGS_KEYS.usageLimits, defaultUsageLimits(), patch);
}

/** The effective backup schedule — stored values over the shipped defaults. */
export async function getBackupSchedule(db: DbOrTx): Promise<BackupSchedule> {
  return getSetting(db, APP_SETTINGS_KEYS.backupSchedule, DEFAULT_BACKUP_SCHEDULE);
}

/** Merge a partial schedule change over the current schedule and persist it. */
export async function updateBackupSchedule(
  db: Database,
  patch: Partial<BackupSchedule>,
): Promise<BackupSchedule> {
  return updateSetting(db, APP_SETTINGS_KEYS.backupSchedule, DEFAULT_BACKUP_SCHEDULE, patch);
}

/** The latest Back up now request, or `null` when none was ever made. */
export async function getBackupRequest(db: DbOrTx): Promise<BackupRequest | null> {
  return readSetting<BackupRequest>(db, APP_SETTINGS_KEYS.backupRequest);
}

/** Record a Back up now press; the sidecar picks it up on its next minute check. */
export async function requestBackup(db: Database, at: Date = new Date()): Promise<BackupRequest> {
  const request: BackupRequest = { requestedAt: at.toISOString() };
  await writeSetting(db, APP_SETTINGS_KEYS.backupRequest, request);
  return request;
}

/** The last check for a new release; all null before the first one. */
export async function getUpdateCheck(db: DbOrTx): Promise<UpdateCheck> {
  return getSetting(db, APP_SETTINGS_KEYS.updateCheck, DEFAULT_UPDATE_CHECK);
}

/**
 * Store one lookup's outcome: a good answer replaces the newest version and
 * its time and clears the failure; a failure only records its time, so the
 * last good answer stands.
 */
export async function recordUpdateCheck(
  db: DbOrTx,
  lookup: ReleaseLookup,
  at: Date = new Date(),
): Promise<UpdateCheck> {
  const patch: Partial<UpdateCheck> = lookup.ok
    ? { newestVersion: lookup.version, checkedAt: at.toISOString(), failedAt: null }
    : { failedAt: at.toISOString() };
  return updateSetting(db, APP_SETTINGS_KEYS.updateCheck, DEFAULT_UPDATE_CHECK, patch);
}

/** The Admin's update preference; `notify` until the Admin picks another. */
export async function getUpdatePreference(db: DbOrTx): Promise<UpdatePreference> {
  const stored = await readSetting<unknown>(db, APP_SETTINGS_KEYS.updatePreference);
  return UPDATE_PREFERENCES.find((value) => value === stored) ?? DEFAULT_UPDATE_PREFERENCE;
}

export async function setUpdatePreference(
  db: Database,
  preference: UpdatePreference,
): Promise<void> {
  await writeSetting(db, APP_SETTINGS_KEYS.updatePreference, preference);
}

/** The release the Admin closed the Update notice for; `null` before the first close. */
export async function getDismissedUpdateVersion(db: DbOrTx): Promise<string | null> {
  const stored = await readSetting<unknown>(db, APP_SETTINGS_KEYS.updateDismissedVersion);
  return typeof stored === 'string' ? stored : null;
}

/** Close the Update notice for `version`, on every device of the Admin. */
export async function dismissUpdateNotice(db: Database, version: string): Promise<void> {
  await writeSetting(db, APP_SETTINGS_KEYS.updateDismissedVersion, version);
}

/**
 * When the Update helper last reported; `null` before its first report. Only
 * the helper writes it (`docker/update-helper.sh`).
 */
export async function getUpdateHelperSeenAt(db: DbOrTx): Promise<string | null> {
  const stored = await readSetting<unknown>(db, APP_SETTINGS_KEYS.updateHelperSeenAt);
  return typeof stored === 'string' ? stored : null;
}

/** Ask the Update helper to update to the newest release; it picks the request up within a minute. */
export async function requestUpdate(db: DbOrTx, at: Date = new Date()): Promise<UpdateRequest> {
  const request: UpdateRequest = { requestedAt: at.toISOString() };
  await writeSetting(db, APP_SETTINGS_KEYS.updateRequest, request);
  return request;
}

/**
 * An automatic update: the same request Update now writes, and the release it
 * is for, together, so the worker never requests that release twice.
 */
export async function requestAutomaticUpdate(
  db: Database,
  version: string,
  at: Date = new Date(),
): Promise<UpdateRequest> {
  return withTransaction(db, async (tx) => {
    const request = await requestUpdate(tx, at);
    await writeSetting(tx, APP_SETTINGS_KEYS.updateAutomaticVersion, version);
    return request;
  });
}

/** The release the last automatic update request was for; `null` before the first. */
export async function getAutomaticUpdateVersion(db: DbOrTx): Promise<string | null> {
  const stored = await readSetting<unknown>(db, APP_SETTINGS_KEYS.updateAutomaticVersion);
  return typeof stored === 'string' ? stored : null;
}

/** The latest update request; `null` before the first, or when what is stored is not one. */
export async function getUpdateRequest(db: DbOrTx): Promise<UpdateRequest | null> {
  const parsed = updateRequestSchema.safeParse(
    await readSetting<unknown>(db, APP_SETTINGS_KEYS.updateRequest),
  );
  return parsed.success ? parsed.data : null;
}

/**
 * The Update helper's last attempt; `null` before its first, or when what is
 * stored is not an attempt the helper writes.
 */
export async function getUpdateAttempt(db: DbOrTx): Promise<UpdateAttempt | null> {
  const parsed = updateAttemptSchema.safeParse(
    await readSetting<unknown>(db, APP_SETTINGS_KEYS.updateAttempt),
  );
  return parsed.success ? parsed.data : null;
}

/** Stamps closer together than this keep the earlier time: well inside the automatic-update quiet window. */
const PLAYBACK_STAMP_INTERVAL_MS = 60_000;

/**
 * Record that somebody is playing a Track right now. One conditional upsert:
 * the row only moves once its last stamp is a minute old, so a busy player
 * writes about once a minute, not once per report.
 */
export async function stampPlayback(db: DbOrTx, at: Date = new Date()): Promise<void> {
  const value = at.toISOString();
  const staleBefore = new Date(at.getTime() - PLAYBACK_STAMP_INTERVAL_MS);
  await db
    .insert(appSettings)
    .values({ key: APP_SETTINGS_KEYS.lastPlaybackAt, value, updatedAt: at })
    .onConflictDoUpdate({
      target: appSettings.key,
      set: { value, updatedAt: at },
      setWhere: sql`${appSettings.updatedAt} <= ${staleBefore}`,
    });
}

/** When anybody last played a Track; `null` before the first play. */
export async function getLastPlaybackAt(db: DbOrTx): Promise<Date | null> {
  const stored = await readSetting<unknown>(db, APP_SETTINGS_KEYS.lastPlaybackAt);
  if (typeof stored !== 'string') return null;
  const at = new Date(stored);
  return Number.isNaN(at.getTime()) ? null : at;
}
