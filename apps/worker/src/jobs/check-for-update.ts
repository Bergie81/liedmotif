// `check-for-update` recurring job: once a day, ask GitHub for the newest
// release and store the answer where Check now stores it. With the update
// preference `off` the Instance never contacts GitHub by itself. A failed
// lookup only records its time, so the last good answer stands, and it stays
// quiet: no Toast, no notice, just the state on Settings → Updates.

import { getUpdatePreference, recordUpdateCheck, type Database } from '@liedmotif/db';
import { lookupNewestRelease, type ReleaseLookup } from '@liedmotif/shared';
import type { Task } from 'graphile-worker';

/** Bind to Graphile (recurring via `RECURRING_CRONTAB`). */
export function createCheckForUpdateTask(deps: {
  db: Database;
  lookup?: () => Promise<ReleaseLookup>;
}): Task {
  const lookup = deps.lookup ?? (() => lookupNewestRelease());
  return async () => {
    if ((await getUpdatePreference(deps.db)) === 'off') return;
    await recordUpdateCheck(deps.db, await lookup());
  };
}
