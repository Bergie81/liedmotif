// The Player's two questions about a connection it may lose with the screen
// off: is the server itself out of reach now, and when may it be back. The
// answers come from the app-wide online state and its health endpoint.

import { apiFetch } from '@/lib/http/api-fetch';
import { onConnectionRegained } from '@/lib/offline/device-offline';
import { isOnline, SERVER_PROBE_URL } from '@/lib/online-state';

// How often a Track waiting for the connection tries again on its own.
const CONNECTION_RETRY_MS = 15_000;

/** Whether this tab has lost the server itself, not just one Track's audio:
 *  offline already, or a probe that gets no answer at all. */
export async function connectionGone(): Promise<boolean> {
  if (!isOnline()) return true;
  const probe = await apiFetch(SERVER_PROBE_URL, { cache: 'no-store' });
  return !probe.ok && probe.status === 0;
}

/** Calls back at each moment the connection may be back: the online state
 *  turning online, the page becoming visible, and a slow timer (Chrome
 *  throttles a hidden page's timers, so it is only the backstop for a missed
 *  online event). Returns the cleanup. */
export function onConnectionMayBeBack(listener: () => void): () => void {
  const onVisible = () => {
    if (document.visibilityState === 'visible') listener();
  };
  const stopOnline = onConnectionRegained(listener);
  document.addEventListener('visibilitychange', onVisible);
  const timer = setInterval(listener, CONNECTION_RETRY_MS);
  return () => {
    stopOnline();
    document.removeEventListener('visibilitychange', onVisible);
    clearInterval(timer);
  };
}
