// Admin-only: Settings → Updates. The Instance's version is upkeep detail, so a
// Member gets the same 401 as a signed-out caller.

import { NextResponse } from 'next/server';
import { setUpdatePreference } from '@liedmotif/db';
import { updatePreferenceInputSchema } from '@liedmotif/shared';
import { apiOk, parseJsonBody, requireAdminOwnerId } from '@/lib/http/api-response';
import { readUpdatesOverview } from '@/lib/admin/updates';
import { getDb } from '@/lib/db';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const admin = await requireAdminOwnerId(request);
  if (admin instanceof NextResponse) return admin;
  return apiOk(await readUpdatesOverview(getDb()));
}

/** The update preference: Off or Notify me. */
export async function PUT(request: Request) {
  const admin = await requireAdminOwnerId(request);
  if (admin instanceof NextResponse) return admin;

  const input = await parseJsonBody(
    request,
    updatePreferenceInputSchema,
    'Invalid update preference.',
  );
  if (input instanceof NextResponse) return input;

  const db = getDb();
  await setUpdatePreference(db, input.preference);
  return apiOk(await readUpdatesOverview(db));
}
