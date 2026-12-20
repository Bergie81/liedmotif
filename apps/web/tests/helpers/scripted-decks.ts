// The real playback controller over scripted decks, for tests that drive the
// Player as a listener does and check what the phone would see: two deck
// elements whose every state change the test makes, a fake Web Audio graph
// whose deck gains can be read, and the keep-alive check. While the Player
// plays, at least one deck element really plays and is not muted: a phone with
// the screen off stops the music the moment no media element plays.
//
// A scripted element reports `paused === false` only while it produces audio
// (after `start()`), not from the moment `play()` is called: that is what the
// phone's media service counts.

import { createElement, Fragment } from 'react';
import { act, render, within } from '@testing-library/react';
import { expect, vi } from 'vitest';
import type { MediaPositionState } from '@liedmotif/shared';
import type { PlayableTrack } from '@/components/player/playable-track';
import type {
  PlaybackControllerApi,
  PlaybackControllerInit,
  PlayerControllerSource,
} from '@/components/player/playback-controller-api';
import { usePlaybackController } from '@/components/player/use-playback-controller';
import type { SessionQueueSnapshot } from '@/components/player/use-session-queue';

export const TRACK_SECONDS = 30;

export interface ScriptedDeck {
  readonly el: HTMLAudioElement;
  /** The Track whose server audio the element holds, or null when unloaded. */
  readonly trackId: string | null;
  /** The element produces audio. */
  readonly playing: boolean;
  /** A `play()` waits for the element to produce audio. */
  readonly starting: boolean;
  /** How many times the element was loaded. */
  readonly loads: number;
  /** The loaded source is ready: `canplay`. */
  ready(): void;
  /** The waiting `play()` produces audio: `playing`, then the promise resolves. */
  start(): void;
  /** A seek is under way: the position was set, and `seeked` has not fired. */
  readonly seeking: boolean;
  /** The seek under way completes: `seeked`. */
  seeked(): void;
  /** The position moves to `seconds`: `timeupdate`. */
  tick(seconds: number): void;
  /** The element plays to its end: paused, then `ended`. */
  end(): void;
}

const aborted = () => new DOMException('The play() request was interrupted.', 'AbortError');

export function scriptDeck(el: HTMLAudioElement, durationSeconds = TRACK_SECONDS): ScriptedDeck {
  let paused = true;
  let currentTime = 0;
  let readyState = 0;
  let seeking = false;
  let volume = 1;
  let loads = 0;
  let pending: { resolve: () => void; reject: (error: unknown) => void } | null = null;
  const abandonPlay = () => {
    pending?.reject(aborted());
    pending = null;
  };
  Object.defineProperty(el, 'currentTime', {
    get: () => currentTime,
    set: (seconds: number) => {
      currentTime = seconds;
      // As in a browser, a loaded element seeks; one without metadata only
      // remembers where to start.
      if (readyState > 0) seeking = true;
    },
    configurable: true,
  });
  Object.defineProperty(el, 'seeking', { get: () => seeking, configurable: true });
  Object.defineProperty(el, 'duration', { get: () => durationSeconds, configurable: true });
  Object.defineProperty(el, 'readyState', { get: () => readyState, configurable: true });
  Object.defineProperty(el, 'paused', { get: () => paused, configurable: true });
  Object.defineProperty(el, 'error', { get: () => null, configurable: true });
  Object.defineProperty(el, 'volume', {
    get: () => volume,
    set: (next: number) => {
      volume = next;
    },
    configurable: true,
  });
  el.play = () => {
    if (!paused) return Promise.resolve();
    return new Promise<void>((resolve, reject) => {
      abandonPlay();
      pending = { resolve, reject };
    });
  };
  // As in a browser, pausing or loading drops a play() that is still waiting.
  el.pause = () => {
    paused = true;
    abandonPlay();
  };
  el.load = () => {
    loads += 1;
    paused = true;
    currentTime = 0;
    readyState = 0;
    seeking = false;
    abandonPlay();
  };
  return {
    el,
    get trackId() {
      return el.getAttribute('src')?.match(/\/api\/audio\/([^?]+)/)?.[1] ?? null;
    },
    get playing() {
      return !paused;
    },
    get starting() {
      return pending != null;
    },
    get loads() {
      return loads;
    },
    get seeking() {
      return seeking;
    },
    ready() {
      readyState = 4;
      el.dispatchEvent(new Event('canplay'));
    },
    start() {
      paused = false;
      el.dispatchEvent(new Event('playing'));
      pending?.resolve();
      pending = null;
    },
    seeked() {
      seeking = false;
      el.dispatchEvent(new Event('seeked'));
    },
    tick(seconds: number) {
      currentTime = seconds;
      el.dispatchEvent(new Event('timeupdate'));
    },
    end() {
      currentTime = durationSeconds;
      paused = true;
      el.dispatchEvent(new Event('ended'));
    },
  };
}

// --- the fake Web Audio graph -----------------------------------------------

/** One change to a gain on a deck's path to the output. A `ramp` moves the
 * gain smoothly over about `timeConstant` seconds; a `set` jumps. */
