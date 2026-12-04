import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { deskAccessResponse } from '@/lib/desk/access';
import { deskUserRequest } from '@/lib/desk/admin-api';
import { listCharges } from '@/lib/desk/charge-approval';

/** Module 58: charges to review and decide. ?tab=PENDING|FLAGGED|APPROVED|WAIVED&period=YYYY-MM */
export async function GET(request: NextRequest) {
  try {
    const { scope, ctx } = await deskUserRequest(prisma, request);
    const q = request.nextUrl.searchParams;
    return NextResponse.json(await listCharges(prisma, scope, { tab: q.get('tab'), period: q.get('period') }, ctx));
  } catch (err) {
    return deskAccessResponse(err);
  }
}
