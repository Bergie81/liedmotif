// The next Track's local final, downloaded into memory while it plays the
// Track before: with the screen off a phone may lose its connection by the
// boundary, and the decks then play this copy with no network at all.
//
// Holds at most two Tracks, the current one and the next. Only the next is
// ever downloaded: the current one is kept when it was downloaded as the next,
// and Loop Track names the current Track as its own next. A copy serves one
// play: once its Track stops being current it is dropped, so a Track that
// comes round again is fetched again through the owner-authorized route.
// Another owner's Track is never downloaded: it streams, so a Lounge revoke
// stops it before it plays. Neither is a Track this device stores, or one with
// no local final yet. A failed download is silent and starts again only on
// `retry()`. The module never decides what plays next; the controller tells
// it.

import type { PlayableTrack } from './playable-track';

type Entry =
  | { state: 'loading'; abort: AbortController }
  | { state: 'held'; audio: Blob }
  | { state: 'failed' };

export class NextTrackPrefetch {
  private readonly entries = new Map<string, Entry>();
  private current: string | null = null;
  private next: PlayableTrack | null = null;

  constructor(
    /** The device's stored copy of a Track, or null. */
    private readonly storedAudio: (trackId: string) => Blob | null,
  ) {}

  /** The Tracks to hold now. Drops and aborts every other one, and downloads
   *  `next` unless it is held, loading or failed. */
  want(current: PlayableTrack | null, next: PlayableTrack | null): void {
    const currentId = current?.trackId ?? null;
    const finished = this.current !== currentId ? this.current : null;
    for (const [trackId, entry] of this.entries) {
      // A current Track still downloading already streams from the server.
      const kept =
        trackId !== finished &&
        (trackId === next?.trackId || (trackId === currentId && entry.state === 'held'));
      if (!kept) this.drop(trackId);
    }
    this.current = currentId;
    this.next = next;
    if (next && !this.entries.has(next.trackId)) this.download(next);
  }

  /** The held copy of a Track, or null. */
  get(trackId: string): Blob | null {
    const entry = this.entries.get(trackId);
    return entry?.state === 'held' ? entry.audio : null;
  }

  /** Download the next Track again when its download failed. */
  retry(): void {
    const next = this.next;
    if (next && this.entries.get(next.trackId)?.state === 'failed') this.download(next);
  }

  /** Let go of everything. */
  clear(): void {
    for (const trackId of this.entries.keys()) this.drop(trackId);
    this.current = null;
    this.next = null;
  }

  private drop(trackId: string): void {
    const entry = this.entries.get(trackId);
    if (entry?.state === 'loading') entry.abort.abort();
    this.entries.delete(trackId);
  }

  private download(track: PlayableTrack): void {
    const url = track.assets.final;
    if (!url || track.foreign || this.storedAudio(track.trackId)) return;
    const abort = new AbortController();
    const entry: Entry = { state: 'loading', abort };
    this.entries.set(track.trackId, entry);
    const settle = (next: Entry) => {
      if (this.entries.get(track.trackId) === entry) this.entries.set(track.trackId, next);
    };
    void (async () => {
      const res = await fetch(url, { signal: abort.signal });
      if (!res.ok) throw new Error(`audio ${res.status}`);
      return res.blob();
    })().then(
      (audio) => settle({ state: 'held', audio }),
      () => settle({ state: 'failed' }),
    );
  }
}
