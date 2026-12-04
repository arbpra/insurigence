import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { deskAccessResponse, DeskAccessError } from '@/lib/desk/access';
import { deskUserRequest } from '@/lib/desk/admin-api';
import { actOnCharge, getTaskCharge } from '@/lib/desk/charge-approval';

type Context = { params: Promise<{ id: string }> };

/** Module 58: the request's charge and its review; amounts only with prices. */
export async function GET(request: NextRequest, { params }: Context) {
  try {
    const { id } = await params;
    const { scope, ctx } = await deskUserRequest(prisma, request);
    return NextResponse.json(await getTaskCharge(prisma, scope, id, ctx));
  } catch (err) {
    return deskAccessResponse(err);
  }
}

/** Body: { action: 'FLAG' | 'VERIFY' | 'REVIEW' | 'APPROVE' | 'WAIVE', note?, cents? }. Logged. */
export async function POST(request: NextRequest, { params }: Context) {
  try {
    const { id } = await params;
    const { scope, ctx } = await deskUserRequest(prisma, request);
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new DeskAccessError(400, 'Invalid request.');
    return NextResponse.json(await actOnCharge(prisma, scope, id, body as Record<string, unknown>, ctx));
  } catch (err) {
    return deskAccessResponse(err);
  }
}
