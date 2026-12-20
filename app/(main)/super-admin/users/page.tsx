'use client';

import { useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { useAdminAuth } from '../layout';
import { USER_ROLES, ROLE_LABELS, isAgencyRole, type Role } from '@/lib/roles';
import { Users, Plus, Building2, Shield, ChevronRight, KeyRound } from 'lucide-react';
import {
  Button, EmptyState, Field, Input, Modal, SearchInput, Select, TableSkeleton,
  badgeClass, cn, dotClass, field, surface, table, text, type Tone,
} from '@/components/ui';

interface User {
  id: string;
  email: string | null;
  firstName: string | null;
  lastName: string | null;
  role: Role;
  isActive: boolean;
  lastLoginAt: string | null;
  lastActivityAt: string | null;
  createdAt: string;
  agency: { id: string; name: string } | null;
  _count: { leads: number };
}

interface Agency {
  id: string;
  name: string;
}

interface Stats {
  totalUsers: number;
  activeUsers: number;
  superAdmins: number;
  admins: number;
  agents: number;
}

const roleLabels: Record<string, string> = ROLE_LABELS;

const roleTones: Record<string, Tone> = {
  SUPER_ADMIN: 'violet',
  ADMIN: 'blue',
  AGENT: 'neutral',
  CSR: 'sky',
  DESK_ADMIN: 'navy',
  ACCOUNT_MANAGER: 'green',
  DESK_VA: 'amber',
};

/** "AB" from a name, or the first letter of the email. */
function initialsOf(u: { firstName: string | null; lastName: string | null; email: string | null }) {
  const i = `${u.firstName?.[0] ?? ''}${u.lastName?.[0] ?? ''}`.toUpperCase();
  return i || (u.email?.[0] ?? '?').toUpperCase();
}

export default function UsersPage() {
  const searchParams = useSearchParams();
  const showCreate = searchParams.get('create') === 'true';
  const { authFetch } = useAdminAuth();
  
  const [users, setUsers] = useState<User[]>([]);
  const [agencies, setAgencies] = useState<Agency[]>([]);
  const [stats, setStats] = useState<Stats | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [roleFilter, setRoleFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [agencyFilter, setAgencyFilter] = useState('');
  
  const [showCreateModal, setShowCreateModal] = useState(showCreate);
  const [isCreating, setIsCreating] = useState(false);
  const [createError, setCreateError] = useState('');
  const [createdUserInfo, setCreatedUserInfo] = useState<{ email: string; tempPassword: string } | null>(null);
  const [newUser, setNewUser] = useState({
    email: '',
    firstName: '',
    lastName: '',
    role: 'AGENT' as Role,
    agencyId: '',
  });

  const fetchUsers = async () => {
    try {
      const params = new URLSearchParams();
      if (searchTerm) params.set('search', searchTerm);
      if (roleFilter) params.set('role', roleFilter);
      if (statusFilter) params.set('status', statusFilter);
      if (agencyFilter) params.set('agencyId', agencyFilter);
      
      const res = await authFetch(`/api/super-admin/users?${params.toString()}`);
      if (res.ok) {
        const data = await res.json();
        setUsers(data.users);
        setStats(data.stats);
      }
    } finally {
      setIsLoading(false);
    }
  };

  const fetchAgencies = async () => {
    const res = await authFetch('/api/super-admin/agencies');
    if (res.ok) {
      const data = await res.json();
      setAgencies(data.agencies);
    }
  };

  useEffect(() => {
    fetchUsers();
    fetchAgencies();
  }, [searchTerm, roleFilter, statusFilter, agencyFilter]);

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsCreating(true);
    setCreateError('');

    try {
      const res = await authFetch('/api/super-admin/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(newUser),
      });

      const data = await res.json();
      
      if (res.ok) {
        setShowCreateModal(false);
        setCreatedUserInfo({ email: data.user.email, tempPassword: data.tempPassword });
        setNewUser({ email: '', firstName: '', lastName: '', role: 'AGENT', agencyId: '' });
        fetchUsers();
      } else {
        setCreateError(data.error || 'Failed to create user');
      }
    } finally {
      setIsCreating(false);
    }
  };

  const handleToggleStatus = async (userId: string, currentStatus: boolean) => {
    const res = await authFetch(`/api/super-admin/users/${userId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ isActive: !currentStatus }),
    });

    if (res.ok) {
      fetchUsers();
    }
  };

  const formatDate = (dateStr: string | null) => {
    if (!dateStr) return 'Never';
    return new Date(dateStr).toLocaleDateString();
  };

  const statCards = stats ? [
    { key: 'stat-total-users', label: 'Total Users', value: stats.totalUsers, accent: 'bg-blue-500' },
    { key: 'stat-active-users', label: 'Active Users', value: stats.activeUsers, accent: 'bg-emerald-500' },
    { key: 'stat-super-admins', label: 'Super Admins', value: stats.superAdmins, accent: 'bg-violet-500' },
    { key: 'stat-agency-admins', label: 'Agency Admins', value: stats.admins, accent: 'bg-brand-mint' },
    { key: 'stat-agents', label: 'Agents', value: stats.agents, accent: 'bg-amber-500' },
  ] : [];
  const filtersOn = !!(searchTerm || roleFilter || statusFilter || agencyFilter);
  const clearFilters = () => { setSearchTerm(''); setRoleFilter(''); setStatusFilter(''); setAgencyFilter(''); };
  const filterSelect = cn(field.select, 'h-9 w-auto min-w-[9rem]');

  return (
    <div className="min-h-screen">
      <main className="max-w-7xl mx-auto px-[16px] sm:px-6 lg:px-8 py-8 lg:py-10">
        <nav aria-label="Breadcrumb" className="mb-[12px] text-sm text-slate-500">
          <Link href="/super-admin" className="hover:text-slate-900 hover:underline underline-offset-4" data-testid="button-back">Super Admin</Link>
          <ChevronRight className="mx-1.5 inline h-3.5 w-3.5 text-slate-300" aria-hidden="true" />
          <span className="font-medium text-slate-700" aria-current="page">Users</span>
        </nav>
        <div className="mb-8 flex flex-col gap-[16px] sm:flex-row sm:items-end sm:justify-between">
          <div className="flex items-center gap-[16px]">
            <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-brand-navy text-white shadow-xs shadow-brand-navy/30" aria-hidden="true">
              <Users className="h-5 w-5" />
            </span>
            <div>
              <h1 className={text.h1}>User Management</h1>
              <p className={cn(text.subtitle, 'mt-0.5')}>Manage users across all agencies</p>
            </div>
          </div>
          <Button variant="accent" icon={<Plus />} onClick={() => setShowCreateModal(true)} testId="button-create-user">
            Add User
          </Button>
        </div>

        {stats && (
          <div className="mb-6 grid grid-cols-2 gap-[16px] md:grid-cols-5">
            {statCards.map((c) => (
              <div key={c.key} className={cn(surface.card, 'relative overflow-hidden px-[20px] py-[16px]')} data-testid={c.key}>
                <span className={cn('absolute inset-x-0 top-0 h-0.5', c.accent)} aria-hidden="true" />
                <p className="text-[13px] font-medium text-slate-500">{c.label}</p>
                <p className="mt-1.5 text-2xl font-semibold tracking-tight tabular-nums text-slate-900">{c.value}</p>
              </div>
            ))}
          </div>
        )}

        <div className={cn(surface.card, 'overflow-hidden')}>
          <div className="flex flex-wrap items-center gap-[12px] border-b border-slate-100 px-[16px] py-[16px] sm:px-5">
            <SearchInput
              value={searchTerm}
              onChange={setSearchTerm}
              placeholder="Search by name or email…"
              label="Search users"
              className="flex-1 min-w-[14rem] sm:max-w-sm [&_input]:h-9"
              testId="input-search-users"
            />
            <select value={roleFilter} onChange={(e) => setRoleFilter(e.target.value)} className={filterSelect} aria-label="Role" data-testid="select-role-filter">
              <option value="">All Roles</option>
              {USER_ROLES.map((r) => (
                <option key={r} value={r}>{ROLE_LABELS[r]}</option>
              ))}
            </select>
            <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className={filterSelect} aria-label="Status" data-testid="select-status-filter">
              <option value="">All Status</option>
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
            </select>
            <select value={agencyFilter} onChange={(e) => setAgencyFilter(e.target.value)} className={filterSelect} aria-label="Agency" data-testid="select-agency-filter">
              <option value="">All Agencies</option>
              {agencies.map((agency) => (
                <option key={agency.id} value={agency.id}>{agency.name}</option>
              ))}
            </select>
            {filtersOn && <Button size="sm" variant="ghost" onClick={clearFilters}>Clear filters</Button>}
          </div>

          {isLoading ? (
            <div className="p-[16px]"><TableSkeleton rows={6} columns={6} label="Loading users" /></div>
          ) : users.length === 0 ? (
            <EmptyState
              icon={<Users />}
              title="No users found"
              description={filtersOn ? 'Try a different search or clear the filters.' : 'Add the first user to get started.'}
              action={filtersOn
                ? <Button variant="secondary" onClick={clearFilters}>Clear filters</Button>
                : <Button variant="accent" icon={<Plus />} onClick={() => setShowCreateModal(true)}>Add User</Button>}
            />
          ) : (
            <div className={table.scroll}>
              <table className={table.table}>
                <thead className={table.head}>
                  <tr>
                    <th scope="col" className={table.th}>User</th>
                    <th scope="col" className={table.th}>Role</th>
                    <th scope="col" className={table.th}>Agency</th>
                    <th scope="col" className={table.th}>Status</th>
                    <th scope="col" className={table.th}>Last Login</th>
                    <th scope="col" className={table.th}>Created</th>
                    <th scope="col" className={cn(table.th, 'text-right')}><span className="sr-only">Actions</span></th>
                  </tr>
                </thead>
                <tbody>
                  {users.map((user) => (
                    <tr key={user.id} className={table.row} data-testid={`row-user-${user.id}`}>
                      <td className={table.td}>
                        <div className="flex items-center gap-[12px]">
                          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brand-navy/[0.07] text-xs font-semibold text-brand-navy ring-1 ring-inset ring-brand-navy/10" aria-hidden="true">
                            {initialsOf(user)}
                          </span>
                          <div className="min-w-0">
                            <p className="truncate font-medium text-slate-900">
                              {user.firstName || user.lastName
                                ? `${user.firstName || ''} ${user.lastName || ''}`.trim()
                                : 'Unnamed User'}
                            </p>
                            <p className="truncate text-xs text-slate-500">{user.email || 'No email'}</p>
                          </div>
                        </div>
                      </td>
                      <td className={table.td}>
                        <span className={badgeClass(roleTones[user.role] ?? 'neutral')}>
                          {user.role === 'SUPER_ADMIN' && <Shield className="h-3 w-3" aria-hidden="true" />}
                          {roleLabels[user.role] || user.role}
                        </span>
                      </td>
                      <td className={table.td}>
                        {user.agency ? (
                          <Link href={`/super-admin/agencies/${user.agency.id}`} className="inline-flex items-center gap-1.5 text-slate-700 hover:text-brand-navy hover:underline underline-offset-4">
                            <Building2 className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                            {user.agency.name}
                          </Link>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className={table.td}>
                        <span className={badgeClass(user.isActive ? 'green' : 'neutral')}>
                          <span className={dotClass(user.isActive ? 'green' : 'neutral')} />
                          {user.isActive ? 'Active' : 'Inactive'}
                        </span>
                      </td>
                      <td className={cn(table.td, 'whitespace-nowrap text-slate-500')}>{formatDate(user.lastLoginAt)}</td>
                      <td className={cn(table.td, 'whitespace-nowrap text-slate-500')}>{formatDate(user.createdAt)}</td>
                      <td className={cn(table.td, 'text-right')}>
                        <Button
                          size="xs"
                          variant={user.isActive ? 'danger-outline' : 'secondary'}
                          onClick={() => handleToggleStatus(user.id, user.isActive)}
                          testId={`button-toggle-status-${user.id}`}
                        >
                          {user.isActive ? 'Disable' : 'Enable'}
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </main>

      <Modal
        open={showCreateModal}
        onOpenChange={setShowCreateModal}
        title="Add New User"
        description="They get a temporary password and must change it when they first sign in."
        footer={(
          <>
            <Button variant="secondary" onClick={() => setShowCreateModal(false)}>Cancel</Button>
            <Button type="submit" form="create-user-form" variant="accent" loading={isCreating} testId="button-submit-user">
              {isCreating ? 'Creating...' : 'Create User'}
            </Button>
          </>
        )}
      >
        <form id="create-user-form" onSubmit={handleCreateUser} className="space-y-4">
          {createError && <div className={surface.danger} role="alert">{createError}</div>}
          <Field label="Email">
            {({ id }) => (
              <Input id={id} type="email" value={newUser.email} onChange={(e) => setNewUser({ ...newUser, email: e.target.value })} required autoFocus data-testid="input-user-email" />
            )}
          </Field>
          <div className="grid grid-cols-1 gap-[16px] sm:grid-cols-2">
            <Field label="First Name" optional>
              {({ id }) => (
                <Input id={id} type="text" value={newUser.firstName} onChange={(e) => setNewUser({ ...newUser, firstName: e.target.value })} data-testid="input-user-firstname" />
              )}
            </Field>
            <Field label="Last Name" optional>
              {({ id }) => (
                <Input id={id} type="text" value={newUser.lastName} onChange={(e) => setNewUser({ ...newUser, lastName: e.target.value })} data-testid="input-user-lastname" />
              )}
            </Field>
          </div>
          <Field label="Role">
            {({ id }) => (
              <Select id={id} value={newUser.role} onChange={(e) => setNewUser({ ...newUser, role: e.target.value as Role })} data-testid="select-user-role">
                <optgroup label="Agency">
                  <option value="AGENT">{ROLE_LABELS.AGENT}</option>
                  <option value="CSR">{ROLE_LABELS.CSR}</option>
                  <option value="ADMIN">{ROLE_LABELS.ADMIN}</option>
                </optgroup>
                <optgroup label="The Desk (internal staff)">
                  <option value="ACCOUNT_MANAGER">{ROLE_LABELS.ACCOUNT_MANAGER}</option>
                  <option value="DESK_VA">{ROLE_LABELS.DESK_VA}</option>
                  <option value="DESK_ADMIN">{ROLE_LABELS.DESK_ADMIN}</option>
                </optgroup>
                <optgroup label="Platform">
                  <option value="SUPER_ADMIN">{ROLE_LABELS.SUPER_ADMIN}</option>
                </optgroup>
              </Select>
            )}
          </Field>
          {isAgencyRole(newUser.role) && (
            <Field label="Agency">
              {({ id }) => (
                <Select id={id} value={newUser.agencyId} onChange={(e) => setNewUser({ ...newUser, agencyId: e.target.value })} required data-testid="select-user-agency">
                  <option value="">Select an agency</option>
                  {agencies.map((agency) => (
                    <option key={agency.id} value={agency.id}>{agency.name}</option>
                  ))}
                </Select>
              )}
            </Field>
          )}
        </form>
      </Modal>

      <Modal
        open={!!createdUserInfo}
        onOpenChange={(open) => { if (!open) setCreatedUserInfo(null); }}
        title="User Created Successfully"
        description="Please share these credentials securely with the user."
        footer={<Button variant="accent" onClick={() => setCreatedUserInfo(null)} testId="button-close-password-modal">Done</Button>}
      >
        {createdUserInfo && (
          <div className="space-y-4">
            <dl className={cn(surface.inset, 'space-y-3')}>
              <div>
                <dt className="text-xs font-medium uppercase tracking-[0.06em] text-slate-500">Email</dt>
                <dd className="mt-1"><code className="rounded-md bg-white px-2 py-1 font-mono text-sm text-slate-900 ring-1 ring-slate-200" data-testid="text-created-email">{createdUserInfo.email}</code></dd>
              </div>
              <div>
                <dt className="text-xs font-medium uppercase tracking-[0.06em] text-slate-500">Temporary Password</dt>
                <dd className="mt-1"><code className="rounded-md bg-white px-2 py-1 font-mono text-sm text-slate-900 ring-1 ring-slate-200" data-testid="text-temp-password">{createdUserInfo.tempPassword}</code></dd>
              </div>
            </dl>
            <p className="flex items-start gap-2 text-xs text-slate-500">
              <KeyRound className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              The user will be required to change their password upon first login.
            </p>
          </div>
        )}
      </Modal>
    </div>
  );
}
