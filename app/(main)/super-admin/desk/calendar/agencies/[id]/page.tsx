import { deskPageAccess } from '@/components/desk/DeskAreaLayout';
import { AgencyCalendarEditor } from '@/components/desk/admin/AgencyCalendarEditor';

/** Module 64: one agency's business calendar. Reached from the Business calendar page. */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  if (!(await deskPageAccess('ADMIN', '/super-admin/desk/calendar'))) return null;
  const { id } = await params;
  return <AgencyCalendarEditor agencyId={id} />;
}
