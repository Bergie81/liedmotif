// Admin-only: Check now. Asks GitHub for the newest release, stores the answer
// and replies at once with the overview. A failed lookup keeps the last good
// answer and records only the failure time, so the reply's `checkFailed` says
// whether this check reached GitHub.

import { NextResponse } from 'next/server';
import { apiOk, requireAdminOwnerId } from '@/lib/http/api-response';
import { checkForUpdateNow } from '@/lib/admin/updates';
import { getDb } from '@/lib/db';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const admin = await requireAdminOwnerId(request);
  if (admin instanceof NextResponse) return admin;
  return apiOk(await checkForUpdateNow(getDb()));
}
