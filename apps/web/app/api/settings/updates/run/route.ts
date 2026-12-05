// Admin-only: Update now. Records the update request in `app_settings`; the
// Update helper on the host picks it up within a minute, makes a Backup and
// installs the newest release. The request holds only its time.

import { NextResponse } from 'next/server';
import { apiError, apiOk, requireAdminOwnerId } from '@/lib/http/api-response';
import { requestUpdateNow } from '@/lib/admin/updates';
import { getDb } from '@/lib/db';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const admin = await requireAdminOwnerId(request);
  if (admin instanceof NextResponse) return admin;

  const { requested, overview } = await requestUpdateNow(getDb());
  if (!requested) {
    return overview.offer.running
      ? apiError('conflict', 'An update is already running.', { retryable: true })
      : apiError('conflict', 'Update Now is not available right now.');
  }
  return apiOk(overview);
}
