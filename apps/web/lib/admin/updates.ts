// In-app updates for the web process (server-only): Settings → Updates reads
// the stored update check and saves the preference, whether the Update helper reports
// and its last attempt, Check now asks GitHub and stores the answer, Update now
// leaves a request for the helper, the shell and start screen read the dot and
// the Update notice, and the Admin closes the notice for a version.

import { cache } from 'react';
import {
  dismissUpdateNotice,
  getDismissedUpdateVersion,
  getUpdateAttempt,
  getUpdateCheck,
  getUpdateHelperSeenAt,
  getUpdatePreference,
  getUpdateRequest,
  getUsageLimits,
  recordUpdateCheck,
  requestUpdate,
  setUpdatePreference,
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
  updatesPageOffer,
  type UpdateCheck,
  type UpdatePreference,
  type UpdatesOverview,
} from '@liedmotif/shared';
import { APP_VERSION } from './app-version';

async function overviewOf(db: Database, check: UpdateCheck): Promise<UpdatesOverview> {
  const [{ resetTimezone }, preference, dismissedVersion, helperSeenAt, request, attempt] =
    await Promise.all([
      getUsageLimits(db),
      getUpdatePreference(db),
      getDismissedUpdateVersion(db),
      getUpdateHelperSeenAt(db),
      getUpdateRequest(db),
      getUpdateAttempt(db),
    ]);
  const updateAvailable = isUpdateAvailable(check.newestVersion, APP_VERSION);
  const helper = updateHelperState(helperSeenAt, new Date());
  return {
    runningVersion: APP_VERSION,
    check,
    preference,
    timezone: resetTimezone,
    updateAvailable,
    noticeShown: isUpdateNoticeShown(check.newestVersion, APP_VERSION, dismissedVersion),
    checkFailed: lastCheckFailed(check),
    releaseNotesUrl: check.newestVersion ? releaseNotesUrl(check.newestVersion) : null,
    helper,
    helperSeenAt,
    offer: updatesPageOffer({
      updateAvailable,
      helper,
      request,
      attempt,
      runningVersion: APP_VERSION,
    }),
  };
}

/** Everything the Updates page shows. */
export async function readUpdatesOverview(db: Database): Promise<UpdatesOverview> {
  return overviewOf(db, await getUpdateCheck(db));
}

/**
 * Save the update preference. Install automatically is refused (`saved:
 * false`) while the Update helper does not report: no helper would carry out
 * the request the worker writes.
 */
export async function saveUpdatePreference(
  db: Database,
  preference: UpdatePreference,
): Promise<{ saved: boolean; overview: UpdatesOverview }> {
  if (
    preference === 'automatic' &&
    updateHelperState(await getUpdateHelperSeenAt(db), new Date()) !== 'present'
  ) {
    return { saved: false, overview: await readUpdatesOverview(db) };
  }
  await setUpdatePreference(db, preference);
  return { saved: true, overview: await readUpdatesOverview(db) };
}

/** Check now: one lookup, stored either way; `checkFailed` says whether GitHub answered. */
export async function checkForUpdateNow(db: Database): Promise<UpdatesOverview> {
  return overviewOf(db, await recordUpdateCheck(db, await lookupNewestRelease()));
}

/**
 * Update now: leave an update request for the Update helper, only while the
 * page offers the button (`requested: false` otherwise, with the overview as
 * it stands). A request made during an attempt would count as handled by it,
 * and one left for a silent helper would wait unseen and start an outage
 * whenever it reports again, so both are refused.
 */
export async function requestUpdateNow(
  db: Database,
): Promise<{ requested: boolean; overview: UpdatesOverview }> {
  const current = await readUpdatesOverview(db);
  if (!current.offer.updateNow) return { requested: false, overview: current };
  await requestUpdate(db);
  return { requested: true, overview: await readUpdatesOverview(db) };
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
