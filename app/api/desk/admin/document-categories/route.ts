import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { deskAccessResponse, DeskAccessError } from '@/lib/desk/access';
import { deskAdminRequest } from '@/lib/desk/admin-api';
import { getCategorySetup, saveDocumentCategory, setDocumentCategoryActive } from '@/lib/desk/document-categories';

const body = async (request: NextRequest) => {
  const data = await request.json().catch(() => null);
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new DeskAccessError(400, 'Invalid request.');
  return data as Record<string, unknown>;
};

export async function GET(request: NextRequest) {
  try {
    const { scope } = await deskAdminRequest(prisma, request, ['documents.grant']);
    return NextResponse.json(await getCategorySetup(prisma, scope));
  } catch (err) {
    return deskAccessResponse(err);
  }
}

/** Body: { name, description, sensitivity, sortOrder? } adds a category; with { id } it edits one. */
export async function POST(request: NextRequest) {
  try {
    const { scope, ctx } = await deskAdminRequest(prisma, request, ['documents.grant']);
    return NextResponse.json(await saveDocumentCategory(prisma, scope, await body(request), ctx));
  } catch (err) {
    return deskAccessResponse(err);
  }
}

/** Body: { id, isActive } switches a category off or on. */
export async function PATCH(request: NextRequest) {
  try {
    const { scope, ctx } = await deskAdminRequest(prisma, request, ['documents.grant']);
    const { id, isActive } = await body(request);
    await setDocumentCategoryActive(prisma, scope, id, isActive, ctx);
    return NextResponse.json({ success: true });
  } catch (err) {
    return deskAccessResponse(err);
  }
}
