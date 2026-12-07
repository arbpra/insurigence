import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { deskAccessResponse } from '@/lib/desk/access';
import { deskUserRequest } from '@/lib/desk/admin-api';
import { listInbox } from '@/lib/desk/inbox';

/** Module 61: the signed-in person's own notifications, newest first. `?before=<id>` for the next page, `?unread=1` for unread only. */
export async function GET(request: NextRequest) {
  try {
    const { scope } = await deskUserRequest(prisma, request);
    const params = request.nextUrl.searchParams;
    return NextResponse.json(await listInbox(prisma, scope, { before: params.get('before'), unread: params.get('unread') === '1' }));
  } catch (err) {
    return deskAccessResponse(err);
  }
}
