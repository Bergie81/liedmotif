// In-app updates for the web process (server-only): Settings → Updates reads
// the stored update check and preference, and Check now asks GitHub and stores
// the answer.

import {
  getUpdateCheck,
  getUpdatePreference,
  getUsageLimits,
  recordUpdateCheck,
  type Database,
} from '@liedmotif/db';
import {
  isUpdateAvailable,
  lastCheckFailed,
  lookupNewestRelease,
  releaseNotesUrl,
  type UpdateCheck,
  type UpdatesOverview,
} from '@liedmotif/shared';
import { APP_VERSION } from './app-version';

async function overviewOf(db: Database, check: UpdateCheck): Promise<UpdatesOverview> {
  const [{ resetTimezone }, preference] = await Promise.all([
    getUsageLimits(db),
    getUpdatePreference(db),
  ]);
  return {
    runningVersion: APP_VERSION,
    check,
    preference,
    timezone: resetTimezone,
    updateAvailable: isUpdateAvailable(check.newestVersion, APP_VERSION),
    checkFailed: lastCheckFailed(check),
    releaseNotesUrl: check.newestVersion ? releaseNotesUrl(check.newestVersion) : null,
  };
}

/** Everything the Updates page shows. */
export async function readUpdatesOverview(db: Database): Promise<UpdatesOverview> {
  return overviewOf(db, await getUpdateCheck(db));
}

/** Check now: one lookup, stored either way. `ok` is whether GitHub answered. */
export async function checkForUpdateNow(
  db: Database,
): Promise<{ ok: boolean; overview: UpdatesOverview }> {
  const lookup = await lookupNewestRelease();
  return { ok: lookup.ok, overview: await overviewOf(db, await recordUpdateCheck(db, lookup)) };
}
