import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { deskAccessResponse } from '@/lib/desk/access';
import { deskUserRequest } from '@/lib/desk/admin-api';
import { getPreferences, setPreference } from '@/lib/desk/inbox';

/** Module 61: how each kind of notification reaches the signed-in person. */
export async function GET(request: NextRequest) {
  try {
    const { scope } = await deskUserRequest(prisma, request);
    return NextResponse.json(await getPreferences(prisma, scope));
  } catch (err) {
    return deskAccessResponse(err);
  }
}

/** Body { event, email, inApp }: their own choice for one kind. Mandatory kinds are refused. */
export async function PUT(request: NextRequest) {
  try {
    const { scope, ctx } = await deskUserRequest(prisma, request);
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object') return NextResponse.json({ error: 'Invalid request.' }, { status: 400 });
    return NextResponse.json(await setPreference(prisma, scope, body, ctx));
  } catch (err) {
    return deskAccessResponse(err);
  }
}
