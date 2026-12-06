// @vitest-environment jsdom

// With the screen off, a phone may lose its connection during a Track. So when
// a Track starts, the Player downloads the next Track's local final into memory
// while the network still works, and at the boundary the next Track plays from
// that copy with no network at all. The download follows what really plays
// next, holds at most the current and the next Track, never fetches a Track
// stored on this device, and tries again when the connection may be back.
import { resolveObjectURL } from 'node:buffer';
import { createElement, Fragment } from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlayableTrack } from './playable-track';
import type { PlaybackControllerApi, PlayerControllerSource } from './playback-controller-api';
import { usePlaybackController } from './use-playback-controller';
import type { SessionQueueSnapshot } from './use-session-queue';

vi.mock('@/lib/http/api-client', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    reportPlayback: vi.fn(),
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

// The Tracks this device stores Available offline.
const stored = vi.hoisted(() => new Map<string, Blob>());
vi.mock('@/lib/offline/device-offline', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, storedTrackAudio: (trackId: string) => stored.get(trackId) ?? null };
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

// The server: `answers` serves each final at once, `down` fails every request,
// `hangs` holds audio requests open until they are aborted.
let server: 'answers' | 'down' | 'hangs' = 'answers';
interface AudioRequest {
  trackId: string;
  signal: AbortSignal | undefined;
}
let audioRequests: AudioRequest[] = [];
const downloaded = () => audioRequests.map((request) => request.trackId);

interface Deck {
  el: HTMLAudioElement;
  /** A play() waits for the element to produce audio. */
  readonly starting: boolean;
  start(): void;
  ended(): void;
}

function script(el: HTMLAudioElement): Deck {
  let paused = true;
  let pending: (() => void) | null = null;
  Object.defineProperty(el, 'currentTime', { value: 0, writable: true, configurable: true });
  Object.defineProperty(el, 'duration', { get: () => 30, configurable: true });
  Object.defineProperty(el, 'readyState', { value: 0, configurable: true });
  Object.defineProperty(el, 'paused', { get: () => paused, configurable: true });
  Object.defineProperty(el, 'error', { get: () => null, configurable: true });
  el.play = () => new Promise<void>((resolve) => (pending = resolve));
  el.pause = () => {
    paused = true;
  };
  el.load = () => undefined;
  return {
    el,
    get starting() {
      return pending != null;
    },
    start() {
      paused = false;
      pending?.();
      pending = null;
    },
    ended() {
      paused = true;
      el.dispatchEvent(new Event('ended'));
    },
  };
}

function track(id: string, final: string | null = `/api/audio/${id}?asset=final`): PlayableTrack {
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
    assets: { final, stream: `/api/audio/${id}?asset=stream` },
    styleRevision: 1,
    targetBpm: null,
    targetKey: null,
    blendAnalysis: null,
  };
}

