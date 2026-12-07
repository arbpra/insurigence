import { deskPageAccess } from '@/components/desk/DeskAreaLayout';
import { Notifications } from '@/components/desk/notifications/Notifications';

/** Module 61: the staff user's notifications and their preferences. The API lists only their own. */
export default async function Page() {
  const access = await deskPageAccess('OPS', '/desk-ops/notifications');
  if (!access) return null;
  return <Notifications />;
}
