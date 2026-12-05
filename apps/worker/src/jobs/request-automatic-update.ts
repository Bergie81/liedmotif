// `request-automatic-update` recurring job: with Install automatically on, the
// worker decides and the Update helper obeys. When an automatic update is due
// (`isAutomaticUpdateDue`: night in the Instance timezone, nobody listening,
// nothing generating, a release not requested automatically before) it writes
// the same update request Update now writes. The helper then makes a Backup
// and installs the newest release, and Settings → Updates shows the result.

import {
  getAutomaticUpdateVersion,
  getUpdateAttempt,
  getUpdateCheck,
  getUpdateHelperSeenAt,
  getUpdatePreference,
  getUpdateRequest,
  getUsageLimits,
  readInstanceActivity,
  requestAutomaticUpdate,
  type Database,
} from '@liedmotif/db';
import {
  isAutomaticUpdateDue,
  isUpdateAvailable,
  updateHelperState,
  updatesPageOffer,
} from '@liedmotif/shared';
import type { Task } from 'graphile-worker';
import { APP_VERSION } from '../app-version';

/** Bind to Graphile (recurring via `RECURRING_CRONTAB`). */
export function createRequestAutomaticUpdateTask(deps: {
  db: Database;
  runningVersion?: string;
  now?: () => Date;
}): Task {
  const runningVersion = deps.runningVersion ?? APP_VERSION;
  const clock = deps.now ?? (() => new Date());
  return async (_payload, helpers) => {
    const { db } = deps;
    const preference = await getUpdatePreference(db);
    if (preference !== 'automatic') return;

    const now = clock();
    const [check, helperSeenAt, request, attempt, lastAutomaticVersion, limits, activity] =
      await Promise.all([
        getUpdateCheck(db),
        getUpdateHelperSeenAt(db),
        getUpdateRequest(db),
        getUpdateAttempt(db),
        getAutomaticUpdateVersion(db),
        getUsageLimits(db),
        readInstanceActivity(db, now),
      ]);
    const offer = updatesPageOffer({
      updateAvailable: isUpdateAvailable(check.newestVersion, runningVersion),
      helper: updateHelperState(helperSeenAt, now),
      request,
      attempt,
      runningVersion,
    });
    // The helper installs the release it finds newest when it runs, which can
    // be newer than the one requested, so the release an attempt aimed for
    // counts as tried too.
    const triedVersion =
      attempt?.toVersion &&
      (lastAutomaticVersion === null || isUpdateAvailable(attempt.toVersion, lastAutomaticVersion))
        ? attempt.toVersion
        : lastAutomaticVersion;
    const due = isAutomaticUpdateDue({
      preference,
      newestVersion: check.newestVersion,
      updateNowOffered: offer.updateNow,
      lastAutomaticVersion: triedVersion,
      timezone: limits.resetTimezone,
      now,
      ...activity,
    });
    if (!due || check.newestVersion === null) return;

    await requestAutomaticUpdate(db, check.newestVersion, now);
    helpers.logger.info(`requested an automatic update to ${check.newestVersion}`);
  };
}
