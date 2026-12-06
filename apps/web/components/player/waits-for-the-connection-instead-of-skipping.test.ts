// @vitest-environment jsdom

// With the screen off, a phone may lose its connection between two Tracks. A
// Track whose audio cannot load then is not dead: the Player keeps it and its
// position, says it is waiting for the connection, and continues it once the
// connection may be back (online again, the page visible, a slow timer) — as
// long as the listener wants play. Audio really gone from a reachable server is
// still passed over.
import { createElement, Fragment } from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlayableTrack } from './playable-track';
import type { PlaybackControllerApi, PlayerControllerSource } from './playback-controller-api';
import { usePlaybackController } from './use-playback-controller';
import type { SessionQueueSnapshot } from './use-session-queue';

const reportPlayback = vi.fn();

vi.mock('@/lib/http/api-client', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    reportPlayback: (body: unknown) => reportPlayback(body),
    reportListening: vi.fn(async () => ({ ok: true, data: {} })),
    applyLoopLease: vi.fn(async () => ({ ok: true, data: { held: false } })),
    getPlaybackSettings: vi.fn(async () => ({
      ok: true,
      data: { blendEnabled: false, crossfadeSeconds: 6 },
    })),
    updatePlaybackSettings: vi.fn(async () => ({ ok: true, data: {} })),
  };
});

// The app-wide online state, under the test's control.
const network = vi.hoisted(() => ({
  online: true,
  listeners: new Set<() => void>(),
}));
vi.mock('@/lib/online-state', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    isOnline: () => network.online,
    useOnline: () => network.online,
    subscribeOnline: (listener: () => void) => {
      network.listeners.add(listener);
      return () => network.listeners.delete(listener);
    },
    reportServerAnswered: () => undefined,
    reportServerUnreachable: () => undefined,
  };
});

function setOnline(online: boolean) {
  network.online = online;
  for (const listener of [...network.listeners]) listener();
}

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

// The server's health endpoint: answers unless the server is out of reach.
let serverReachable = true;
const healthProbes = vi.fn();

interface Deck {
  el: HTMLAudioElement;
  plays: number;
  /** The pending play() starts producing audio. */
  start(): void;
  /** The load fails as a browser fails it: `error` fires, then play() rejects. */
  fail(): void;
  ended(): void;
}

function script(el: HTMLAudioElement): Deck {
  let paused = true;
  let errorValue: unknown = null;
  let pending: { resolve: () => void; reject: (error: unknown) => void } | null = null;
  const deck: Deck = {
    el,
    plays: 0,
    start() {
      paused = false;
      pending?.resolve();
      pending = null;
    },
    fail() {
      errorValue = { code: 2 };
      paused = true;
      el.dispatchEvent(new Event('error'));
      pending?.reject(new DOMException('no supported source', 'NotSupportedError'));
      pending = null;
    },
    ended() {
      paused = true;
      el.dispatchEvent(new Event('ended'));
    },
  };
  Object.defineProperty(el, 'currentTime', { value: 0, writable: true, configurable: true });
  Object.defineProperty(el, 'duration', { get: () => 30, configurable: true });
  Object.defineProperty(el, 'readyState', { value: 0, configurable: true });
  Object.defineProperty(el, 'paused', { get: () => paused, configurable: true });
  Object.defineProperty(el, 'error', { get: () => errorValue, configurable: true });
  el.play = () => {
    deck.plays += 1;
    return new Promise<void>((resolve, reject) => {
      pending = { resolve, reject };
    });
  };
  el.pause = () => {
    paused = true;
  };
  el.load = () => {
    errorValue = null;
  };
  return deck;
}

function track(id: string): PlayableTrack {
  return {
    queueState: 'queued',
    vibeSwitchSetAside: false,
    queueItemId: id,
    trackId: id,
    title: id,
    artist: null,
    originSessionTitle: null,
    durationSeconds: 30,
    coverImageId: null,
    genreTags: [],
    vocalMode: 'instrumental',
    hasLyrics: false,
    downloadable: true,
    savedAt: null,
    favoritedAt: null,
    inCuratedPlaylist: false,
    assets: { final: `/api/audio/${id}?asset=final`, stream: null },
    styleRevision: 1,
    targetBpm: null,
    targetKey: null,
    blendAnalysis: null,
  };
}

