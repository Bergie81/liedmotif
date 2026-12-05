// Whether anybody uses the Instance right now, across every account: what an
// automatic update waits for. Instance-wide on purpose, like the diagnostics
// reads beside it.

import { phantomSubmitCutoffAt } from '@liedmotif/shared';
import type { DbOrTx } from '../transactions';
import { inFlightProviderJobCondition } from '../generation/limits-repo';
import { providerJobs } from '../schema';
import { getLastPlaybackAt } from '../setup/settings';

export interface InstanceActivity {
  /** When anybody last played a Track, on any surface and any account's (`lastPlaybackAt`); null before the first play. */
  lastTrackPlayedAt: Date | null;
  /** Whether any provider job holds an in-flight slot (`inFlightProviderJobCondition`). */
  generationInFlight: boolean;
}

export async function readInstanceActivity(db: DbOrTx, now: Date): Promise<InstanceActivity> {
  const [lastTrackPlayedAt, inFlight] = await Promise.all([
    getLastPlaybackAt(db),
    db
      .select({ id: providerJobs.id })
      .from(providerJobs)
      .where(inFlightProviderJobCondition(phantomSubmitCutoffAt(now)))
      .limit(1),
  ]);
  return {
    lastTrackPlayedAt,
    generationInFlight: inFlight.length > 0,
  };
}
