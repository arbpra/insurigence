import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { deskAccessResponse, DeskAccessError } from '@/lib/desk/access';
import { deskAdminRequest } from '@/lib/desk/admin-api';
import { createPlan, getPlans } from '@/lib/desk/plan-admin';

/** Module 54: the plan catalogue. Seeing it needs prices or plan management; changing it needs both. */
export async function GET(request: NextRequest) {
  try {
    const { scope } = await deskAdminRequest(prisma, request, ['plans.manage', 'billing.prices']);
    return NextResponse.json(await getPlans(prisma, scope));
  } catch (err) {
    return deskAccessResponse(err);
  }
}

/** Body: { code, name, monthlyPriceCents, priceIsStartingAt?, managedAccounts?, allowances?, monthlyCredits?, maxCreditBalance?, implementationFeeCents?, isActive?, sortOrder? } */
export async function POST(request: NextRequest) {
  try {
    const { scope, ctx } = await deskAdminRequest(prisma, request, ['plans.manage', 'billing.prices']);
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new DeskAccessError(400, 'Invalid request.');
    const result = await createPlan(prisma, scope, body, ctx);
    return NextResponse.json({ ...result, setup: await getPlans(prisma, scope) }, { status: 201 });
  } catch (err) {
    return deskAccessResponse(err);
  }
}
