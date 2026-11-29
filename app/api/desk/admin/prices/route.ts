import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { deskAccessResponse, DeskAccessError } from '@/lib/desk/access';
import { deskAdminRequest } from '@/lib/desk/admin-api';
import { createPrice, getPrices } from '@/lib/desk/price-admin';

/** Module 55: the overage price list. Seeing it needs prices; changing it needs plan management too. */
export async function GET(request: NextRequest) {
  try {
    const { scope } = await deskAdminRequest(prisma, request, ['billing.prices']);
    return NextResponse.json(await getPrices(prisma, scope));
  } catch (err) {
    return deskAccessResponse(err);
  }
}

/** Body: { code, name, taskTypes, basis, lowCents?, highCents?, lowIsFrom?, highIsFrom?, rushPercent?, isActive?, sortOrder?, planPrices? } */
export async function POST(request: NextRequest) {
  try {
    const { scope, ctx } = await deskAdminRequest(prisma, request, ['billing.prices']);
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new DeskAccessError(400, 'Invalid request.');
    const result = await createPrice(prisma, scope, body, ctx);
    return NextResponse.json({ ...result, list: await getPrices(prisma, scope) }, { status: 201 });
  } catch (err) {
    return deskAccessResponse(err);
  }
}
