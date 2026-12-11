import { deskPageAccess } from '@/components/desk/DeskAreaLayout';
import { RetentionEditor } from '@/components/desk/admin/RetentionEditor';

export default async function Page() {
  if (!(await deskPageAccess('ADMIN', '/super-admin/desk/retention'))) return null;
  return <RetentionEditor />;
}
