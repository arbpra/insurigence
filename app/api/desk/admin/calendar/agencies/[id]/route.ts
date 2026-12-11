import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { deskAccessResponse, DeskAccessError } from '@/lib/desk/access';
import { deskAdminRequest } from '@/lib/desk/admin-api';
import { getAgencyCalendar, saveAgencyCalendar } from '@/lib/desk/agency-calendar-admin';

type Context = { params: Promise<{ id: string }> };

export async function GET(request: NextRequest, { params }: Context) {
  try {
    const { id } = await params;
    const { scope } = await deskAdminRequest(prisma, request, ['settings.operations'], id);
    return NextResponse.json(await getAgencyCalendar(prisma, scope, id));
  } catch (err) {
    return deskAccessResponse(err);
  }
}

/** Body: { version, own, timeZone?, workDays?, dayStartMinute?, dayEndMinute?, useDeskHolidays } */
export async function PUT(request: NextRequest, { params }: Context) {
  try {
    const { id } = await params;
    const { scope, ctx } = await deskAdminRequest(prisma, request, ['settings.operations'], id);
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new DeskAccessError(400, 'Invalid request.');
    const changed = await saveAgencyCalendar(prisma, scope, id, body, ctx);
    return NextResponse.json({ changed, setup: await getAgencyCalendar(prisma, scope, id) });
  } catch (err) {
    return deskAccessResponse(err);
  }
}
