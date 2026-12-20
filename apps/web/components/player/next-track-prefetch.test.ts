// The early download holds a copy for one play of its Track: a Track that
// comes round again is fetched again through the owner-authorized route, and a
// download still running when its Track starts is stopped, since that Track
// already streams from the server. Another owner's Track always streams.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlayableTrack } from './playable-track';
import { NextTrackPrefetch } from './next-track-prefetch';

const track = (id: string, foreign = false) =>
  ({
    trackId: id,
    foreign,
    assets: { final: `/api/audio/${id}?asset=final`, stream: null },
  }) as PlayableTrack;

let requests: Array<{ trackId: string; signal: AbortSignal | undefined }> = [];
let hangs = false;

beforeEach(() => {
  requests = [];
  hangs = false;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const trackId = String(url).match(/\/api\/audio\/([^?]+)/)![1]!;
      requests.push({ trackId, signal: init?.signal ?? undefined });
      if (hangs) return new Promise<Response>(() => undefined);
      return new Response(`audio ${trackId}`);
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('NextTrackPrefetch', () => {
  it('fetches a Track again when it comes round after it played', async () => {
    const prefetch = new NextTrackPrefetch(() => null);
    const [t1, t2] = [track('t1'), track('t2')];

    prefetch.want(t1, t2);
    await settle();
    prefetch.want(t2, t1);
    await settle();
    expect(prefetch.get('t2')).not.toBeNull();

    // t1 plays from memory; t2 is next again and is fetched afresh.
    prefetch.want(t1, t2);
    expect(prefetch.get('t2')).toBeNull();
    expect(requests.map((r) => r.trackId)).toEqual(['t2', 't1', 't2']);
  });

  it("keeps the current Track's copy while it plays, and as Loop Track's next", async () => {
    const prefetch = new NextTrackPrefetch(() => null);
    const [t1, t2] = [track('t1'), track('t2')];

    prefetch.want(t1, t2);
    await settle();
    prefetch.want(t2, t2);
    prefetch.want(t2, t2);
    expect(prefetch.get('t2')).not.toBeNull();
    expect(requests.map((r) => r.trackId)).toEqual(['t2']);
  });

  it('stops a download still running when its Track starts', () => {
    hangs = true;
    const prefetch = new NextTrackPrefetch(() => null);
    const [t1, t2, t3] = [track('t1'), track('t2'), track('t3')];

    prefetch.want(t1, t2);
    prefetch.want(t2, t3);

    expect(requests[0]!.trackId).toBe('t2');
    expect(requests[0]!.signal?.aborted).toBe(true);
    expect(requests[1]!.trackId).toBe('t3');
    expect(requests[1]!.signal?.aborted).toBe(false);
  });

  it("never downloads another owner's Track: it streams, so a revoke stops it before it plays", async () => {
    const prefetch = new NextTrackPrefetch(() => null);

    prefetch.want(track('own'), track('lounge', true));
    await settle();

    expect(requests).toEqual([]);
    expect(prefetch.get('lounge')).toBeNull();
  });
});
