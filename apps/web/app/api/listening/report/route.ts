// `POST /api/listening/report` → recordListening.
//
// Personal analytics only: this never marks a Session as listened-to,
// never feeds the Buffer gate, and the player ignores its outcome. Idempotent via
// `occurrenceId` + cumulative totals, so any report is safe to retry or drop.
// Every valid report also stamps the Instance's last playback, which an
// automatic update waits on.

import { NextResponse } from 'next/server';
import { recordListening, stampPlayback } from '@liedmotif/db';
import { createLogger, reportListeningRequestSchema } from '@liedmotif/shared';
import { getDb } from '@/lib/db';
import { apiError, apiOk, parseJsonBody, requireOwnerId } from '@/lib/http/api-response';

export const dynamic = 'force-dynamic';

const logger = createLogger({ name: 'listening-report' });

export async function POST(request: Request) {
  const ownerUserId = await requireOwnerId(request);
  if (ownerUserId instanceof NextResponse) return ownerUserId;

  const report = await parseJsonBody(
    request,
    reportListeningRequestSchema,
    'Invalid listening report.',
  );
  if (report instanceof NextResponse) return report;

  // Before the ownership check: a Lounge or Shared play is refused as not owned
  // but still means somebody is listening. Best-effort, so it never changes
  // the answer, but a stamp that keeps failing would let an automatic update
  // cut into playback, so it leaves a trace.
  await stampPlayback(getDb()).catch((error: unknown) => {
    logger.warn('playback stamp failed', {
      errorName: error instanceof Error ? error.name : typeof error,
    });
  });

  const result = await recordListening(getDb(), {
    ownerUserId,
    occurrenceId: report.occurrenceId,
    trackId: report.trackId,
    sessionId: report.sessionId,
    surface: report.surface,
    startedAt: new Date(report.startedAt),
    origin: report.origin,
    listenedMs: report.listenedMs,
    playedMs: report.playedMs,
    clientTimestamp: new Date(report.clientTimestamp),
    endReason: report.endReason,
  });
  if (!result.ok) {
    return result.reason === 'not_found'
      ? apiError('not_found', 'Track not found.')
      : apiError('validation_error', 'Listening report is not plausible.');
  }
  return apiOk({ accepted: true as const });
}
