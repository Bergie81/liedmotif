// "What is the newest Liedmotif release?", answered the way the installer's
// version lookup answers it (`resolve_version` in `docker/install.sh`): GitHub
// redirects the repository's public `releases/latest` page to the newest
// finished release's tag. No token and no rate-limited API, and prereleases are
// never the target of that redirect. The request is a bare HEAD: it carries
// nothing about the Instance.

/** The repository the installer and the Compose images name. */
export const LIEDMOTIF_REPOSITORY = 'bergie81/liedmotif';

const RELEASES_URL = `https://github.com/${LIEDMOTIF_REPOSITORY}/releases`;
const LATEST_URL = `${RELEASES_URL}/latest`;
const TAG_PREFIX = `${RELEASES_URL}/tag/`;
const RELEASE_TAG = /^v?(\d+\.\d+\.\d+)$/;
const LOOKUP_TIMEOUT_MS = 10_000;

export type ReleaseLookup = { ok: true; version: string } | { ok: false };

/** Never throws: no release, a network error or an unexpected address is `{ ok: false }`. */
export async function lookupNewestRelease(fetchImpl: typeof fetch = fetch): Promise<ReleaseLookup> {
  let target: string;
  try {
    const response = await fetchImpl(LATEST_URL, {
      method: 'HEAD',
      redirect: 'manual',
      signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS),
    });
    const location = response.headers.get('location');
    if (!location) return { ok: false };
    target = new URL(location, LATEST_URL).href;
  } catch {
    return { ok: false };
  }
  if (!target.startsWith(TAG_PREFIX)) return { ok: false };
  const match = RELEASE_TAG.exec(target.slice(TAG_PREFIX.length));
  return match ? { ok: true, version: match[1]! } : { ok: false };
}

/** The release page, with its notes, of a version the lookup returned. */
export function releaseNotesUrl(version: string): string {
  return `${TAG_PREFIX}v${version}`;
}
