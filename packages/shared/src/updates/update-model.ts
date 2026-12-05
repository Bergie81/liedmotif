// The update model: pure answers about the stored update check, so every reader
// answers "is an update available?" the same way.

import type {
  FinishedUpdateAttempt,
  UpdateAttempt,
  UpdateCheck,
  UpdateHelperState,
  UpdateRequest,
  UpdatesPageOffer,
} from '../contracts/updates';

/** A finished release: plain `X.Y.Z`, optionally tag-style with a leading `v`. */
const RELEASE_VERSION = /^v?(\d+)\.(\d+)\.(\d+)$/;

type Release = [number, number, number];

function parseRelease(version: string | null): Release | null {
  const match = version === null ? null : RELEASE_VERSION.exec(version);
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null;
}

/** Whether finished release `a` is newer than finished release `b`. */
function isNewerRelease(a: Release, b: Release): boolean {
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return a[i]! > b[i]!;
  }
  return false;
}

/** `newest` parsed, when it is a finished release newer than `running`; else null. */
function availableUpdate(newest: string | null, running: string): Release | null {
  const next = parseRelease(newest);
  const current = parseRelease(running);
  return next !== null && current !== null && isNewerRelease(next, current) ? next : null;
}

/**
 * Whether `newest` is a finished release newer than `running`. A prerelease or
 * anything else that is not `X.Y.Z`, on either side, is never an update, so an
 * Instance on a hand-picked or local build is never told to move.
 */
export function isUpdateAvailable(newest: string | null, running: string): boolean {
  return availableUpdate(newest, running) !== null;
}

/**
 * The Update notice on the start screen: shown while an update is available
 * and the Admin has not closed it for that version. Closing it for one version
 * never hides a newer one.
 */
export function isUpdateNoticeShown(
  newest: string | null,
  running: string,
  dismissed: string | null,
): boolean {
  const next = availableUpdate(newest, running);
  if (next === null) return false;
  const closed = parseRelease(dismissed);
  return closed === null || isNewerRelease(next, closed);
}

/**
 * The dot on the Settings entry, and the hub's "Update available" label: shown
 * while an update is available, whether or not the notice was closed.
 */
export function isUpdateDotShown(newest: string | null, running: string): boolean {
  return isUpdateAvailable(newest, running);
}

/**
 * The newest check attempt failed (the last good answer, if any, still stands).
 * A good answer clears `failedAt`, so a failure in the same millisecond as the
 * last good answer still counts as the newer of the two.
 */
export function lastCheckFailed(check: UpdateCheck): boolean {
  if (!check.failedAt) return false;
  return !check.checkedAt || Date.parse(check.failedAt) >= Date.parse(check.checkedAt);
}

/**
 * How long the Update helper may stay quiet and still count as present. Its
 * timer runs it once a minute, so a few missed reports mean it stopped.
 */
const HELPER_SILENT_AFTER_MS = 5 * 60_000;

/**
 * The Update helper's state from its last report; `missing` before the first.
 * A report far ahead of this clock (the clock was set back) proves nothing
 * about the helper now, so it counts as silent rather than present.
 */
export function updateHelperState(seenAt: string | null, now: Date): UpdateHelperState {
  const seen = seenAt === null ? Number.NaN : Date.parse(seenAt);
  if (Number.isNaN(seen)) return 'missing';
  return Math.abs(now.getTime() - seen) <= HELPER_SILENT_AFTER_MS ? 'present' : 'silent';
}

function isFinished(attempt: UpdateAttempt | null): attempt is FinishedUpdateAttempt {
  return attempt !== null && attempt.finishedAt !== null && attempt.result !== null;
}

/**
 * The helper's own rule: a request is due when it is newer than the last
 * attempt's end, or its start while it has none. So a request made during an
 * attempt counts as handled by it.
 */
function isRequestDue(request: UpdateRequest | null, attempt: UpdateAttempt | null): boolean {
  if (request === null) return false;
  if (attempt === null) return true;
  return Date.parse(request.requestedAt) > Date.parse(attempt.finishedAt ?? attempt.startedAt);
}

/**
 * What Settings → Updates offers. An attempt without an end runs whatever the
 * helper's reports say: it reports only between runs, so it falls silent
 * during a long update. A waiting request counts only while a helper reports
 * that will take it.
 */
export function updatesPageOffer(input: {
  updateAvailable: boolean;
  helper: UpdateHelperState;
  request: UpdateRequest | null;
  attempt: UpdateAttempt | null;
}): UpdatesPageOffer {
  const { updateAvailable, helper, request, attempt } = input;
  const running =
    (attempt !== null && !isFinished(attempt)) ||
    (helper === 'present' && isRequestDue(request, attempt));
  const updateNow = updateAvailable && helper === 'present' && !running;
  return {
    updateNow,
    commands: updateAvailable && !updateNow && !running,
    running,
    lastAttempt: !running && isFinished(attempt) ? attempt : null,
  };
}
