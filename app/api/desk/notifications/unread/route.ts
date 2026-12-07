import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { deskAccessResponse } from '@/lib/desk/access';
import { deskUserRequest } from '@/lib/desk/admin-api';
import { unreadCount } from '@/lib/desk/inbox';

/** Module 61: how many unread notifications the signed-in person has (the bell's count). */
export async function GET(request: NextRequest) {
  try {
    const { scope } = await deskUserRequest(prisma, request);
    return NextResponse.json({ unread: await unreadCount(prisma, scope) });
  } catch (err) {
    return deskAccessResponse(err);
  }
}
