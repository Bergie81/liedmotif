// Whether anybody uses the Instance right now, across every account: what an
// automatic update waits for. Instance-wide on purpose, like the diagnostics
// reads beside it.

import { phantomSubmitCutoffAt } from '@liedmotif/shared';
import { max } from 'drizzle-orm';
import type { DbOrTx } from '../transactions';
import { inFlightProviderJobCondition } from '../generation/limits-repo';
import { listeningOccurrences, providerJobs } from '../schema';

export interface InstanceActivity {
  /** When any Track last played on any surface (`listening_occurrences`); null before the first play. */
  lastTrackPlayedAt: Date | null;
  /** Whether any provider job holds an in-flight slot (`inFlightProviderJobCondition`). */
  generationInFlight: boolean;
}

export async function readInstanceActivity(db: DbOrTx, now: Date): Promise<InstanceActivity> {
  const [played] = await db
    .select({ at: max(listeningOccurrences.lastListenedAt) })
    .from(listeningOccurrences);
  const inFlight = await db
    .select({ id: providerJobs.id })
    .from(providerJobs)
    .where(inFlightProviderJobCondition(phantomSubmitCutoffAt(now)))
    .limit(1);
  return {
    lastTrackPlayedAt: played?.at ?? null,
    generationInFlight: inFlight.length > 0,
  };
}
