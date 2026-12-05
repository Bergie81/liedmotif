// In-app updates: the Admin's update preference, what the Instance last
// learned about the newest Liedmotif release (`updateCheck` in `app_settings`),
// the release the Admin closed the Update notice for
// (`updateDismissedVersion`), and when the Update helper on the host last
// reported (`updateHelperSeenAt`). Whether an update is available is never stored:
// it is computed at read time against the running version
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
 * The Admin's update preference, stored under `updatePreference`:
 * - `off`: the Instance never contacts GitHub by itself; Check now still works.
 * - `notify`: a daily check, and the Admin is told about a newer release.
 * - `automatic`: as `notify`, and the Instance installs it at night.
 */
export const UPDATE_PREFERENCES = ['off', 'notify', 'automatic'] as const;
export type UpdatePreference = (typeof UPDATE_PREFERENCES)[number];
export const DEFAULT_UPDATE_PREFERENCE: UpdatePreference = 'notify';

/**
 * `PUT /api/settings/updates`. Install automatically needs the update helper
 * on the host, so the page offers, and the route accepts, Off and Notify me.
 */
export const updatePreferenceInputSchema = z.strictObject({
  preference: z.enum(['off', 'notify']),
});

/** `POST /api/settings/updates/dismiss`: close the Update notice for this release. */
export const updateDismissInputSchema = z.strictObject({
  version: z.string().regex(/^\d+\.\d+\.\d+$/),
});

/** `GET /api/settings/updates`, and the answer of Check now, of `PUT` and of dismiss. */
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
}
