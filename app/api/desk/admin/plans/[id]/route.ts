import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { deskAccessResponse, DeskAccessError } from '@/lib/desk/access';
import { deskAdminRequest } from '@/lib/desk/admin-api';
import { getPlans, updatePlan } from '@/lib/desk/plan-admin';

/** Body: { version, …the fields to change }. See updatePlan. */
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const { scope, ctx } = await deskAdminRequest(prisma, request, ['plans.manage', 'billing.prices']);
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new DeskAccessError(400, 'Invalid request.');
    const result = await updatePlan(prisma, scope, id, body, ctx);
    return NextResponse.json({ ...result, setup: await getPlans(prisma, scope) });
  } catch (err) {
    return deskAccessResponse(err);
  }
}
