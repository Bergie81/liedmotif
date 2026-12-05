// Admin-only: Check now. Asks GitHub for the newest release, stores the answer
// and replies at once. A failed lookup keeps the last good answer and records
// only the failure time.

import { NextResponse } from 'next/server';
import { apiError, apiOk, requireAdminOwnerId } from '@/lib/http/api-response';
import { checkForUpdateNow } from '@/lib/admin/updates';
import { getDb } from '@/lib/db';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const admin = await requireAdminOwnerId(request);
  if (admin instanceof NextResponse) return admin;

  const { ok, overview } = await checkForUpdateNow(getDb());
  if (!ok) {
    return apiError('provider_error', 'Could not reach GitHub. Try again later.', {
      retryable: true,
    });
  }
  return apiOk(overview);
}