let api: PlaybackControllerApi;
function Probe({ source }: { source: PlayerControllerSource }) {
  api = usePlaybackController(source, { mediaSessionEnabled: false });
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

/** The deck that holds a source: after a cut, the one waiting to play (the deck
 * it left plays on until then). */
function loaded(decks: Decks): Deck {
  if (decks.a.starting) return decks.a;
  if (decks.b.starting) return decks.b;
  if (decks.a.el.getAttribute('src')) return decks.a;
  if (decks.b.el.getAttribute('src')) return decks.b;
  throw new Error('no deck holds a source');
}

/** What the loaded deck plays: the audio held in memory, or a server URL. */
async function playing(decks: Decks): Promise<string> {
  const src = loaded(decks).el.getAttribute('src')!;
  if (!src.startsWith('blob:')) return src;
  return `memory: ${await resolveObjectURL(src)!.text()}`;
}

/** The current Track plays to its end, and the next one starts. */
async function playToEnd(decks: Decks) {
  await act(async () => loaded(decks).ended());
  await act(async () => loaded(decks).start());
}

const playlist = (ids: string[]): PlayerControllerSource => ({
  kind: 'playlist',
  playlistId: 'p1',
  tracks: ids.map((id) => track(id)),
  startTrackId: ids[0]!,
});

/** A source playing its first Track. */
async function playingFrom(source: PlayerControllerSource): Promise<Decks> {
  const decks = await mount(source);
  await act(async () => api.play());
  await act(async () => decks.a.start());
  expect(api.status).toBe('playing');
  return decks;
}

beforeEach(() => {
  network.online = true;
  network.listeners.clear();
  stored.clear();
  server = 'answers';
  audioRequests = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const audio = String(url).match(/^\/api\/audio\/([^?]+)\?asset=final$/);
      if (audio) {
        audioRequests.push({ trackId: audio[1]!, signal: init?.signal ?? undefined });
        if (server === 'down') throw new TypeError('Failed to fetch');
        if (server === 'hangs') {
          return new Promise<Response>((_resolve, reject) =>
            init?.signal?.addEventListener('abort', () =>
              reject(new DOMException('aborted', 'AbortError')),
            ),
          );
        }
        return new Response(`audio ${audio[1]}`);
      }
      if (String(url).startsWith('/api/health')) {
        if (server === 'down') throw new TypeError('Failed to fetch');
        return new Response(JSON.stringify({ ok: true, data: {} }));
      }
      throw new Error(`unexpected request ${String(url)}`);
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  feed = null;
});

describe('the next Track downloaded early (Playlist)', () => {
  it('plays the next Track from memory at the boundary, with the network gone by then', async () => {
    const decks = await playingFrom(playlist(['t1', 't2', 't3']));
    expect(downloaded()).toEqual(['t2']);

    server = 'down';
    setOnline(false);
    await playToEnd(decks);

    expect(await playing(decks)).toBe('memory: audio t2');
    expect(api.status).toBe('playing');
    expect(api.currentTrack?.trackId).toBe('t2');
  });

  it('follows a Skip: the skipped-to Track plays from memory and the one after it downloads', async () => {
    const decks = await playingFrom(playlist(['t1', 't2', 't3']));

    await act(async () => api.skip());
    await act(async () => loaded(decks).start());
    expect(await playing(decks)).toBe('memory: audio t2');
    expect(downloaded()).toEqual(['t2', 't3']);

    await act(async () => api.skip());
    await act(async () => loaded(decks).start());
    expect(await playing(decks)).toBe('memory: audio t3');
  });

  it('stops a download no longer wanted when the listener picks another Track', async () => {
    server = 'hangs';
    const decks = await playingFrom(playlist(['t1', 't2', 't3', 't4']));
    const t2 = audioRequests[0]!;
    expect(t2.trackId).toBe('t2');

    await act(async () => api.playQueueItem('t3'));
    await act(async () => loaded(decks).start());

    expect(t2.signal?.aborted).toBe(true);
    expect(downloaded()).toEqual(['t2', 't4']);
  });

  it('stops that download as soon as the listener picks another Track', async () => {
    server = 'hangs';
    await playingFrom(playlist(['t1', 't2', 't3', 't4']));
    const t2 = audioRequests[0]!;

    await act(async () => api.playQueueItem('t3'));

    expect(t2.signal?.aborted).toBe(true);
    expect(downloaded()).toEqual(['t2']);
  });

  it('keeps the next download when the listener restarts the current Track', async () => {
    const decks = await playingFrom(playlist(['t1', 't2', 't3']));
    decks.a.el.currentTime = 20;

    await act(async () => api.back());
    await act(async () => loaded(decks).start());
    expect(api.currentTrack?.trackId).toBe('t1');
    expect(downloaded()).toEqual(['t2']);

    server = 'down';
    await playToEnd(decks);
    expect(await playing(decks)).toBe('memory: audio t2');
  });

  it('downloads the Track Shuffle plays next', async () => {
    const decks = await playingFrom(playlist(['t1', 't2', 't3', 't4', 't5', 't6']));

    // A fixed draw, so Shuffle's next is not the Track already downloaded.
    vi.spyOn(Math, 'random').mockReturnValue(0);
    await act(async () => api.setPlaybackMode('shuffle'));
    const next = api.peekNeighbors().next!.trackId;
    expect(next).not.toBe('t2');
    expect(downloaded()).toEqual(['t2', next]);

    server = 'down';
    await playToEnd(decks);
    expect(api.currentTrack?.trackId).toBe(next);
    expect(await playing(decks)).toBe(`memory: audio ${next}`);
  });

  it("holds the current Track's own audio for Loop Track's next round", async () => {
    const decks = await playingFrom(playlist(['t1', 't2', 't3']));

    await act(async () => api.setPlaybackMode('loop-track'));
    expect(downloaded()).toEqual(['t2', 't1']);

    server = 'down';
    await playToEnd(decks);
    expect(api.currentTrack?.trackId).toBe('t1');
    expect(await playing(decks)).toBe('memory: audio t1');
  });

  it('never downloads a Track stored on this device, and plays the stored copy', async () => {
    stored.set('t2', new Blob(['stored t2']));
    const decks = await playingFrom(playlist(['t1', 't2', 't3']));
    expect(downloaded()).toEqual([]);

    await playToEnd(decks);
    expect(await playing(decks)).toBe('memory: stored t2');
  });

  it('downloads the next Track again once the connection may be back', async () => {
    server = 'down';
    const decks = await playingFrom(playlist(['t1', 't2', 't3']));
    expect(downloaded()).toEqual(['t2']);

    server = 'answers';
    setOnline(false);
    await act(async () => setOnline(true));
    expect(downloaded()).toEqual(['t2', 't2']);

    await playToEnd(decks);
    expect(await playing(decks)).toBe('memory: audio t2');
  });
});

describe('the next Track downloaded early (Session)', () => {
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

  it('downloads the next Track once a Queue update brings its local final', async () => {
    const decks = await mount({ kind: 'session', sessionId: 's1' });
    await act(async () => feed!(snapshot([track('t1'), track('t2', null)])));
    await act(async () => api.play());
    await act(async () => decks.a.start());
    expect(downloaded()).toEqual([]);

    await act(async () => feed!(snapshot([track('t1'), track('t2')])));
    expect(downloaded()).toEqual(['t2']);

    server = 'down';
    setOnline(false);
    await playToEnd(decks);
    expect(api.currentTrack?.trackId).toBe('t2');
    expect(await playing(decks)).toBe('memory: audio t2');
  });
});