let api: PlaybackControllerApi;
function Probe({ source }: { source: PlayerControllerSource }) {
  api = usePlaybackController(source, { mediaSessionEnabled: true });
  return createElement(
    Fragment,
    null,
    createElement('audio', { 'data-testid': 'deck-a', ref: api.deckARef }),
    createElement('audio', { 'data-testid': 'deck-b', ref: api.deckBRef }),
  );
}

type Decks = { a: Deck; b: Deck };

async function mount(source: PlayerControllerSource): Promise<Decks> {
  const view = render(createElement(Probe, { source }));
  const decks = {
    a: script(view.getByTestId('deck-a') as HTMLAudioElement),
    b: script(view.getByTestId('deck-b') as HTMLAudioElement),
  };
  await act(async () => {});
  return decks;
}

const PLAYLIST = [track('t1'), track('t2'), track('t3')];

/** A Playlist playing its first Track. */
async function playingPlaylist(): Promise<Decks> {
  const decks = await mount({
    kind: 'playlist',
    playlistId: 'p1',
    tracks: PLAYLIST,
    startTrackId: 't1',
  });
  await act(async () => {
    api.play();
  });
  await act(async () => decks.a.start());
  expect(api.status).toBe('playing');
  return decks;
}

/** The deck that holds a source, or null when both are silent. */
function loaded(decks: Decks): Deck | null {
  if (decks.a.el.getAttribute('src')) return decks.a;
  if (decks.b.el.getAttribute('src')) return decks.b;
  return null;
}

const loadedTrackId = (decks: Decks) =>
  loaded(decks)
    ?.el.getAttribute('src')
    ?.match(/\/api\/audio\/([^?]+)/)?.[1] ?? null;

async function failLoaded(decks: Decks) {
  await act(async () => loaded(decks)!.fail());
  // The health probe settles.
  await act(async () => {});
}

/** t1 played to its end; t2's audio could not load with the connection gone. */
async function parkedAtBoundary(): Promise<Decks> {
  const decks = await playingPlaylist();
  await act(async () => decks.a.ended());
  expect(loadedTrackId(decks)).toBe('t2');
  setOnline(false);
  await failLoaded(decks);
  return decks;
}

function becomeVisible() {
  Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
}

const lockScreen = { metadata: null as { title?: string } | null };

beforeEach(() => {
  network.online = true;
  network.listeners.clear();
  serverReachable = true;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (String(url).startsWith('/api/health')) {
        healthProbes();
        if (!serverReachable) throw new TypeError('Failed to fetch');
        return new Response(JSON.stringify({ ok: true, data: {} }));
      }
      throw new Error(`unexpected request ${String(url)}`);
    }),
  );
  vi.stubGlobal(
    'MediaMetadata',
    class {
      constructor(init: object) {
        Object.assign(this, init);
      }
    },
  );
  lockScreen.metadata = null;
  Object.defineProperty(navigator, 'mediaSession', {
    configurable: true,
    value: {
      get metadata() {
        return lockScreen.metadata;
      },
      set metadata(value: { title?: string } | null) {
        lockScreen.metadata = value;
      },
      playbackState: 'none',
      setActionHandler: () => undefined,
      setPositionState: () => undefined,
    },
  });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  reportPlayback.mockClear();
  healthProbes.mockClear();
  feed = null;
});

