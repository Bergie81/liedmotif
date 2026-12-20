// The audio rig: the two decks and everything that makes sound.
//
// Owns the lazy Web Audio `PlayerEngine` and its interruption recovery, the
// buffer transport, each deck's source ladder, the output level under the
// Player volume, which Track each deck carries and which deck is active, and
// the disposal of all of it.
// It holds state and answers questions about it; every transport decision
// stays with the playback controller. Constructed once per controller; the
// host getters are read at call time.

import {
  bufferTransportEligible,
  sectionLoopEligible,
  type BufferTransportGateInputs,
} from '@liedmotif/shared';
import { storedTrackAudio } from '@/lib/offline/device-offline';
import { PlayerEngine, type DeckId } from './audio-engine';
import { AudioResourceLifetime } from './audio-resource-lifetime';
import { adoptPrimedPlayerEngine } from './autoplay-arm';
import { BufferDecks, bufferTransportFlagEnabled } from './buffer-decks';
import { handleDeckEnded, type DeckLifecyclePorts } from './deck-lifecycle';
import { DeckSources } from './deck-sources';
import { NextTrackPrefetch } from './next-track-prefetch';
import type { PlayableTrack } from './playable-track';
import type { PlaybackSample } from './playback-controller-api';
import { playerVolumeGain, subscribePlayerVolume } from './player-volume';

export interface DeckRigHost {
  /** The rendered deck element, or null before it mounts. */
  deckEl(deck: DeckId): HTMLAudioElement | null;
  /** Whether the user still wants playback (interruption recovery resumes then). */
  wantPlay(): boolean;
  /** The settled owner blend setting: false until the settings fetch settles. */
  blendSetting(): boolean;
  /** The Section loop's hook for a deck returning to its element. */
  onDeckEnteredElement(deck: DeckId): void;
  /** The deck lifecycle's ports, while bound: the buffer transport's natural
   * end mirrors the element `ended` through them. */
  lifecyclePorts(): DeckLifecyclePorts | null;
}

function clampVolume(volume: number): number {
  return Math.min(1, Math.max(0, volume));
}

/** `navigator.deviceMemory` where the browser reports it. */
function reportedDeviceMemoryGb(): number | null {
  if (typeof navigator === 'undefined') return null;
  const { deviceMemory } = navigator as Navigator & { deviceMemory?: number };
  return typeof deviceMemory === 'number' ? deviceMemory : null;
}

export class DeckRig {
  activeDeck: DeckId = 'a';
  // The track each deck currently carries, so a deck that fires `ended` reports for
  // ITS OWN track — not the (already-swapped) active deck during a crossfade. A
  // PREPARED deck carries no track until the handoff commits.
  private readonly tracks: Record<DeckId, PlayableTrack | null> = { a: null, b: null };
  // The deck a cut left: silent, it plays on until the active deck plays, so
  // the phone never sees a moment without playing media.
  private retiring: DeckId | null = null;
  // How many times each deck was loaded: a play settling after a later load
  // of the same Track on the same deck belongs to the earlier load.
  private readonly loads: Record<DeckId, number> = { a: 0, b: 0 };
  // Each deck's rewind waiting for its `seeked`, dropped when the deck loads
  // or unloads first.
  private readonly rewinds: Record<DeckId, (() => void) | null> = { a: null, b: null };
  private engineInstance: PlayerEngine | null = null;
  // Each deck's pinned source-ladder walk (committed kind = source commit) —
  // owned by DeckSources; constructed once, reads elements live.
  private deckSources: DeckSources | null = null;
  // The buffer transport (decoded finals through AudioBufferSourceNodes).
  private bufferDecks: BufferDecks | null = null;
  // Unbind for the AudioContext interruption recovery (bound on engine attach).
  private recoveryUnbind: (() => void) | null = null;
  // The controller's whole output level (the cross-session handoff's fade
  // handle). A pending host arming behind an audible session mounts at 0.
  private outputVolume: number;
  // Stops re-applying on Player volume changes; set while the rig is bound.
  private stopFollowingVolume: (() => void) | null = null;
  private readonly lifetime: AudioResourceLifetime;
  // The next Track's final, downloaded early; the controller says what it holds.
  readonly prefetch = new NextTrackPrefetch(storedTrackAudio);

  constructor(
    private readonly host: DeckRigHost,
    initialOutputVolume: number,
  ) {
    this.outputVolume = clampVolume(initialOutputVolume);
    this.lifetime = new AudioResourceLifetime(() => {
      this.stopFollowingVolume?.();
      this.stopFollowingVolume = null;
      this.prefetch.clear();
      this.deckSources?.dispose();
      this.bufferDecks?.dispose();
      this.bufferDecks = null;
      this.recoveryUnbind?.();
      this.recoveryUnbind = null;
      this.engineInstance?.dispose();
      this.engineInstance = null;
    });
  }

