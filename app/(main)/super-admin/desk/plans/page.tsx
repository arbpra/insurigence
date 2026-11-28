import { deskPageAccess } from '@/components/desk/DeskAreaLayout';
import { PlanManager } from '@/components/desk/admin/PlanManager';

export default async function Page() {
  if (!(await deskPageAccess('ADMIN', '/super-admin/desk/plans'))) return null;
  return <PlanManager />;
}
