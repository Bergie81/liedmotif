// The Track's persisted analysis columns, selected as one nested `analysis`
// object shaped like `TrackAnalysisFields`. One definition so every read that
// feeds `toBlendAnalysis` (the Session Queue, Playlist members, the Lounge)
// selects the same fields.

import { tracks } from '../schema';

export function trackAnalysisColumns() {
  return {
    analysisStatus: tracks.analysisStatus,
    analysisVersion: tracks.analysisVersion,
    bpmEstimate: tracks.bpmEstimate,
    bpmSource: tracks.bpmSource,
    bpmConfidence: tracks.bpmConfidence,
    headBeatAnchorSeconds: tracks.headBeatAnchorSeconds,
    headBeatPeriodSeconds: tracks.headBeatPeriodSeconds,
    tailBeatAnchorSeconds: tracks.tailBeatAnchorSeconds,
    tailBeatPeriodSeconds: tracks.tailBeatPeriodSeconds,
    lufsIntegrated: tracks.lufsIntegrated,
    truePeakDb: tracks.truePeakDb,
  } as const;
}
