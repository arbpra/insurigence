import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { deskAccessResponse, DeskAccessError } from '@/lib/desk/access';
import { deskAdminRequest } from '@/lib/desk/admin-api';
import { getRetentionSetup, saveRetention } from '@/lib/desk/retention';

/** Module 65: how long unfinished imports and removed documents are kept. */
export async function GET(request: NextRequest) {
  try {
    const { scope } = await deskAdminRequest(prisma, request, ['settings.operations']);
    return NextResponse.json(await getRetentionSetup(prisma, scope));
  } catch (err) {
    return deskAccessResponse(err);
  }
}

/** Body: { version?, importDraftDays, removedDocumentDays } */
export async function PUT(request: NextRequest) {
  try {
    const { scope, ctx } = await deskAdminRequest(prisma, request, ['settings.operations']);
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new DeskAccessError(400, 'Invalid request.');
    const changed = await saveRetention(prisma, scope, body, ctx);
    return NextResponse.json({ changed, setup: await getRetentionSetup(prisma, scope) });
  } catch (err) {
    return deskAccessResponse(err);
  }
}
