// The update model: pure answers about the stored update check, so every reader
// answers "is an update available?" the same way.

import type {
  FinishedUpdateAttempt,
  UpdateAttempt,
  UpdateCheck,
  UpdateHelperState,
  UpdatePreference,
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
 * A failed attempt still describes the Instance only while it runs below the
 * version that attempt aimed for. Once an update by hand reached it, saying the
 * old version still runs would be untrue.
 */
function isOvertaken(attempt: FinishedUpdateAttempt, runningVersion: string): boolean {
  if (attempt.result !== 'update-failed' && attempt.result !== 'backup-failed') return false;
  const target = parseRelease(attempt.toVersion);
  const running = parseRelease(runningVersion);
  return target !== null && running !== null && !isNewerRelease(target, running);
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
  runningVersion: string;
}): UpdatesPageOffer {
  const { updateAvailable, helper, request, attempt, runningVersion } = input;
  const running =
    (attempt !== null && !isFinished(attempt)) ||
    (helper === 'present' && isRequestDue(request, attempt));
  const updateNow = updateAvailable && helper === 'present' && !running;
  return {
    updateNow,
    commands: updateAvailable && !updateNow && !running,
    running,
    lastAttempt:
      !running && isFinished(attempt) && !isOvertaken(attempt, runningVersion) ? attempt : null,
  };
}

/** Automatic updates start only from 04:00 up to 06:00, Instance time. */
const NIGHT_FROM_HOUR = 4;
const NIGHT_UNTIL_HOUR = 6;

/** Nobody counts as listening once the last Track played this long ago. */
const QUIET_AFTER_MS = 15 * 60_000;

/** The wall-clock hour of `now` in `timezone`; UTC for an unknown timezone, as the limit windows read it. */
function hourIn(timezone: string, now: Date): number {
  const read = (timeZone: string) =>
    Number(
      new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', hourCycle: 'h23' }).format(now),
    );
  try {
    return read(timezone.trim() || 'UTC');
  } catch {
    return read('UTC');
  }
}

/**
 * Whether the worker should request an automatic update now: Install
 * automatically is on, Update now is offered (`updatesPageOffer`: an update is
 * available, the helper reports, none runs), it is night in the Instance
 * timezone, nobody played a Track in the last 15 minutes, no generation is in
 * flight, and no automatic request was made for this version or a newer one,
 * whatever that request's result. So a failing version is tried once, never
 * every night.
 */
export function isAutomaticUpdateDue(input: {
  preference: UpdatePreference;
  newestVersion: string | null;
  updateNowOffered: boolean;
  lastAutomaticVersion: string | null;
  timezone: string;
  now: Date;
  lastTrackPlayedAt: Date | null;
  generationInFlight: boolean;
}): boolean {
  const hour = hourIn(input.timezone, input.now);
  const next = parseRelease(input.newestVersion);
  const lastAutomatic = parseRelease(input.lastAutomaticVersion);
  const played = input.lastTrackPlayedAt?.getTime();
  return (
    input.preference === 'automatic' &&
    input.updateNowOffered &&
    hour >= NIGHT_FROM_HOUR &&
    hour < NIGHT_UNTIL_HOUR &&
    (played === undefined || input.now.getTime() - played >= QUIET_AFTER_MS) &&
    !input.generationInFlight &&
    next !== null &&
    (lastAutomatic === null || isNewerRelease(next, lastAutomatic))
  );
}
