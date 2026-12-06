// @vitest-environment jsdom

// With the screen off, a phone stops the music the moment no media element
// plays. So every hard cut between Tracks hands over: the incoming Track loads
// on the deck that is not playing, and the outgoing deck goes silent at once
// but plays on until the incoming deck plays. The listener hears today's
// immediate cut; the phone never sees a moment without playing media.
import { cleanup } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  installFakeAudioGraph,
  mountScriptedPlayer,
  removeFakeAudioGraph,
  scriptedPlaylist,
  scriptedSessionSnapshot,
  scriptedTrack,
  stubLockScreen,
  TRACK_SECONDS,
  type FakeAudioGraph,
  type ScriptedDeck,
  type ScriptedPlayer,
} from '@/tests/helpers/scripted-decks';
import type { SessionQueueSnapshot } from './use-session-queue';

const settings = vi.hoisted(() => ({ blendEnabled: false }));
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
    updatePlaybackSettings: vi.fn(async () => ({ ok: true, data: {} })),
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

/** A Playlist playing its first Track on deck a. */
async function playingPlaylist(
  ids = ['t1', 't2', 't3'],
  init = { mediaSessionEnabled: false },
): Promise<ScriptedPlayer> {
  const player = await mountScriptedPlayer(scriptedPlaylist(ids), init);
  await player.step(() => player.api().play());
  await player.step(() => player.decks.a.start());
  expect(player.api().status).toBe('playing');
  return player;
}

/** The cut's hand-over: `trackId` waits to play on the other deck while the
 * outgoing deck plays on, silent; once it plays, the outgoing deck is unloaded. */
async function expectHandOver(
  player: ScriptedPlayer,
  outgoing: ScriptedDeck,
  trackId: string,
): Promise<ScriptedDeck> {
  const incoming = player.starting(trackId);
  expect(incoming).not.toBe(outgoing);
  expect(outgoing.playing).toBe(true);
  expect(graph.gain(outgoing.el)).toBe(0);
  expect(player.api().currentTrack?.trackId).toBe(trackId);

  await player.step(() => incoming.start());
  expect(outgoing.playing).toBe(false);
  expect(outgoing.trackId).toBeNull();
  expect(graph.gain(incoming.el)).toBeGreaterThan(0);
  return incoming;
}

