import { Suspense } from 'react';
import { deskPageAccess } from '@/components/desk/DeskAreaLayout';
import { ChargesView } from '@/components/desk/charges/ChargesView';

/** Module 58: those who review or decide charges, and Pod Leaders (the navigation's rule); the API checks again. */
export default async function Page() {
  const access = await deskPageAccess('OPS', '/desk-ops/charges');
  if (!access) return null;
  return (
    <Suspense fallback={<p className="text-sm text-slate-500">Loading…</p>}>
      <ChargesView />
    </Suspense>
  );
}
