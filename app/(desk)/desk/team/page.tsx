import { deskPageAccess } from '@/components/desk/DeskAreaLayout';
import { TeamList } from '@/components/desk/team/TeamList';
import { OverageSettingsPanel } from '@/components/desk/agencies/OverageSettingsPanel';

export default async function Page() {
  const access = await deskPageAccess('AGENCY', '/desk/team');
  if (!access) return null;
  return (
    <>
      <TeamList />
      {/* Module 57: the agency's overage authorisation, for its Owner / Admin. */}
      {access.scope.kind === 'AGENCY' && (
        <div className="mt-6"><OverageSettingsPanel agencyId={access.scope.agencyId} audience="agency" /></div>
      )}
    </>
  );
}
