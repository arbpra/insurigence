import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { deskAccessResponse } from '@/lib/desk/access';
import { deskAdminRequest } from '@/lib/desk/admin-api';
import { adjustCredits } from '@/lib/desk/credit-admin';

type Context = { params: Promise<{ agencyId: string }> };

/** Module 56: add or remove an agency's remarketing credits, with a reason. `credits.adjust` only; logged. */
export async function POST(request: NextRequest, { params }: Context) {
  try {
    const { agencyId } = await params;
    const { scope, ctx } = await deskAdminRequest(prisma, request, ['credits.adjust'], agencyId, { everyAgency: true });
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object' || Array.isArray(body)) return NextResponse.json({ error: 'Send the credits and a reason.' }, { status: 400 });
    return NextResponse.json(await adjustCredits(prisma, scope, agencyId, body as Record<string, unknown>, ctx));
  } catch (err) {
    return deskAccessResponse(err);
  }
}
