'use client';

// The Update notice: the Admin's one inline banner on the start screen while a
// newer release is out. It is a state, so it stays until the Admin closes it;
// closing stores the version server-side, so it stays closed on every device
// until an even newer release is out.

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { CircleArrowUp, X } from 'lucide-react';
import type { UpdatesOverview } from '@liedmotif/shared';
import { apiFetchJson } from '@/lib/http/api-fetch';
import { toast } from '@/lib/toast';

export function UpdateNotice({ version }: { version: string }) {
  const router = useRouter();
  const [closed, setClosed] = useState(false);
  if (closed) return null;

  async function close() {
    setClosed(true);
    const result = await apiFetchJson<UpdatesOverview>('/api/settings/updates/dismiss', 'POST', {
      version,
    });
    if (!result.ok) {
      setClosed(false);
      toast.error(result.message, { key: 'update-notice' });
      return;
    }
    // A cached start screen replayed on back-navigation would show it again.
    router.refresh();
  }

  return (
    <div
      role="status"
      className="mb-6 flex items-center gap-3 rounded-card border border-lamp/35 bg-lamp/[0.06] p-3 text-[13.5px]"
    >
      <CircleArrowUp className="h-[18px] w-[18px] shrink-0 text-lamp" aria-hidden />
      <p className="min-w-0 flex-1">
        Liedmotif {version} is available.{' '}
        <Link href="/settings/updates" className="font-semibold text-lamp hover:underline">
          See Updates
        </Link>
      </p>
      <button
        type="button"
        onClick={() => void close()}
        aria-label="Close the update notice"
        className="grid h-8 w-8 shrink-0 place-items-center rounded-[9px] text-muted hover:bg-[var(--control-bg-hover)] hover:text-paper"
      >
        <X className="h-4 w-4" aria-hidden />
      </button>
    </div>
  );
}