describe('a Track whose audio cannot load with the connection gone (Playlist)', () => {
  it('keeps the Track and waits for the connection instead of walking the Playlist', async () => {
    const decks = await parkedAtBoundary();

    expect(api.status).toBe('waiting');
    expect(api.waitingForConnection).toBe(true);
    expect(api.currentTrack?.trackId).toBe('t2');
    // Both decks silent, and t3 never tried.
    expect(loaded(decks)).toBeNull();
    expect(decks.a.plays + decks.b.plays).toBe(2);
    expect(lockScreen.metadata?.title).toBe('t2');
  });

  it('plays the same Track once the connection comes back', async () => {
    const decks = await parkedAtBoundary();

    await act(async () => setOnline(true));
    expect(loadedTrackId(decks)).toBe('t2');
    await act(async () => loaded(decks)!.start());

    expect(api.status).toBe('playing');
    expect(api.waitingForConnection).toBe(false);
    expect(api.currentTrack?.trackId).toBe('t2');
  });

  it('continues a Track cut off mid-way from where it stopped', async () => {
    const decks = await playingPlaylist();
    decks.a.el.currentTime = 12;
    setOnline(false);
    await failLoaded(decks);
    expect(api.status).toBe('waiting');
    expect(api.currentTrack?.trackId).toBe('t1');

    await act(async () => setOnline(true));
    const retried = loaded(decks)!;
    expect(loadedTrackId(decks)).toBe('t1');
    expect(retried.el.currentTime).toBe(12);
    await act(async () => retried.start());
    expect(api.status).toBe('playing');
  });

  it('asks the server when the browser still says online, and retries when the page becomes visible', async () => {
    const decks = await playingPlaylist();
    await act(async () => decks.a.ended());
    serverReachable = false;
    await failLoaded(decks);
    expect(healthProbes).toHaveBeenCalledTimes(1);
    expect(api.waitingForConnection).toBe(true);
    expect(api.currentTrack?.trackId).toBe('t2');

    serverReachable = true;
    await act(async () => becomeVisible());
    expect(loadedTrackId(decks)).toBe('t2');
  });

  it('retries on a slow timer, and a retry that fails the same way stays parked', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const decks = await parkedAtBoundary();

    await act(async () => vi.advanceTimersByTime(15_000));
    expect(loadedTrackId(decks)).toBe('t2');
    await failLoaded(decks);
    expect(api.status).toBe('waiting');
    expect(api.waitingForConnection).toBe(true);
    expect(api.currentTrack?.trackId).toBe('t2');
    expect(loaded(decks)).toBeNull();

    setOnline(true);
    await act(async () => vi.advanceTimersByTime(15_000));
    expect(loadedTrackId(decks)).toBe('t2');
  });

  it('never resumes a listener who paused, and Play continues the waiting Track', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const decks = await parkedAtBoundary();
    await act(async () => api.toggle());
    expect(api.status).toBe('paused');
    const plays = decks.a.plays + decks.b.plays;

    await act(async () => setOnline(true));
    await act(async () => becomeVisible());
    await act(async () => vi.advanceTimersByTime(30_000));
    expect(decks.a.plays + decks.b.plays).toBe(plays);
    expect(loaded(decks)).toBeNull();

    await act(async () => api.play());
    expect(loadedTrackId(decks)).toBe('t2');
    await act(async () => loaded(decks)!.start());
    expect(api.status).toBe('playing');
    expect(api.currentTrack?.trackId).toBe('t2');
  });

  it('passes over audio gone from a server that answers, as before', async () => {
    const decks = await playingPlaylist();
    await act(async () => decks.a.ended());
    await failLoaded(decks);

    expect(api.waitingForConnection).toBe(false);
    expect(loadedTrackId(decks)).toBe('t3');
  });
});

describe('the waiting Track on a Session', () => {
  function snapshot(tracks: PlayableTrack[]): SessionQueueSnapshot {
    return {
      kind: 'session',
      tracks,
      items: [],
      earlierTracks: 0,
      queueItemIds: new Set(tracks.map((t) => t.queueItemId)),
      currentQueueItemId: null,
      currentTrackId: null,
      generationStatus: 'ok',
      generationStatusScope: null,
      statusMessageSafe: null,
      sessionStatus: 'active',
      coverImageId: null,
      styleRevision: 1,
      generatingTracksAhead: 0,
      generatingNewVibeTracksAhead: 0,
      pendingGeneration: null,
      vibe: null,
      switchPending: false,
      tryAgainTracks: null,
    } as SessionQueueSnapshot;
  }
  const failedReports = () =>
    reportPlayback.mock.calls.filter(([body]) => (body as { type: string }).type === 'failed');

  async function playingSession(): Promise<Decks> {
    const decks = await mount({ kind: 'session', sessionId: 's1' });
    await act(async () => feed!(snapshot(PLAYLIST)));
    await act(async () => api.play());
    await act(async () => decks.a.start());
    await act(async () => decks.a.ended());
    return decks;
  }

  it('reports no failure while the connection is gone, and a poll keeps the wait', async () => {
    const decks = await playingSession();
    setOnline(false);
    await failLoaded(decks);
    expect(failedReports()).toHaveLength(0);

    await act(async () => feed!(snapshot(PLAYLIST)));
    expect(api.status).toBe('waiting');
    expect(api.waitingForConnection).toBe(true);
    expect(api.currentTrack?.trackId).toBe('t2');
  });

  it('reports the failure of audio gone from a server that answers', async () => {
    const decks = await playingSession();
    await failLoaded(decks);
    expect(failedReports()).toHaveLength(1);
    expect(loadedTrackId(decks)).toBe('t3');
  });
});
