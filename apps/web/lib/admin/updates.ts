// In-app updates for the web process (server-only): Settings → Updates reads
// the stored update check and preference and whether the Update helper
// reports, Check now asks GitHub and stores the answer, the shell and start
// screen read the dot and the Update notice, and the Admin closes the notice
// for a version.

import { cache } from 'react';
import {
  dismissUpdateNotice,
  getDismissedUpdateVersion,
  getUpdateCheck,
  getUpdateHelperSeenAt,
  getUpdatePreference,
  getUsageLimits,
  recordUpdateCheck,
  type Database,
} from '@liedmotif/db';
import {
  isUpdateAvailable,
  isUpdateDotShown,
  isUpdateNoticeShown,
  lastCheckFailed,
  lookupNewestRelease,
  releaseNotesUrl,
  updateHelperState,
  type UpdateCheck,
  type UpdatesOverview,
} from '@liedmotif/shared';
import { APP_VERSION } from './app-version';

async function overviewOf(db: Database, check: UpdateCheck): Promise<UpdatesOverview> {
  const [{ resetTimezone }, preference, dismissedVersion, helperSeenAt] = await Promise.all([
    getUsageLimits(db),
    getUpdatePreference(db),
    getDismissedUpdateVersion(db),
    getUpdateHelperSeenAt(db),
  ]);
  return {
    runningVersion: APP_VERSION,
    check,
    preference,
    timezone: resetTimezone,
    updateAvailable: isUpdateAvailable(check.newestVersion, APP_VERSION),
    noticeShown: isUpdateNoticeShown(check.newestVersion, APP_VERSION, dismissedVersion),
    checkFailed: lastCheckFailed(check),
    releaseNotesUrl: check.newestVersion ? releaseNotesUrl(check.newestVersion) : null,
    helper: updateHelperState(helperSeenAt, new Date()),
    helperSeenAt,
  };
}

/** Everything the Updates page shows. */
export async function readUpdatesOverview(db: Database): Promise<UpdatesOverview> {
  return overviewOf(db, await getUpdateCheck(db));
}

/** Check now: one lookup, stored either way; `checkFailed` says whether GitHub answered. */
export async function checkForUpdateNow(db: Database): Promise<UpdatesOverview> {
  return overviewOf(db, await recordUpdateCheck(db, await lookupNewestRelease()));
}

/**
 * What the app shows the Admin outside Settings → Updates: the dot on the
 * Settings entry, and the version the Update notice names (null while it is
 * hidden). The caller shows them to the Admin only. Once per request: the app
 * layout and the start screen both ask.
 */
export const readUpdateSignals = cache(async function readUpdateSignals(
  db: Database,
): Promise<{ dotShown: boolean; noticeVersion: string | null }> {
  const [{ newestVersion }, dismissedVersion] = await Promise.all([
    getUpdateCheck(db),
    getDismissedUpdateVersion(db),
  ]);
  return {
    dotShown: isUpdateDotShown(newestVersion, APP_VERSION),
    noticeVersion: isUpdateNoticeShown(newestVersion, APP_VERSION, dismissedVersion)
      ? newestVersion
      : null,
  };
});

/**
 * Close the Update notice for `version`; the dot and the hub label stay. A
 * stale tab closing an older release's notice never lowers the stored version,
 * so a newer notice closed elsewhere stays closed.
 */
export async function dismissUpdateNoticeFor(
  db: Database,
  version: string,
): Promise<UpdatesOverview> {
  const dismissed = await getDismissedUpdateVersion(db);
  if (dismissed === null || isUpdateAvailable(version, dismissed)) {
    await dismissUpdateNotice(db, version);
  }
  return readUpdatesOverview(db);
}