export interface GainChange {
  kind: 'set' | 'ramp' | 'curve';
  value: number;
  timeConstant?: number;
}

/** Every change to every param of one graph, in the order it was made. */
type ChangeLog = Array<{ param: FakeParam; change: GainChange }>;

class FakeParam {
  /** The value once every scheduled change has run. */
  settled = 1;

  constructor(private readonly log: ChangeLog) {}

  private record(change: GainChange): void {
    this.settled = change.value;
    this.log.push({ param: this, change });
  }

  get value(): number {
    return this.settled;
  }

  set value(value: number) {
    this.record({ kind: 'set', value });
  }

  setValueAtTime(value: number): void {
    this.record({ kind: 'set', value });
  }

  setTargetAtTime(value: number, _at: number, timeConstant: number): void {
    this.record({ kind: 'ramp', value, timeConstant });
  }

  linearRampToValueAtTime(value: number): void {
    this.record({ kind: 'ramp', value });
  }

  setValueCurveAtTime(curve: ArrayLike<number>): void {
    this.record({ kind: 'curve', value: curve[curve.length - 1] ?? this.settled });
  }

  cancelScheduledValues(): void {}

  cancelAndHoldAtTime(): void {}
}

class FakeNode {
  readonly outputs: FakeNode[] = [];
  readonly gain: FakeParam;
  readonly frequency: FakeParam;
  readonly Q: FakeParam;
  readonly detune: FakeParam;
  readonly threshold: FakeParam;
  readonly knee: FakeParam;
  readonly ratio: FakeParam;
  readonly attack: FakeParam;
  readonly release: FakeParam;
  type = '';

  constructor(
    log: ChangeLog,
    /** Only a gain node's `gain` scales the signal (a shelf's is in dB). */
    readonly isGain: boolean,
    readonly element: HTMLMediaElement | null = null,
  ) {
    this.gain = new FakeParam(log);
    this.frequency = new FakeParam(log);
    this.Q = new FakeParam(log);
    this.detune = new FakeParam(log);
    this.threshold = new FakeParam(log);
    this.knee = new FakeParam(log);
    this.ratio = new FakeParam(log);
    this.attack = new FakeParam(log);
    this.release = new FakeParam(log);
  }

  connect<T extends FakeNode>(next: T): T {
    this.outputs.push(next);
    return next;
  }

  disconnect(): void {
    this.outputs.length = 0;
  }
}

export interface FakeAudioGraph {
  /** The element's gain to the output once every scheduled change has run:
   * 0 is silent. */
  gain(el: HTMLMediaElement): number;
  /** Every change to a gain on the element's path to the output, in the
   * order it was made. */
  changes(el: HTMLMediaElement): GainChange[];
}

/** Give the window a Web Audio graph the Player builds its decks into. */
export function installFakeAudioGraph(): FakeAudioGraph {
  const sources: FakeNode[] = [];
  const log: ChangeLog = [];
  class FakeAudioContext {
    currentTime = 100;
    state = 'running';
    destination = new FakeNode(log, false);
    createGain = () => new FakeNode(log, true);
    createBiquadFilter = () => new FakeNode(log, false);
    createDynamicsCompressor = () => new FakeNode(log, false);
    createMediaElementSource = (el: HTMLMediaElement) => {
      const source = new FakeNode(log, false, el);
      sources.push(source);
      return source;
    };
    resume = () => Promise.resolve();
    close = () => Promise.resolve();
    addEventListener = () => undefined;
    removeEventListener = () => undefined;
  }
  (window as unknown as { AudioContext?: unknown }).AudioContext = FakeAudioContext;

  const path = (el: HTMLMediaElement): FakeNode[] => {
    const nodes: FakeNode[] = [];
    let node = sources.find((source) => source.element === el);
    if (!node) throw new Error('the element is not in the audio graph');
    while (node) {
      nodes.push(node);
      node = node.outputs[0];
    }
    return nodes;
  };
  const gains = (el: HTMLMediaElement) => path(el).filter((node) => node.isGain);
  return {
    gain: (el) => gains(el).reduce((product, node) => product * node.gain.settled, 1),
    changes: (el) => {
      const params = new Set(gains(el).map((node) => node.gain));
      return log.filter((entry) => params.has(entry.param)).map((entry) => entry.change);
    },
  };
}

/** Take the graph away again: the Player falls back to bare elements. */
export function removeFakeAudioGraph(): void {
  delete (window as unknown as { AudioContext?: unknown }).AudioContext;
}

// --- the lock screen ----------------------------------------------------------

export type LockScreenControl = 'play' | 'pause' | 'nexttrack' | 'previoustrack';

export interface LockScreen {
  /** The title the lock screen shows. */
  readonly title: string | null;
  /** Every position state the Player published, in order; null clears it. */
  readonly positions: Array<MediaPositionState | null>;
  /** Press a lock-screen or headset control. */
  press(control: LockScreenControl): void;
}

/** Give the page a Media Session the Player publishes to and binds its controls
 * on (mount the Player with `mediaSessionEnabled: true`). */
