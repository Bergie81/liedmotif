// Instance settings.
//
// `app_settings` is a typed key/value store. Global usage limits live
// here under the `usageLimits` key as one typed object — there is deliberately
// **no `usageLimits` table**. A Member's personal budget is the `limits` key in
// `user_settings`.

import { jsonb, pgTable, text, uniqueIndex } from 'drizzle-orm/pg-core';
import { createdAt, ownerUserId, pk, updatedAt } from './_columns';
import type { UsageLimits } from './types';

/** Known `app_settings` keys. The value JSON shape depends on the key. */
export const APP_SETTINGS_KEYS = {
  /** The Admin's own usage limits (`UsageLimits`) — outside the Members Pool. */
  usageLimits: 'usageLimits',
  /** The shared ceiling over ALL Members (`MembersPool`). */
  memberPool: 'memberPool',
  /** The Admin's price per Track and per Cover (`UnitCosts`). */
  unitCosts: 'unitCosts',
  /** Instance configuration recorded at first run (`InstanceSettings`). */
  instance: 'instance',
  /**
   * The periodically measured stored-byte total (`StorageUsage`) the storage
   * quota is compared against — refreshed by the hourly sweep, never per request.
   */
  storageUsage: 'storageUsage',
  /**
   * The worker's liveness report (`WorkerHeartbeat`), upserted every heartbeat
   * interval (~10 s). Any future "settings changed" watcher must ignore this
   * key — its `updated_at` churns by design.
   */
  workerHeartbeat: 'workerHeartbeat',
  /** What Instance alerts last announced (`InstanceAlertsState`), per condition. */
  instanceAlerts: 'instanceAlerts',
  /**
   * `true` once NO pre-ledger legacy generated cover exists anymore. The set
   * only ever shrinks (every new generated cover is ledger-claimed), so once
   * empty the anti-join spend count is skipped forever.
   */
  legacyGeneratedCoversExhausted: 'legacyGeneratedCoversExhausted',
  /**
   * When the backup sidecar runs (`BackupSchedule`). The sidecar reads it
   * through `docker/backup-due.sql`, so the key and field names are part of
   * that query too.
   */
  backupSchedule: 'backupSchedule',
  /** The latest Back up now press (`BackupRequest`), read by the sidecar like `backupSchedule`. */
  backupRequest: 'backupRequest',
  /** What every Member gets of the Assistant unless given their own (`AssistantAccess`). */
  assistant: 'assistant',
  /**
   * The last check for a new Liedmotif release (`UpdateCheck`), written by
   * Check now and the daily check. Each further piece of update state gets a
   * key of its own.
   */
  updateCheck: 'updateCheck',
  /** The Admin's update preference (`UpdatePreference`), stored as the bare string. */
  updatePreference: 'updatePreference',
  /** The release the Admin closed the Update notice for (`X.Y.Z`), stored as the bare string. */
  updateDismissedVersion: 'updateDismissedVersion',
  /**
   * When the Update helper on the host last reported, as a bare UTC
   * `YYYY-MM-DDTHH:MM:SSZ` string. Written once a minute by
   * `docker/update-helper.sh` through the Compose Postgres container, so the
   * key name and its format are part of that script too.
   */
  updateHelperSeenAt: 'updateHelperSeenAt',
  /**
   * The latest update request (`UpdateRequest`). The Update helper reads it
   * through the Compose Postgres container like `updateHelperSeenAt`: an
   * update is due when it is newer than `updateAttempt`.
   */
  updateRequest: 'updateRequest',
  /** The Update helper's last attempt (`UpdateAttempt`), written only by the helper. */
  updateAttempt: 'updateAttempt',
  /**
   * The release the worker last requested an automatic update for (`X.Y.Z`),
   * stored as the bare string, so it never requests that release, or an older
   * one, again.
   */
  updateAutomaticVersion: 'updateAutomaticVersion',
  /**
   * When anybody last played a Track on this Instance, as a bare ISO string:
   * no user, no Track. Stamped by every listening report, including the ones
   * refused because the listener does not own the Track (Lounge and Shared
   * plays), so an automatic update can wait for every listener.
   */
  lastPlaybackAt: 'lastPlaybackAt',
} as const;

export type AppSettingKey = (typeof APP_SETTINGS_KEYS)[keyof typeof APP_SETTINGS_KEYS];

/** 10 GiB, the default `storageQuotaBytes`. */
const TEN_GIB_BYTES = 10 * 1024 * 1024 * 1024;

/**
 * The documented usage-limit defaults. `resetTimezone`
 * defaults to `INSTANCE_TIMEZONE` (falling back to `UTC`) at seed time; this
 * constant carries the static `UTC` baseline.
 */
