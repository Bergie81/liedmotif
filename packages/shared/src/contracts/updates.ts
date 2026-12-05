// In-app updates: the Admin's update preference, what the Instance last
// learned about the newest Liedmotif release (`updateCheck` in `app_settings`),
// the release the Admin closed the Update notice for
// (`updateDismissedVersion`), when the Update helper on the host last reported
// (`updateHelperSeenAt`), the update request (`updateRequest`) and the helper's
// last attempt (`updateAttempt`). Whether an update is available is never
// stored: it is computed at read time against the running version
// (`isUpdateAvailable`), so it turns false by itself once the Instance runs the
// newest release.

import { z } from 'zod';

/**
 * The last check for a new release.
 * - `newestVersion` / `checkedAt`: the last good answer (`X.Y.Z`, no leading
 *   `v`) and when it came in.
 * - `failedAt`: when a check last failed, cleared by the next good answer. A
 *   failure never clears the last good answer.
 */
export interface UpdateCheck {
  newestVersion: string | null;
  checkedAt: string | null;
  failedAt: string | null;
}

export const DEFAULT_UPDATE_CHECK: UpdateCheck = {
  newestVersion: null,
  checkedAt: null,
  failedAt: null,
};

/**
 * The Update helper on the host, read from its last report
 * (`updateHelperSeenAt`, which it writes once a minute):
 * - `present`: it reported within the last few minutes.
 * - `silent`: it reported before, but not lately: its timer stopped, or the
 *   host is busy.
 * - `missing`: it never reported; no installer set it up on this host.
 */
export type UpdateHelperState = 'present' | 'silent' | 'missing';

/**
 * An update request, stored under `updateRequest`: the time Update now was
 * pressed, and nothing else. The Update helper takes only "please update" from
 * it: never a version, a flag or a command.
 */
export interface UpdateRequest {
  /** ISO-8601 timestamp. */
  requestedAt: string;
}

/**
 * How the Update helper's last attempt ended. Fixed words, never tool output:
 * - `updated`: the newest release is installed and answers.
 * - `up-to-date`: the newest release is not newer than the installed one, or
 *   the install is not a plain `X.Y.Z` release; nothing changed.
 * - `backup-failed`: the Backup before the update failed; the installer never
 *   ran and the app kept running.
 * - `update-failed`: the newest release could not be looked up or installed.
 */
export const UPDATE_RESULTS = ['updated', 'up-to-date', 'backup-failed', 'update-failed'] as const;
export type UpdateResult = (typeof UPDATE_RESULTS)[number];

/**
 * The Update helper's last attempt, stored under `updateAttempt` and written
 * only by the helper (`docker/update-helper.sh`). `finishedAt` and `result`
 * are null while it runs; `toVersion` is the newest release it found, null
 * when the lookup failed. Times are UTC `YYYY-MM-DDTHH:MM:SS.mmmZ`.
 */
export interface UpdateAttempt {
  startedAt: string;
  finishedAt: string | null;
  result: UpdateResult | null;
  fromVersion: string | null;
  toVersion: string | null;
}

/** An attempt that ended, with its result. */
export type FinishedUpdateAttempt = UpdateAttempt & { finishedAt: string; result: UpdateResult };

const settingTime = z.string().refine((value) => !Number.isNaN(Date.parse(value)));
const settingVersion = z.string().max(64).nullable();

/**
 * `updateAttempt` as stored. The helper writes it with SQL, so the app reads it
 * through this schema: an end and a result come together or not at all.
 */
export const updateAttemptSchema = z
  .object({
    startedAt: settingTime,
    finishedAt: settingTime.nullable(),
    result: z.enum(UPDATE_RESULTS).nullable(),
    fromVersion: settingVersion,
    toVersion: settingVersion,
  })
  .refine((attempt) => (attempt.finishedAt === null) === (attempt.result === null));

/** `updateRequest` as stored. */
export const updateRequestSchema = z.object({ requestedAt: settingTime });

/**
 * What Settings → Updates offers (`updatesPageOffer`):
 * - `updateNow`: the Update now button: an update is available, the helper
 *   reports, and no update is running.
 * - `commands`: the update commands, when an update is available but the
 *   button is not offered and none is running.
 * - `running`: the helper's attempt has not ended, or a request waits for a
 *   helper that reports. Update now is refused meanwhile.
 * - `lastAttempt`: the last attempt that ended; null while one runs, and for a
 *   failed one once the running version is past the version it started from, or
 *   at or past the version it aimed for.
 */
export interface UpdatesPageOffer {
  updateNow: boolean;
  commands: boolean;
  running: boolean;
  lastAttempt: FinishedUpdateAttempt | null;
}

/**
 * The Admin's update preference, stored under `updatePreference`:
 * - `off`: the Instance never contacts GitHub by itself; Check now still works.
 * - `notify`: a daily check, and the Admin is told about a newer release.
 * - `automatic`: as `notify`, and the Instance installs it at night.
 */
export const UPDATE_PREFERENCES = ['off', 'notify', 'automatic'] as const;
export type UpdatePreference = (typeof UPDATE_PREFERENCES)[number];
export const DEFAULT_UPDATE_PREFERENCE: UpdatePreference = 'notify';

/**
 * `PUT /api/settings/updates`. Install automatically needs the Update helper
 * on the host, so the route refuses it while the helper does not report.
 */
export const updatePreferenceInputSchema = z.strictObject({
  preference: z.enum(UPDATE_PREFERENCES),
});

/** `POST /api/settings/updates/dismiss`: close the Update notice for this release. */
export const updateDismissInputSchema = z.strictObject({
  version: z.string().regex(/^\d+\.\d+\.\d+$/),
});

/** `GET /api/settings/updates`, and the answer of Check now, Update now, `PUT` and dismiss. */
export interface UpdatesOverview {
  /** The version this Instance runs, as Diagnostics shows it. */
  runningVersion: string;
  check: UpdateCheck;
  preference: UpdatePreference;
  /** The instance timezone (`usageLimits.resetTimezone`) the page shows times in. */
  timezone: string;
  updateAvailable: boolean;
  /** The Update notice shows: an update is available and its version is not dismissed. */
  noticeShown: boolean;
  /** The newest attempt failed; `check` still holds the last good answer. */
  checkFailed: boolean;
  /** The newest release's page on GitHub; null before the first good answer. */
  releaseNotesUrl: string | null;
  helper: UpdateHelperState;
  /** When the Update helper last reported; null before its first report. */
  helperSeenAt: string | null;
  offer: UpdatesPageOffer;
}