  /** Claim the audio resources for this mount and follow the Player volume;
   * the returned cleanup releases both (see `AudioResourceLifetime`). */
  bind(): () => void {
    this.stopFollowingVolume ??= subscribePlayerVolume(() => this.applyOutputVolume());
    return this.lifetime.bind();
  }

  el(deck: DeckId): HTMLAudioElement | null {
    return this.host.deckEl(deck);
  }

  /** A Track's audio already on this device: its stored copy, else its early
   *  download, else null (it streams). Either is the local final's own bytes. */
  private readonly localAudio = (trackId: string): Blob | null =>
    storedTrackAudio(trackId) ?? this.prefetch.get(trackId);

  /** The engine once a play gesture created it; null before. */
  engine(): PlayerEngine | null {
    return this.engineInstance;
  }

  // Create + attach the Web Audio graph exactly once, lazily, on the first play gesture.
  // Building it in a mount effect would double-run under React StrictMode and a second
  // `createMediaElementSource` on the same <audio> throws — leaving the element muted.
  // Deferring to the first gesture sidesteps that entirely.
  ensureEngine(): PlayerEngine | null {
    if (this.engineInstance) return this.engineInstance;
    const a = this.el('a');
    const b = this.el('b');
    if (!a || !b) return null;
    // A start-session gesture may have primed an engine (context created +
    // unlocked inside that click); adopt it so the poll-driven
    // auto-start rides its activation.
    const engine = adoptPrimedPlayerEngine() ?? new PlayerEngine();
    this.engineInstance = engine;
    // Hand the engine the level before the graph exists, so the graph starts
    // at it (now, or once a suspended context resumes), never at full volume.
    this.applyOutputVolume();
    engine.attach(a, b);
    // Suspension/interruption recovery (phone call, route change, background
    // eviction): resume whenever the user still wants playback.
    this.recoveryUnbind = engine.bindInterruptionRecovery(() => this.host.wantPlay());
    return engine;
  }

  /** The buffer transport (constructed once, lazily). Its natural-end mirrors
   * the element `ended` semantics through the shared lifecycle handler. */
  buffers(): BufferDecks {
    this.bufferDecks ??= new BufferDecks(
      () => this.engineInstance,
      (deck, positionSeconds) => {
        const ports = this.host.lifecyclePorts();
        if (ports) handleDeckEnded(ports, deck, positionSeconds);
      },
      this.localAudio,
    );
    return this.bufferDecks;
  }

  sources(): DeckSources {
    this.deckSources ??= new DeckSources((deck) => this.el(deck), this.localAudio);
    return this.deckSources;
  }

  deckTrack(deck: DeckId): PlayableTrack | null {
    return this.tracks[deck];
  }

  /** Record the track `deck` carries; null when it carries none. */
  carry(deck: DeckId, track: PlayableTrack | null): void {
    this.tracks[deck] = track;
  }

  /** The track the active deck is actually carrying — the audible source of truth
   * every current-track action/report targets (the queue cursor is only
   * navigation and can lag a poll that dropped the active item). */
  activeTrack(): PlayableTrack | null {
    return this.tracks[this.activeDeck];
  }

  /** The held output level. */
  outputLevel(): number {
    return this.outputVolume;
  }

  /** Apply the held output level times the Player volume gain: through the
   * master bus gain when a graph exists (elements then stay at unity — their
   * samples route through it), through element volume on the sequential
   * fallback. */
  applyOutputVolume(): void {
    const volume = this.outputVolume * playerVolumeGain();
    const graphApplied = this.engineInstance?.setMasterGain(volume) ?? false;
    for (const deck of ['a', 'b'] as const) {
      const el = this.el(deck);
      // A retiring deck is silenced by its graph gain (the hard cut's), or by
      // its element volume without a graph — never `muted`: a phone does not
      // count muted media as playing.
      if (!el) continue;
      if (graphApplied) el.volume = 1;
      else el.volume = deck === this.retiring ? 0 : volume;
    }
  }

  setOutputVolume(volume: number): void {
    const clamped = clampVolume(volume);
    if (this.outputVolume === clamped) return;
    this.outputVolume = clamped;
    this.applyOutputVolume();
  }

  /** Whether the live blend runs at all: a real graph AND the settled owner
   * setting. When false only one deck is ever audible: with a graph the next
   * Track pre-rolls silently, without one `ended` advances. */
  blendActive(): boolean {
    return this.graphActive() && this.host.blendSetting();
  }

  /** Whether the decks play through the audio graph. */
  graphActive(): boolean {
    return Boolean(this.engineInstance?.isActive);
  }

  /** Session-level buffer-transport qualification:
   * the internal flag, a decodable context, and `navigator.deviceMemory ≥ 4` —
   * a missing API is safe-off (element decks, no UA sniffing). */
  bufferEligible(): boolean {
    return this.blendActive() && bufferTransportEligible(this.transportGateInputs());
  }

