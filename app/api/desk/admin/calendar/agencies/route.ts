import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { deskAccessResponse } from '@/lib/desk/access';
import { deskAdminRequest } from '@/lib/desk/admin-api';
import { listAgencyCalendars } from '@/lib/desk/agency-calendar-admin';

/** Module 64: the agencies and the calendar each one's requests run on. */
export async function GET(request: NextRequest) {
  try {
    const { scope } = await deskAdminRequest(prisma, request, ['settings.operations']);
    return NextResponse.json(await listAgencyCalendars(prisma, scope));
  } catch (err) {
    return deskAccessResponse(err);
  }
}
