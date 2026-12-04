import { deskPageAccess } from '@/components/desk/DeskAreaLayout';
import { DocumentCategoryEditor } from '@/components/desk/admin/DocumentCategoryEditor';

export default async function Page() {
  if (!(await deskPageAccess('ADMIN', '/super-admin/desk/document-categories'))) return null;
  return <DocumentCategoryEditor />;
}
