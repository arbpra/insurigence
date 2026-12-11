import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { deskAccessResponse, DeskAccessError } from '@/lib/desk/access';
import { deskAdminRequest } from '@/lib/desk/admin-api';
import { getRetentionPage, liftLegalHold } from '@/lib/desk/retention-admin';

type Context = { params: Promise<{ id: string }> };

/** Module 66: lifts a legal hold. Body: { note } */
export async function DELETE(request: NextRequest, { params }: Context) {
  try {
    const { id } = await params;
    const { scope, ctx } = await deskAdminRequest(prisma, request, ['settings.operations']);
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new DeskAccessError(400, 'Invalid request.');
    await liftLegalHold(prisma, scope, id, body, ctx);
    return NextResponse.json({ lifted: true, setup: await getRetentionPage(prisma, scope) });
  } catch (err) {
    return deskAccessResponse(err);
  }
}
