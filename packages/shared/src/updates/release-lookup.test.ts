import { describe, expect, it, vi } from 'vitest';
import { lookupNewestRelease, releaseNotesUrl } from './release-lookup';

const LATEST = 'https://github.com/bergie81/liedmotif/releases/latest';

function redirectTo(location: string) {
  return vi.fn(async () => new Response(null, { status: 302, headers: { location } }));
}

describe('lookupNewestRelease', () => {
  it('reads the newest release from the redirect of the releases/latest page', async () => {
    const fetch = redirectTo('https://github.com/bergie81/liedmotif/releases/tag/v0.3.0');

    expect(await lookupNewestRelease(fetch)).toEqual({ ok: true, version: '0.3.0' });
  });

  it('asks only for the public releases/latest page, with nothing about the Instance', async () => {
    const fetch = redirectTo('https://github.com/bergie81/liedmotif/releases/tag/v0.3.0');

    await lookupNewestRelease(fetch);

    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(LATEST);
    expect(init.method).toBe('HEAD');
    expect(init.headers).toBeUndefined();
    expect(init.body).toBeUndefined();
  });

  it('fails when the repository has no release yet', async () => {
    // GitHub then sends releases/latest to the plain releases list.
    const fetch = redirectTo('https://github.com/bergie81/liedmotif/releases');
    expect(await lookupNewestRelease(fetch)).toEqual({ ok: false });
  });

  it('fails when GitHub answers without a redirect', async () => {
    const fetch = vi.fn(async () => new Response('Not Found', { status: 404 }));
    expect(await lookupNewestRelease(fetch)).toEqual({ ok: false });
  });

  it('fails on a network error', async () => {
    const fetch = vi.fn(async () => {
      throw new TypeError('fetch failed');
    });
    expect(await lookupNewestRelease(fetch)).toEqual({ ok: false });
  });

  it('never returns a prerelease or a tag that is not a version', async () => {
    for (const tag of ['v1.0.0-rc.1', 'nightly']) {
      const fetch = redirectTo(`https://github.com/bergie81/liedmotif/releases/tag/${tag}`);
      expect(await lookupNewestRelease(fetch), tag).toEqual({ ok: false });
    }
  });

  it('fails on a redirect to any other address', async () => {
    for (const location of [
      'https://example.com/bergie81/liedmotif/releases/tag/v9.9.9',
      'http://github.com/bergie81/liedmotif/releases/tag/v9.9.9',
      'https://github.com/someone-else/liedmotif/releases/tag/v9.9.9',
      'https://github.com/bergie81/liedmotif/releases/tag/',
      'https://github.com/bergie81/liedmotif/releases/tag/v1.0.0/extra',
    ]) {
      expect(await lookupNewestRelease(redirectTo(location)), location).toEqual({ ok: false });
    }
  });
});

describe('releaseNotesUrl', () => {
  it('is the release page of that version', () => {
    expect(releaseNotesUrl('0.3.0')).toBe(
      'https://github.com/bergie81/liedmotif/releases/tag/v0.3.0',
    );
  });
});
