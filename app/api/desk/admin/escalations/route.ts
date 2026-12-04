import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { deskAccessResponse, DeskAccessError } from '@/lib/desk/access';
import { deskAdminRequest } from '@/lib/desk/admin-api';
import { getEscalationSetup, removeEscalationStep, saveEscalationStep } from '@/lib/desk/escalation-admin';

const body = async (request: NextRequest) => {
  const data = await request.json().catch(() => null);
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new DeskAccessError(400, 'Invalid request.');
  return data as Record<string, unknown>;
};

/** Module 60: the escalation ladders. */
export async function GET(request: NextRequest) {
  try {
    const { scope } = await deskAdminRequest(prisma, request, ['settings.operations']);
    return NextResponse.json(await getEscalationSetup(prisma, scope));
  } catch (err) {
    return deskAccessResponse(err);
  }
}

/** Body: { ladder, minutes, recipients, escalates } adds a step; with { id } it edits one. */
export async function POST(request: NextRequest) {
  try {
    const { scope, ctx } = await deskAdminRequest(prisma, request, ['settings.operations']);
    return NextResponse.json(await saveEscalationStep(prisma, scope, await body(request), ctx));
  } catch (err) {
    return deskAccessResponse(err);
  }
}

/** Body: { id } removes a step. */
export async function DELETE(request: NextRequest) {
  try {
    const { scope, ctx } = await deskAdminRequest(prisma, request, ['settings.operations']);
    await removeEscalationStep(prisma, scope, (await body(request)).id, ctx);
    return NextResponse.json({ success: true });
  } catch (err) {
    return deskAccessResponse(err);
  }
}
