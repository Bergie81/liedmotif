// In-app updates: what the Instance last learned about the newest Liedmotif
// release, stored in `app_settings` under `updateCheck`. Whether an update is
// available is never stored: it is computed at read time against the running
// version (`isUpdateAvailable`), so it turns false by itself once the Instance
// runs the newest release.

/**
 * The last check for a new release.
 * - `newestVersion` / `checkedAt`: the last good answer (`X.Y.Z`, no leading
 *   `v`) and when it came in.
 * - `failedAt`: when a check last failed. A failure never clears the last good
 *   answer; the check counts as failed while `failedAt` is the newer of the two.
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

/** `GET /api/settings/updates`, and the answer of Check now. */
export interface UpdatesOverview {
  /** The version this Instance runs, as Diagnostics shows it. */
  runningVersion: string;
  check: UpdateCheck;
  /** The instance timezone (`usageLimits.resetTimezone`) the page shows times in. */
  timezone: string;
  updateAvailable: boolean;
  /** The newest attempt failed; `check` still holds the last good answer. */
  checkFailed: boolean;
  /** The newest release's page on GitHub; null before the first good answer. */
  releaseNotesUrl: string | null;
}
