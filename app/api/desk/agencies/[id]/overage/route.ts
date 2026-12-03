import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { deskAccessResponse, DeskAccessError } from '@/lib/desk/access';
import { deskUserRequest } from '@/lib/desk/admin-api';
import { getOverageSettings, updateOverageSettings } from '@/lib/desk/overage-authorisation';

type Context = { params: Promise<{ id: string }> };

/** Module 57: the agency's overage authorisation settings. Its Owner / Admin, and Desk staff who oversee or manage it. */
export async function GET(request: NextRequest, { params }: Context) {
  try {
    const { id } = await params;
    const { scope, ctx } = await deskUserRequest(prisma, request);
    return NextResponse.json(await getOverageSettings(prisma, scope, id, new Date(), ctx));
  } catch (err) {
    return deskAccessResponse(err);
  }
}

/** Body: { requireApproval, autoStandard, perRequestLimitCents, monthlyLimitCents, authoriserIds, version }. Its Owner / Admin, or `agencies.setup`. */
export async function PUT(request: NextRequest, { params }: Context) {
  try {
    const { id } = await params;
    const { scope, ctx } = await deskUserRequest(prisma, request);
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new DeskAccessError(400, 'Invalid request.');
    return NextResponse.json(await updateOverageSettings(prisma, scope, id, body, ctx));
  } catch (err) {
    return deskAccessResponse(err);
  }
}
