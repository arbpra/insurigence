import { deskPageAccess } from '@/components/desk/DeskAreaLayout';
import { PlanManager } from '@/components/desk/admin/PlanManager';
import { PriceManager } from '@/components/desk/admin/PriceManager';

export default async function Page() {
  if (!(await deskPageAccess('ADMIN', '/super-admin/desk/plans'))) return null;
  return (
    <>
      <PlanManager />
      {/* Module 55: shown only to positions that see prices. */}
      <PriceManager />
    </>
  );
}
