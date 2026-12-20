// @vitest-environment jsdom

// With the fade off, a Track that plays to its end hands over without a moment
// of silence the phone could see: shortly before the end, the next Track starts
// on the other deck at gain 0. The outgoing Track plays to its very end; then
// the incoming deck rewinds to its start, still silent, and becomes audible
// once the rewind completed. The listener hears a hard cut and every second of
// both Tracks; the pre-rolled second is never heard and never reported.
import { cleanup } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  installFakeAudioGraph,
  mountScriptedPlayer,
  removeFakeAudioGraph,
  scriptedPlaylist,
  scriptedSessionSnapshot,
  scriptedTrack,
  TRACK_SECONDS,
  type FakeAudioGraph,
  type ScriptedDeck,
  type ScriptedPlayer,
} from '@/tests/helpers/scripted-decks';
import { emitBlendEdge } from './playable-track';
import type { SessionQueueSnapshot } from './use-session-queue';

const settings = vi.hoisted(() => ({
  blendEnabled: false,
  save: async (): Promise<unknown> => ({ ok: true, data: {} }),
}));
const reportPlayback = vi.fn();

vi.mock('@/lib/http/api-client', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    reportPlayback: (body: unknown) => reportPlayback(body),
    sendFeedback: vi.fn(async () => ({ ok: true, data: {} })),
    reportListening: vi.fn(async () => ({ ok: true, data: {} })),
    applyLoopLease: vi.fn(async () => ({ ok: true, data: { held: false } })),
    getPlaybackSettings: vi.fn(async () => ({
      ok: true,
      data: { blendEnabled: settings.blendEnabled, crossfadeSeconds: 6 },
    })),
    updatePlaybackSettings: vi.fn(() => settings.save()),
  };
});

let feed: ((snapshot: SessionQueueSnapshot) => void) | null = null;
vi.mock('./use-session-queue', () => ({
  useSessionQueue: (
    sessionId: string | null,
    _removed: unknown,
    onSnapshot: (snapshot: SessionQueueSnapshot) => void,
  ) => {
    if (sessionId) feed = onSnapshot;
    return () => undefined;
  },
}));

let graph: FakeAudioGraph;

const reports = () =>
  reportPlayback.mock.calls.map(([body]) => {
    const { type, trackId, positionSeconds } = body as {
      type: string;
      trackId: string | null;
      positionSeconds: number | null;
    };
    return { type, trackId, positionSeconds };
  });

/** A Playlist playing its first Track on deck a. */
async function playingPlaylist(ids = ['t1', 't2', 't3', 't4']): Promise<ScriptedPlayer> {
  const player = await mountScriptedPlayer(scriptedPlaylist(ids));
  await player.step(() => player.api().play());
  await player.step(() => player.decks.a.start());
  expect(player.api().status).toBe('playing');
  return player;
}

const otherDeck = (player: ScriptedPlayer, deck: ScriptedDeck) =>
  deck === player.decks.a ? player.decks.b : player.decks.a;

/** Play `outgoing` into its last second: the next Track loads on the other
 * deck ahead of the end and starts there silently. Returns that deck. */
async function preRoll(
  player: ScriptedPlayer,
  outgoing: ScriptedDeck,
  nextId: string,
): Promise<ScriptedDeck> {
  const incoming = otherDeck(player, outgoing);
  await player.step(() => outgoing.tick(TRACK_SECONDS - 8));
  expect(incoming.trackId).toBe(nextId);
  await player.step(() => incoming.ready());
  expect(incoming.playing).toBe(false);

  await player.step(() => outgoing.tick(TRACK_SECONDS - 1));
  expect(incoming.starting).toBe(true);
  await player.step(() => incoming.start());
  expect(incoming.playing).toBe(true);
  expect(outgoing.playing).toBe(true);
  expect(graph.gain(incoming.el)).toBe(0);
  return incoming;
}

/** The outgoing Track ends: the incoming deck rewinds while silent and is
 * heard once the rewind completed. */
async function endInto(
  player: ScriptedPlayer,
  outgoing: ScriptedDeck,
  incoming: ScriptedDeck,
  nextId: string,
): Promise<void> {
  await player.step(() => outgoing.end());
  expect(incoming.playing).toBe(true);
  expect(incoming.seeking).toBe(true);
  expect(incoming.el.currentTime).toBe(0);
  expect(graph.gain(incoming.el)).toBe(0);

  await player.step(() => incoming.seeked());
  expect(graph.gain(incoming.el)).toBeGreaterThan(0);
  expect(player.api().currentTrack?.trackId).toBe(nextId);
  expect(outgoing.trackId).toBeNull();
}

/** One natural end with the fade off, from the last seconds to the cut. */
async function boundary(
  player: ScriptedPlayer,
  outgoing: ScriptedDeck,
  nextId: string,
): Promise<ScriptedDeck> {
  const incoming = await preRoll(player, outgoing, nextId);
  await endInto(player, outgoing, incoming, nextId);
  return incoming;
}

