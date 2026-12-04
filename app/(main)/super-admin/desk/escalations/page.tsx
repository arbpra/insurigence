import { deskPageAccess } from '@/components/desk/DeskAreaLayout';
import { EscalationEditor } from '@/components/desk/admin/EscalationEditor';

export default async function Page() {
  if (!(await deskPageAccess('ADMIN', '/super-admin/desk/escalations'))) return null;
  return <EscalationEditor />;
}
