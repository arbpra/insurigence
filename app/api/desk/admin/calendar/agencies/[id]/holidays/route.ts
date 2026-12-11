import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { deskAccessResponse, DeskAccessError } from '@/lib/desk/access';
import { deskAdminRequest } from '@/lib/desk/admin-api';
import { addAgencyHoliday, removeAgencyHoliday } from '@/lib/desk/agency-calendar-admin';

type Context = { params: Promise<{ id: string }> };

/** Body: { date: 'YYYY-MM-DD', name } */
export async function POST(request: NextRequest, { params }: Context) {
  try {
    const { id } = await params;
    const { scope, ctx } = await deskAdminRequest(prisma, request, ['settings.operations'], id);
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new DeskAccessError(400, 'Invalid request.');
    return NextResponse.json(await addAgencyHoliday(prisma, scope, id, body, ctx), { status: 201 });
  } catch (err) {
    return deskAccessResponse(err);
  }
}

/** ?holidayId= */
export async function DELETE(request: NextRequest, { params }: Context) {
  try {
    const { id } = await params;
    const { scope, ctx } = await deskAdminRequest(prisma, request, ['settings.operations'], id);
    await removeAgencyHoliday(prisma, scope, id, request.nextUrl.searchParams.get('holidayId'), ctx);
    return NextResponse.json({ success: true });
  } catch (err) {
    return deskAccessResponse(err);
  }
}
