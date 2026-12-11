import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { deskAccessResponse } from '@/lib/desk/access';
import { deskUserRequest } from '@/lib/desk/admin-api';
import { restoreTaskDocument } from '@/lib/desk/task-documents';

type Context = { params: Promise<{ id: string }> };

/** Module 65: brings a removed document back, within the retention period. */
export async function POST(request: NextRequest, { params }: Context) {
  try {
    const { id } = await params;
    const { scope, ctx } = await deskUserRequest(prisma, request);
    return NextResponse.json(await restoreTaskDocument(prisma, scope, id, ctx));
  } catch (err) {
    return deskAccessResponse(err);
  }
}
