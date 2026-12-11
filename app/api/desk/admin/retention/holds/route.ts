import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { deskAccessResponse, DeskAccessError } from '@/lib/desk/access';
import { deskAdminRequest } from '@/lib/desk/admin-api';
import { getRetentionPage, placeLegalHold } from '@/lib/desk/retention-admin';

/** Module 66: places a legal hold. Body: { agencyId, reference?, reason } */
export async function POST(request: NextRequest) {
  try {
    const { scope, ctx } = await deskAdminRequest(prisma, request, ['settings.operations']);
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new DeskAccessError(400, 'Invalid request.');
    const hold = await placeLegalHold(prisma, scope, body, ctx);
    return NextResponse.json({ ...hold, setup: await getRetentionPage(prisma, scope) }, { status: 201 });
  } catch (err) {
    return deskAccessResponse(err);
  }
}