  deviceAllowsSectionLoop(): boolean {
    return sectionLoopEligible(this.transportGateInputs());
  }

  private transportGateInputs(): BufferTransportGateInputs {
    return {
      flagEnabled: bufferTransportFlagEnabled(),
      decodeSupported: this.buffers().supported(),
      deviceMemoryGb: reportedDeviceMemoryGb(),
    };
  }

  /** The deck's truthful playback sample — the buffer transport's exact
   * context-clock view while it carries the deck, the element's otherwise.
   * One boundary for every consumer (reports, Media Session, Back threshold),
   * so no caller can mix the two clocks. */
  sample(deck: DeckId): PlaybackSample {
    const buffers = this.buffers();
    if (buffers.carrying(deck)) {
      return {
        positionSeconds: buffers.positionSeconds(deck),
        durationSeconds: buffers.durationSeconds(deck),
        playbackRate: buffers.playbackRate(deck),
      };
    }
    const el = this.el(deck);
    return {
      positionSeconds: el?.currentTime ?? null,
      durationSeconds: el && Number.isFinite(el.duration) ? el.duration : null,
      playbackRate: el?.playbackRate ?? 1,
    };
  }

  position(deck: DeckId): number | null {
    return this.sample(deck).positionSeconds;
  }

  /** Best-effort re-sync of the deck's muted carrier element to its buffer
   * clock (focus/lock-screen truth — the audible audio is the buffer either
   * way). Shared by buffer resume, the carrier watchdog, and the seek funnel. */
  syncCarrier(deck: DeckId): void {
    const el = this.el(deck);
    const position = this.buffers().positionSeconds(deck);
    if (el && position != null && Number.isFinite(el.duration)) {
      el.currentTime = Math.min(position, el.duration);
    }
  }

  /** Return a deck to the element path before (re)loading it: any buffer
   * playback stops deliberately and the media gate reopens. */
  enterElementMode(deck: DeckId): void {
    this.host.onDeckEnteredElement(deck);
    this.buffers().stop(deck);
    this.engineInstance?.setDeckMediaAudible(deck, true);
  }

  /** The deck a cut left, while it plays on silently. */
  retiringDeck(): DeckId | null {
    return this.retiring;
  }

  /** A cut leaves `deck`: it no longer carries a Track, and a deck still
   * playing goes silent but plays on until `releaseRetiring`. */
  retire(deck: DeckId): void {
    this.tracks[deck] = null;
    if (this.el(deck)?.paused !== false) {
      this.unload(deck);
      return;
    }
    this.retiring = deck;
    this.applyOutputVolume();
    // Without a graph only `volume` silences a deck, and iOS ignores it: a
    // deck that would stay audible stops at once.
    if (!this.graphActive() && this.el(deck)?.volume !== 0) this.unload(deck);
  }

  /** The active deck plays: stop and unload the deck a cut left. */
  releaseRetiring(): void {
    if (this.retiring) this.unload(this.retiring);
  }

  /** Seek `deck` to its start; `onRewound` runs once the seek completed,
   * unless the deck loads or unloads first. */
  rewind(deck: DeckId, onRewound: () => void): void {
    const el = this.el(deck);
    if (!el) return;
    this.dropRewind(deck);
    // A stream of unknown length cannot seek, and its seek would never fire
    // `seeked`: such a deck is never pre-rolled, so it is still at its start.
    if (!Number.isFinite(el.duration)) {
      onRewound();
      return;
    }
    const rewound = () => {
      this.rewinds[deck] = null;
      onRewound();
    };
    el.addEventListener('seeked', rewound, { once: true });
    this.rewinds[deck] = () => el.removeEventListener('seeked', rewound);
    el.currentTime = 0;
  }

  /** Start `track`'s source ladder on `deck`, on its element. */
  load(deck: DeckId, track: PlayableTrack): boolean {
    this.loads[deck] += 1;
    this.enterElementMode(deck);
    this.forgetRetiring(deck);
    this.dropRewind(deck);
    return this.sources().begin(deck, track);
  }

  /** How many times `deck` was loaded. */
  loadCount(deck: DeckId): number {
    return this.loads[deck];
  }

  /** Stop + unload a deck (buffer source, gate, element, ladder, track ref). */
  unload(deck: DeckId): void {
    this.enterElementMode(deck);
    this.sources().unload(deck);
    this.tracks[deck] = null;
    this.forgetRetiring(deck);
    this.dropRewind(deck);
  }

  private dropRewind(deck: DeckId): void {
    this.rewinds[deck]?.();
    this.rewinds[deck] = null;
  }

  private forgetRetiring(deck: DeckId): void {
    if (this.retiring !== deck) return;
    this.retiring = null;
    this.applyOutputVolume();
  }
}