export function stubLockScreen(): LockScreen {
  let metadata: { title?: string } | null = null;
  const positions: Array<MediaPositionState | null> = [];
  const handlers = new Map<string, (() => void) | null>();
  vi.stubGlobal(
    'MediaMetadata',
    class {
      constructor(init: object) {
        Object.assign(this, init);
      }
    },
  );
  Object.defineProperty(navigator, 'mediaSession', {
    configurable: true,
    value: {
      get metadata() {
        return metadata;
      },
      set metadata(value: { title?: string } | null) {
        metadata = value;
      },
      playbackState: 'none',
      setActionHandler: (action: string, handler: (() => void) | null) => {
        handlers.set(action, handler);
      },
      setPositionState: (state?: MediaPositionState) => {
        positions.push(state ?? null);
      },
    },
  });
  return {
    get title() {
      return metadata?.title ?? null;
    },
    positions,
    press(control) {
      const handler = handlers.get(control);
      if (!handler) throw new Error(`no ${control} control is bound`);
      handler();
    },
  };
}

// --- the Player --------------------------------------------------------------

export function scriptedTrack(id: string): PlayableTrack {
  return {
    queueState: 'queued',
    vibeSwitchSetAside: false,
    queueItemId: id,
    trackId: id,
    title: id,
    artist: null,
    originSessionTitle: null,
    durationSeconds: TRACK_SECONDS,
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

export function scriptedPlaylist(ids: string[]): PlayerControllerSource {
  return {
    kind: 'playlist',
    playlistId: 'p1',
    tracks: ids.map(scriptedTrack),
    startTrackId: ids[0] ?? null,
  };
}

/** A Session Queue update carrying `tracks`, for a test that mocks
 * `use-session-queue` and feeds its snapshots. */
export function scriptedSessionSnapshot(tracks: PlayableTrack[]): SessionQueueSnapshot {
  return {
    kind: 'session',
    tracks,
    items: [],
    earlierTracks: 0,
    queueItemIds: new Set(tracks.map((track) => track.queueItemId)),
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

export interface ScriptedPlayer {
  decks: { a: ScriptedDeck; b: ScriptedDeck };
  api(): PlaybackControllerApi;
  /** The deck holding `trackId`'s audio and waiting to play it. */
  starting(trackId: string): ScriptedDeck;
  /** Run one scripted step, then check the keep-alive (see `expectKeepAlive`).
   * `gap` marks the one step the spec lets fall silent: a natural end whose
   * next Track was not prepared. */
  step(action: () => unknown, options?: { gap?: boolean }): Promise<void>;
}

/** While the Player plays, at least one deck element plays and is not muted. */
export function expectKeepAlive(player: ScriptedPlayer): void {
  if (player.api().status !== 'playing') return;
  const { a, b } = player.decks;
  const alive = [a, b].some((deck) => deck.playing && !deck.el.muted);
  const describeDeck = (name: string, deck: ScriptedDeck) =>
    `${name}: ${deck.trackId ?? 'unloaded'}, ${deck.playing ? 'playing' : 'paused'}${
      deck.el.muted ? ', muted' : ''
    }`;
  expect(
    alive,
    `no deck plays while the Player plays (${describeDeck('a', a)}; ${describeDeck('b', b)})`,
  ).toBe(true);
}

function Probe({
  source,
  init,
  onRender,
}: {
  source: PlayerControllerSource;
  init: PlaybackControllerInit;
  onRender: (api: PlaybackControllerApi) => void;
}) {
  const api = usePlaybackController(source, init);
  onRender(api);
  return createElement(
    Fragment,
    null,
    createElement('audio', { 'data-testid': 'deck-a', ref: api.deckARef }),
    createElement('audio', { 'data-testid': 'deck-b', ref: api.deckBRef }),
  );
}

/** Mount the real controller over two scripted decks and let its mount settle. */
export async function mountScriptedPlayer(
  source: PlayerControllerSource,
  init: PlaybackControllerInit = { mediaSessionEnabled: false },
): Promise<ScriptedPlayer> {
  // Each mount keeps its own controller and decks, so two Players can run side
  // by side as in a Session handoff.
  let current: PlaybackControllerApi | null = null;
  const view = render(
    createElement(Probe, {
      source,
      init,
      onRender: (api) => {
        current = api;
      },
    }),
  );
  const mounted = within(view.container);
  const decks = {
    a: scriptDeck(mounted.getByTestId('deck-a') as HTMLAudioElement),
    b: scriptDeck(mounted.getByTestId('deck-b') as HTMLAudioElement),
  };
  await act(async () => {});
  const player: ScriptedPlayer = {
    decks,
    api: () => {
      if (!current) throw new Error('the Player is not mounted');
      return current;
    },
    starting(trackId) {
      const deck = [decks.a, decks.b].find((d) => d.trackId === trackId && d.starting);
      if (!deck) throw new Error(`no deck is waiting to play ${trackId}`);
      return deck;
    },
    async step(action, options = {}) {
      await act(async () => {
        await action();
      });
      if (!options.gap) expectKeepAlive(player);
    },
  };
  return player;
}
