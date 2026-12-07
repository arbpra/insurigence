import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { deskAccessResponse } from '@/lib/desk/access';
import { deskUserRequest } from '@/lib/desk/admin-api';
import { markInboxRead } from '@/lib/desk/inbox';

/** Module 61: body { ids } or { all: true }. Marks the signed-in person's own notifications read. */
export async function POST(request: NextRequest) {
  try {
    const { scope } = await deskUserRequest(prisma, request);
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object') return NextResponse.json({ error: 'Invalid request.' }, { status: 400 });
    return NextResponse.json(await markInboxRead(prisma, scope, body));
  } catch (err) {
    return deskAccessResponse(err);
  }
}