export const DEFAULT_USAGE_LIMITS: UsageLimits = {
  // Both ceiling switches default on for a stored object without the key; a new
  // install's row is seeded with them off (`seedAppSettings`).
  trackCeilingEnabled: true,
  // Counted in provider calls, shown to the owner in Tracks (Suno yields 2 per
  // call): 50 Tracks a day and 250 a month.
  dailyGenerationTasks: 25,
  monthlyGenerationTasks: 125,
  resetTimezone: 'UTC',
  maxConcurrentJobs: 1,
  maxQueuedTracks: 6,
  maxSessionMinutesWithoutConfirmation: 60,
  maxRetriesPerJob: 2,
  storageQuotaBytes: TEN_GIB_BYTES,
  manualGenerationOnly: false,
  idleAutoStopAfterMinutes: 15,
  minHeadroomTracksToStartSession: 5,
  // Generated Session Cover art (cosmetic, image-provider spend — separate from
  // the music-model task caps above; counted in successful covers). Off, covers
  // still get generated: the music provider draws them from the music alone.
  tailoredCoverArtEnabled: true,
  coverCeilingEnabled: true,
  generatedCoversPerDay: 25,
  generatedCoversPerMonth: 100,
};

/**
 * Whether a zone is safe to seed: `Intl` formats in it, and it is not a bare
 * offset (`+05:00`), which Postgres reads as a POSIX zone with the opposite sign.
 * The limit windows fall back to UTC on a zone `Intl` refuses, while the
 * Postgres-side readers (backups, stats) would error on it.
 */
function isUsableTimezone(zone: string): boolean {
  if (/^[+-]/.test(zone)) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

/**
 * Build the default usage limits, resolving `resetTimezone` from the explicit
 * argument, then `INSTANCE_TIMEZONE`, then `UTC`. Each candidate is trimmed, and
 * a blank or unusable one is treated as absent — `??` alone would let
 * `INSTANCE_TIMEZONE=''` seed an invalid empty timezone into the shipped defaults.
 */
export function defaultUsageLimits(resetTimezone?: string): UsageLimits {
  const timezone =
    [resetTimezone?.trim(), process.env.INSTANCE_TIMEZONE?.trim()].find(
      (zone): zone is string => !!zone && isUsableTimezone(zone),
    ) ?? 'UTC';
  return { ...DEFAULT_USAGE_LIMITS, resetTimezone: timezone };
}

/** Typed key/value instance settings (the `usageLimits` object lives here). */
export const appSettings = pgTable('app_settings', {
  key: text('key').primaryKey(),
  value: jsonb('value').notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/** Known `user_settings` keys. The value JSON shape depends on the key. */
export const USER_SETTINGS_KEYS = {
  /** Owner-scoped playback settings (`PlaybackSettings` — blend on/off + crossfade). */
  playback: 'playback',
  /** Owner-scoped Buffer enablement and ready-ahead target (`GenerationSettings`). */
  generation: 'generation',
  /** Owner-scoped first-login onboarding completion (`OnboardingState`). */
  onboarding: 'onboarding',
  /** A Member's personal budget (`MemberLimits`) — written by the Admin. */
  limits: 'limits',
  /**
   * A Member's own Assistant access (`MemberAssistantAccess`) — written by the
   * Admin. Holds only the fields that differ from the instance default.
   */
  assistant: 'assistant',
  /** The owner's generated-cover preferences (`CoverArtSettings`), e.g. their Custom style. */
  coverArt: 'coverArt',
  /** The tone the owner gave the Assistant (`AssistantTone`) — written by the owner. */
  assistantTone: 'assistantTone',
  /**
   * The owner's latest learned-taste answer. Derived: dropping the
   * row only costs one recomputation.
   */
  learnedTaste: 'learnedTaste',
  /**
   * The owner's latest Your stats answer. Derived like `learnedTaste`:
   * dropping the row only costs one recomputation.
   */
  listeningStats: 'listeningStats',
} as const;

export type UserSettingKey = (typeof USER_SETTINGS_KEYS)[keyof typeof USER_SETTINGS_KEYS];

/**
 * OWNER-SCOPED typed key/value settings —
 * `app_settings`' per-user counterpart, one set per Admin or Member. Values
 * are validated at the route boundary (`@liedmotif/shared` Zod schemas); the repo
 * stores only parsed objects.
 */
export const userSettings = pgTable(
  'user_settings',
  {
    id: pk(),
    ownerUserId: ownerUserId(),
    key: text('key').notNull(),
    value: jsonb('value').notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [uniqueIndex('user_settings_owner_key_unique').on(table.ownerUserId, table.key)],
);