beforeEach(() => {
  settings.blendEnabled = false;
  settings.save = async () => ({ ok: true, data: {} });
  graph = installFakeAudioGraph();
  // No early download reaches the server: decks load the Track's server audio.
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(null, { status: 404 })),
  );
});

afterEach(() => {
  cleanup();
  removeFakeAudioGraph();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  reportPlayback.mockClear();
  feed = null;
});

describe('a natural end with the fade off', () => {
  it('plays the next Track silently before the end, and from its start after it', async () => {
    const player = await playingPlaylist();
    const { a, b } = player.decks;

    const incoming = await preRoll(player, a, 't2');
    expect(incoming).toBe(b);
    // The outgoing Track is still the one the listener hears.
    expect(player.api().currentTrack?.trackId).toBe('t1');
    expect(graph.gain(a.el)).toBeGreaterThan(0);

    await endInto(player, a, b, 't2');
  });

  it('hands over at every boundary in a row', async () => {
    const player = await playingPlaylist();
    const { a, b } = player.decks;

    expect(await boundary(player, a, 't2')).toBe(b);
    expect(await boundary(player, b, 't3')).toBe(a);
    expect(await boundary(player, a, 't4')).toBe(b);
  });

  it('keeps the silent deck at gain 0 until the rewind completed, then ramps it in', async () => {
    const player = await playingPlaylist();
    const { a, b } = player.decks;
    await preRoll(player, a, 't2');
    await player.step(() => b.tick(0.9));
    expect(graph.gain(b.el)).toBe(0);
    await player.step(() => a.end());
    expect(graph.gain(b.el)).toBe(0);
    const before = graph.changes(b.el).length;

    await player.step(() => b.seeked());
    const audible = graph.changes(b.el).slice(before);
    expect(audible.length).toBeGreaterThan(0);
    for (const change of audible) {
      expect(change.kind).toBe('ramp');
      expect(change.timeConstant).toBeLessThanOrEqual(0.015);
    }
  });

  it('still overlaps when the last position report arrives a second late', async () => {
    const player = await playingPlaylist();
    const { a, b } = player.decks;
    await player.step(() => a.tick(TRACK_SECONDS - 8));
    await player.step(() => b.ready());

    // The report just before the pre-roll point, then nothing for a second.
    await player.step(() => a.tick(TRACK_SECONDS - 2.05));
    expect(b.starting).toBe(false);
    await player.step(() => a.tick(TRACK_SECONDS - 1.05));
    expect(b.starting).toBe(true);
    await player.step(() => b.start());
    expect(a.playing).toBe(true);

    await endInto(player, a, b, 't2');
  });

  it('still pre-rolls when the next Track loads only in the last seconds', async () => {
    const player = await playingPlaylist();
    const { a, b } = player.decks;

    // The first position report comes after the pre-roll point (a seek near
    // the end), and the next Track takes a moment to load. The outgoing end
    // may be the next event: the pre-roll starts as soon as the deck is ready.
    await player.step(async () => {
      a.tick(TRACK_SECONDS - 1.5);
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    await player.step(() => b.ready());
    expect(b.starting).toBe(true);
    await player.step(() => b.start());

    await endInto(player, a, b, 't2');
  });

  it('cuts without a pre-roll to a next Track that cannot seek back to its start', async () => {
    const player = await playingPlaylist();
    const { a, b } = player.decks;
    // A stream of unknown length: the browser cannot seek it back to 0.
    Object.defineProperty(b.el, 'duration', { get: () => Infinity, configurable: true });
    await player.step(() => a.tick(TRACK_SECONDS - 8));
    await player.step(() => b.ready());
    await player.step(() => a.tick(TRACK_SECONDS - 1));
    expect(b.starting).toBe(false);

    await player.step(() => a.end(), { gap: true });
    expect(b.starting).toBe(true);
    expect(b.el.currentTime).toBe(0);
    await player.step(() => b.start());
    expect(player.api().currentTrack?.trackId).toBe('t2');
    expect(graph.gain(b.el)).toBeGreaterThan(0);
  });

  it('never fades into a Track prepared while a fade that did not save was on', async () => {
    const player = await playingPlaylist();
    const { a, b } = player.decks;
    let answer: (result: unknown) => void = () => {};
    settings.save = () => new Promise((resolve) => (answer = resolve));
    await player.step(() => player.api().toggleBlend());
    await player.step(() => a.tick(TRACK_SECONDS - 12));
    expect(b.trackId).toBe('t2');
    await player.step(() => b.ready());

    // The save fails: the fade is off again.
    await player.step(() =>
      answer({ ok: false, error: { code: 'internal', message: 'down', retryable: true } }),
    );
    await player.step(() => a.tick(TRACK_SECONDS - 1));
    if (!b.starting) await player.step(() => b.ready());
    await player.step(() => b.start());
    expect(graph.gain(b.el)).toBe(0);
    expect(player.api().currentTrack?.trackId).toBe('t1');

    await endInto(player, a, b, 't2');
  });

  it('pre-rolls from the early download of the next Track', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(new Blob(['audio'], { type: 'audio/mpeg' }))),
    );
    const player = await playingPlaylist();
    const { a, b } = player.decks;

    await player.step(() => a.tick(TRACK_SECONDS - 8));
    expect(b.el.getAttribute('src')).toMatch(/^blob:/);
  });

  it('follows Shuffle to the Track it picked', async () => {
    const player = await playingPlaylist();
    const { a } = player.decks;
    await player.step(() => player.api().setPlaybackMode('shuffle'));
    const next = player.api().peekNeighbors().next;
    expect(next).not.toBeNull();

    await boundary(player, a, next!.trackId);
  });

  it('reports nothing for the pre-roll and starts the next Track once', async () => {
    const player = await mountScriptedPlayer({ kind: 'session', sessionId: 's1' });
    const { a, b } = player.decks;
    await player.step(() => feed!(scriptedSessionSnapshot(['t1', 't2', 't3'].map(scriptedTrack))));
    await player.step(() => player.api().play());
    await player.step(() => a.start());
    await preRoll(player, a, 't2');
    const silent = reports().filter((report) => report.trackId === 't2');
    expect(silent).toEqual([]);
    reportPlayback.mockClear();

    await player.step(() => a.end());
    expect(reports()).toEqual([{ type: 'ended', trackId: 't1', positionSeconds: TRACK_SECONDS }]);
    await player.step(() => b.seeked());
    expect(reports().filter((report) => report.type === 'started')).toEqual([
      { type: 'started', trackId: 't2', positionSeconds: 0 },
    ]);
  });

  it('falls back to the hand-over when the next Track was not ready in time', async () => {
    const player = await playingPlaylist();
    const { a } = player.decks;
    await player.step(() => a.tick(TRACK_SECONDS - 8));
    await player.step(() => a.tick(TRACK_SECONDS - 1));

    // The outgoing Track has ended: nothing is left to keep playing.
    await player.step(() => a.end(), { gap: true });
    const incoming = player.starting('t2');
    await player.step(() => incoming.start());
    expect(player.api().currentTrack?.trackId).toBe('t2');
    expect(graph.gain(incoming.el)).toBeGreaterThan(0);
  });

  it('a Pause during the pre-roll stops both decks', async () => {
    const player = await playingPlaylist();
    const { a, b } = player.decks;
    await preRoll(player, a, 't2');

    await player.step(() => player.api().pause());
    expect(a.playing).toBe(false);
    expect(b.playing).toBe(false);
    expect(player.api().currentTrack?.trackId).toBe('t1');
  });
});

