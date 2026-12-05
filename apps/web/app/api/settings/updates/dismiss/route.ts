// Admin-only: close the Update notice for one release. Stored server-side, so
// it stays closed on every device; a newer release shows it again.

import { NextResponse } from 'next/server';
import { updateDismissInputSchema } from '@liedmotif/shared';
import { apiOk, parseJsonBody, requireAdminOwnerId } from '@/lib/http/api-response';
import { dismissUpdateNoticeFor } from '@/lib/admin/updates';
import { getDb } from '@/lib/db';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const admin = await requireAdminOwnerId(request);
  if (admin instanceof NextResponse) return admin;

  const input = await parseJsonBody(request, updateDismissInputSchema, 'Invalid version.');
  if (input instanceof NextResponse) return input;

  return apiOk(await dismissUpdateNoticeFor(getDb(), input.version));
}
