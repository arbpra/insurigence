import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { deskAccessResponse, DeskAccessError } from '@/lib/desk/access';
import { deskAdminRequest } from '@/lib/desk/admin-api';
import { getRetentionPage, removeAgencyRetention, saveAgencyRetention } from '@/lib/desk/retention-admin';

type Context = { params: Promise<{ agencyId: string }> };

/**
 * Module 66: an agency's own retention periods.
 * Body: { version?, note?, importDraftDays?, removedDocumentDays?, taskHistoryYears?, auditLogYears?, importHistoryYears? }
 * (a field null or left out follows the Desk's).
 */
export async function PUT(request: NextRequest, { params }: Context) {
  try {
    const { agencyId } = await params;
    const { scope, ctx } = await deskAdminRequest(prisma, request, ['settings.operations']);
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new DeskAccessError(400, 'Invalid request.');
    const changed = await saveAgencyRetention(prisma, scope, agencyId, body, ctx);
    return NextResponse.json({ changed, setup: await getRetentionPage(prisma, scope) });
  } catch (err) {
    return deskAccessResponse(err);
  }
}

/** Puts the agency back on the Desk's periods. */
export async function DELETE(request: NextRequest, { params }: Context) {
  try {
    const { agencyId } = await params;
    const { scope, ctx } = await deskAdminRequest(prisma, request, ['settings.operations']);
    const changed = await removeAgencyRetention(prisma, scope, agencyId, ctx);
    return NextResponse.json({ changed, setup: await getRetentionPage(prisma, scope) });
  } catch (err) {
    return deskAccessResponse(err);
  }
}