describe('a natural end with the fade on', () => {
  it('fades the next Track in audibly and never rewinds it', async () => {
    settings.blendEnabled = true;
    const player = await playingPlaylist();
    const { a, b } = player.decks;
    await player.step(() => a.tick(TRACK_SECONDS - 12));
    expect(b.trackId).toBe('t2');
    await player.step(() => b.ready());

    // The fade starts one crossfade length before the end.
    await player.step(() => a.tick(TRACK_SECONDS - 6));
    await player.step(() => b.start());
    expect(graph.gain(b.el)).toBeGreaterThan(0);
    expect(player.api().currentTrack?.trackId).toBe('t2');

    await player.step(() => b.tick(6));
    await player.step(() => a.end());
    expect(b.seeking).toBe(false);
    expect(b.el.currentTime).toBe(6);
  });

  it('shows no tier for a blend edge another player committed', async () => {
    settings.blendEnabled = true;
    const player = await playingPlaylist();

    await player.step(() =>
      emitBlendEdge({
        tier: 'beat-aligned',
        reasons: [],
        committed: true,
        trackId: 'other-player-track',
        phaseErrorMs: null,
        actualStartContextTime: null,
        fadeStartContextTime: null,
        presentationFadeStartContextTime: null,
        incomingRate: 1,
        fadeSeconds: 6,
      }),
    );

    expect(player.api().activeEdgeTier).toBeNull();
  });

  it('turned off, its next cut clears the blend tier it showed', async () => {
    settings.blendEnabled = true;
    const player = await playingPlaylist();
    const { a, b } = player.decks;
    await player.step(() => a.tick(TRACK_SECONDS - 12));
    await player.step(() => b.ready());
    await player.step(() => a.tick(TRACK_SECONDS - 6));
    await player.step(() => b.start());
    await player.step(() => a.end());
    expect(player.api().activeEdgeTier).not.toBeNull();

    await player.step(() => player.api().toggleBlend());
    await player.step(() => b.tick(TRACK_SECONDS - 8));
    await player.step(() => a.ready());
    await player.step(() => b.tick(TRACK_SECONDS - 1));
    await player.step(() => a.start());
    await player.step(() => b.end());
    await player.step(() => a.seeked());
    expect(player.api().currentTrack?.trackId).toBe('t3');
    expect(player.api().activeEdgeTier).toBeNull();
  });
});