beforeEach(() => {
  settings.blendEnabled = false;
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

describe('a Skip', () => {
  it('keeps the outgoing deck playing, silent, until the incoming deck plays', async () => {
    const player = await playingPlaylist();
    const { a, b } = player.decks;

    await player.step(() => player.api().skip());
    expect(await expectHandOver(player, a, 't2')).toBe(b);
  });

  it('silences the outgoing deck with a ramp of a few milliseconds, and it stays silent', async () => {
    const player = await playingPlaylist();
    const { a, b } = player.decks;
    const before = graph.changes(a.el).length;

    await player.step(() => player.api().skip());
    const silencing = graph.changes(a.el).slice(before);
    expect(silencing.length).toBeGreaterThan(0);
    for (const change of silencing) {
      expect(change.kind).toBe('ramp');
      expect(change.timeConstant).toBeLessThanOrEqual(0.015);
    }

    // A late position report of the silent deck changes nothing it plays.
    await player.step(() => a.tick(12));
    expect(graph.gain(a.el)).toBe(0);
    await player.step(() => b.start());
    expect(graph.gain(a.el)).toBe(0);
  });

  it('a second Skip before the first plays keeps the first deck playing until one plays', async () => {
    const player = await playingPlaylist();
    const { a, b } = player.decks;

    await player.step(() => player.api().skip());
    await player.step(() => player.api().skip());
    expect(a.playing).toBe(true);
    expect(graph.gain(a.el)).toBe(0);
    expect(player.starting('t3')).toBe(b);

    await player.step(() => b.start());
    expect(a.trackId).toBeNull();
    expect(player.api().currentTrack?.trackId).toBe('t3');
  });
});

describe('Back', () => {
  it('restarts a Track under way on the other deck, from its start', async () => {
    const player = await playingPlaylist();
    const { a } = player.decks;
    await player.step(() => a.tick(20));

    await player.step(() => player.api().back());
    const incoming = await expectHandOver(player, a, 't1');
    expect(incoming.el.currentTime).toBe(0);
  });

  it('twice before the restart plays keeps the outgoing deck playing', async () => {
    const player = await playingPlaylist();
    const { a, b } = player.decks;
    await player.step(() => a.tick(20));

    await player.step(() => player.api().back());
    // At the restart's start, Back finds no earlier Track and restarts again.
    await player.step(() => player.api().back());
    expect(a.playing).toBe(true);
    expect(player.api().status).toBe('playing');
    expect(player.starting('t1')).toBe(b);

    await player.step(() => b.start());
    expect(a.trackId).toBeNull();
    expect(player.api().currentTrack?.trackId).toBe('t1');
  });

  it('near the start goes to the earlier Track', async () => {
    const player = await playingPlaylist();
    await player.step(() => player.api().skip());
    const b = await expectHandOver(player, player.decks.a, 't2');

    await player.step(() => player.api().back());
    await expectHandOver(player, b, 't1');
  });
});

describe('a seek on the incoming Track before it plays', () => {
  it('prepares nothing on the deck still keeping the music playing', async () => {
    const player = await playingPlaylist();
    const { a, b } = player.decks;
    await player.step(() => player.api().skip());
    await player.step(() => b.ready());
    // As in a browser, an element whose play() waits is no longer paused.
    Object.defineProperty(b.el, 'paused', { get: () => false, configurable: true });

    await player.step(() => player.api().seekTo(TRACK_SECONDS - 3));
    await player.step(() => b.tick(TRACK_SECONDS - 3));
    expect(a.playing).toBe(true);
    expect(a.trackId).toBe('t1');
  });
});

describe('a pick from the Queue', () => {
  it('hands over to the picked Track', async () => {
    const player = await playingPlaylist();

    await player.step(() => player.api().playQueueItem('t3'));
    await expectHandOver(player, player.decks.a, 't3');
  });
});

describe('the lock-screen and headset controls', () => {
  it('Next and Previous hand over with the screen off', async () => {
    const lockScreen = stubLockScreen();
    const player = await playingPlaylist(['t1', 't2', 't3'], { mediaSessionEnabled: true });

    await player.step(() => lockScreen.press('nexttrack'));
    const b = await expectHandOver(player, player.decks.a, 't2');

    await player.step(() => lockScreen.press('previoustrack'));
    await expectHandOver(player, b, 't1');
  });

  it('shows the incoming Track, and its position once it plays', async () => {
    const lockScreen = stubLockScreen();
    const player = await playingPlaylist(['t1', 't2', 't3'], { mediaSessionEnabled: true });
    await player.step(() => player.decks.a.tick(12));

    await player.step(() => lockScreen.press('nexttrack'));
    expect(lockScreen.title).toBe('t2');
    const published = lockScreen.positions.length;

    await player.step(() => player.decks.b.start());
    expect(lockScreen.positions.slice(published)).toEqual([
      expect.objectContaining({ position: 0 }),
    ]);
  });
});

describe('Loop Track', () => {
  it('restarts the Track on the other deck at its end', async () => {
    const player = await playingPlaylist();
    const { a } = player.decks;
    await player.step(() => player.api().setPlaybackMode('loop-track'));

    // The Track again pre-rolls silently on the other deck before the end.
    await player.step(() => a.tick(22));
    const incoming = player.decks.b;
    expect(incoming.trackId).toBe('t1');
    await player.step(() => incoming.ready());
    await player.step(() => a.tick(29));
    await player.step(() => incoming.start());
    expect(graph.gain(incoming.el)).toBe(0);

    await player.step(() => a.end());
    await player.step(() => incoming.seeked());
    expect(incoming.el.currentTime).toBe(0);
    expect(graph.gain(incoming.el)).toBeGreaterThan(0);
    expect(a.trackId).toBeNull();
    expect(player.api().currentTrack?.trackId).toBe('t1');
  });
});

describe('a prepared fade that missed its deadline', () => {
  it('falls back to the hand-over at the end', async () => {
    settings.blendEnabled = true;
    const player = await playingPlaylist();
    const { a, b } = player.decks;

    // Too close to the fade start: the next Track cannot be ready in time.
    await player.step(async () => {
      a.tick(23.5);
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(b.trackId).toBeNull();

    await player.step(() => a.end(), { gap: true });
    const incoming = player.starting('t2');
    await player.step(() => incoming.start());
    expect(player.api().currentTrack?.trackId).toBe('t2');
    expect(graph.gain(incoming.el)).toBeGreaterThan(0);
  });
});

describe('Pause', () => {
  it('stops both decks, even during a hand-over', async () => {
    const player = await playingPlaylist();
    const { a, b } = player.decks;

    await player.step(() => player.api().skip());
    await player.step(() => player.api().pause());
    expect(a.playing).toBe(false);
    expect(b.playing).toBe(false);
    expect(a.trackId).toBeNull();
  });
});

describe('without an audio graph', () => {
  it('silences the outgoing deck by its volume, never by muting it', async () => {
    removeFakeAudioGraph();
    const player = await playingPlaylist();
    const { a, b } = player.decks;

    await player.step(() => player.api().skip());
    expect(a.playing).toBe(true);
    expect(a.el.volume).toBe(0);
    expect(a.el.muted).toBe(false);
    expect(b.el.volume).toBe(1);

    await player.step(() => b.start());
    expect(a.trackId).toBeNull();
    expect(a.el.volume).toBe(1);
  });
});

describe('without an audio graph, where volume cannot change (iOS)', () => {
  it('stops the outgoing deck at once rather than let it be heard', async () => {
    removeFakeAudioGraph();
    const player = await playingPlaylist();
    const { a, b } = player.decks;
    Object.defineProperty(a.el, 'volume', { get: () => 1, set: () => {}, configurable: true });

    await player.step(() => player.api().skip(), { gap: true });
    expect(a.playing).toBe(false);
    expect(player.starting('t2')).toBe(b);
  });
});

describe('a Session', () => {
  const reports = () =>
    reportPlayback.mock.calls.map(([body]) => {
      const { type, trackId, positionSeconds } = body as {
        type: string;
        trackId: string | null;
        positionSeconds: number | null;
      };
      return { type, trackId, positionSeconds };
    });

  it('closes the skipped Track at the cut and starts the next once it plays', async () => {
    const player = await mountScriptedPlayer({ kind: 'session', sessionId: 's1' });
    const { a } = player.decks;
    await player.step(() => feed!(scriptedSessionSnapshot(['t1', 't2', 't3'].map(scriptedTrack))));
    await player.step(() => player.api().play());
    await player.step(() => a.start());
    await player.step(() => a.tick(12));
    reportPlayback.mockClear();

    await player.step(() => player.api().skip());
    expect(reports()).toEqual([{ type: 'skipped', trackId: 't1', positionSeconds: 12 }]);

    await expectHandOver(player, a, 't2');
    expect(reports().filter((report) => report.type === 'started')).toEqual([
      { type: 'started', trackId: 't2', positionSeconds: 0 },
    ]);
  });
});
