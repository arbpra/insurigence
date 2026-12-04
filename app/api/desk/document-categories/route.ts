import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { deskAccessResponse } from '@/lib/desk/access';
import { deskUserRequest } from '@/lib/desk/admin-api';
import { documentCategoryChoices } from '@/lib/desk/document-categories';

/** Module 59: the document categories offered when attaching a file, with the sensitivity each suggests. */
export async function GET(request: NextRequest) {
  try {
    await deskUserRequest(prisma, request);
    return NextResponse.json({ categories: await documentCategoryChoices(prisma) });
  } catch (err) {
    return deskAccessResponse(err);
  }
}
