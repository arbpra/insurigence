'use client';

import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import { useAdminAuth } from '../../../layout';
import { CheckCircle, Code2, Copy, FileText, Globe, Link2, Lock, Plus, RefreshCw, Settings2, Trash2, X } from 'lucide-react';
import { Modal, cn } from '@/components/ui';
import { AdminHero, GgEmptyRow, GgLoading, GgPill, GgSwitch, HeroMark, PageWash, gg } from '@/components/admin/gg';

interface IntakeForm {
  id: string;
  name: string;
  lob: string;
  version: string;
  definition: object;
  isActive: boolean;
  isPublic: boolean;
  publicToken: string | null;
  createdAt: string;
}

interface PublicSettings {
  formId: string;
  formName: string;
  isPublic: boolean;
  hasToken: boolean;
  publicUrl: string | null;
  embedCode: string | null;
  presentationMode: 'STANDARD' | 'FLASH' | 'BOTH';
  allowModeToggle: boolean;
}

export default function IntakeFormsPage() {
  const params = useParams();
  const agencyId = params.id as string;
  const { authFetch } = useAdminAuth();

  const [forms, setForms] = useState<IntakeForm[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [showCreate, setShowCreate] = useState(false);
  const [newForm, setNewForm] = useState({ lob: 'COMMERCIAL_GL', version: '1.0', name: 'Commercial GL Intake', definition: '' });
  const [isCreating, setIsCreating] = useState(false);
  const [parseError, setParseError] = useState('');
  const [selectedFormId, setSelectedFormId] = useState<string | null>(null);
  const [publicSettings, setPublicSettings] = useState<PublicSettings | null>(null);
  const [isLoadingPublic, setIsLoadingPublic] = useState(false);
  const [copySuccess, setCopySuccess] = useState<string | null>(null);

  useEffect(() => {
    fetchForms();
  }, [agencyId]);

  const fetchForms = async () => {
    try {
      const res = await authFetch(`/api/super-admin/agencies/${agencyId}/intake-forms`);
      if (res.ok) {
        const data = await res.json();
        setForms(data.forms);
      }
    } finally {
      setIsLoading(false);
    }
  };

  const createForm = async () => {
    if (!newForm.definition.trim()) return;
    setParseError('');
    
    let parsedDef;
    try {
      parsedDef = JSON.parse(newForm.definition);
    } catch {
      setParseError('Invalid JSON');
      return;
    }

    setIsCreating(true);
    try {
      const res = await authFetch(`/api/super-admin/agencies/${agencyId}/intake-forms`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: newForm.name,
          lob: newForm.lob,
          version: newForm.version,
          definition: parsedDef,
        }),
      });
      if (res.ok) {
        setNewForm({ lob: 'COMMERCIAL_GL', version: '1.0', name: 'Commercial GL Intake', definition: '' });
        setShowCreate(false);
        fetchForms();
      }
    } finally {
      setIsCreating(false);
    }
  };

  const toggleActive = async (formId: string, isActive: boolean) => {
    await authFetch(`/api/super-admin/agencies/${agencyId}/intake-forms/${formId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ isActive: !isActive }),
    });
    fetchForms();
  };

  const deleteForm = async (formId: string) => {
    if (!confirm('Are you sure you want to delete this form?')) return;
    await authFetch(`/api/super-admin/agencies/${agencyId}/intake-forms/${formId}`, {
      method: 'DELETE',
    });
    fetchForms();
  };

  const fetchPublicSettings = async (formId: string) => {
    setIsLoadingPublic(true);
    setSelectedFormId(formId);
    try {
      const res = await authFetch(`/api/intake-forms/${formId}/public-settings`);
      if (res.ok) {
        const data = await res.json();
        setPublicSettings(data);
      }
    } finally {
      setIsLoadingPublic(false);
    }
  };

  const togglePublicAccess = async (isPublic: boolean) => {
    if (!selectedFormId) return;
    setIsLoadingPublic(true);
    try {
      const res = await authFetch(`/api/intake-forms/${selectedFormId}/public-settings`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ isPublic }),
      });
      if (res.ok) {
        const data = await res.json();
        setPublicSettings(data);
        fetchForms();
      }
    } finally {
      setIsLoadingPublic(false);
    }
  };

  const regenerateToken = async () => {
    if (!selectedFormId) return;
    if (!confirm('This will invalidate the current public link. Continue?')) return;
    setIsLoadingPublic(true);
    try {
      const res = await authFetch(`/api/intake-forms/${selectedFormId}/public-settings`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ regenerateToken: true }),
      });
      if (res.ok) {
        const data = await res.json();
        setPublicSettings(data);
      }
    } finally {
      setIsLoadingPublic(false);
    }
  };

  const copyToClipboard = async (text: string, type: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopySuccess(type);
      setTimeout(() => setCopySuccess(null), 2000);
    } catch {
      alert('Failed to copy to clipboard');
    }
  };

  const updatePresentationMode = async (mode: 'STANDARD' | 'FLASH' | 'BOTH') => {
    if (!selectedFormId) return;
    setIsLoadingPublic(true);
    try {
      const res = await authFetch(`/api/intake-forms/${selectedFormId}/public-settings`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ presentationMode: mode }),
      });
      if (res.ok) {
        const data = await res.json();
        setPublicSettings(data);
      }
    } finally {
      setIsLoadingPublic(false);
    }
  };

  const updateAllowModeToggle = async (allow: boolean) => {
    if (!selectedFormId) return;
    setIsLoadingPublic(true);
    try {
      const res = await authFetch(`/api/intake-forms/${selectedFormId}/public-settings`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ allowModeToggle: allow }),
      });
      if (res.ok) {
        const data = await res.json();
        setPublicSettings(data);
      }
    } finally {
      setIsLoadingPublic(false);
    }
  };

  const closePublicSettings = () => {
    setSelectedFormId(null);
    setPublicSettings(null);
  };

  if (isLoading) {
    return <GgLoading label="Loading intake forms" />;
  }

  const sampleDefinition = JSON.stringify({
    title: "Commercial GL Application",
    sections: [
      {
        id: "business_info",
        title: "Business Information",
        fields: [
          { id: "company_name", type: "text", label: "Company Name", required: true },
          { id: "years_in_business", type: "number", label: "Years in Business", required: true },
          { id: "industry", type: "select", label: "Industry", options: ["retail", "office", "manufacturing"] }
        ]
      }
    ]
  }, null, 2);

  const modes: { id: 'STANDARD' | 'FLASH' | 'BOTH'; label: string; testId: string }[] = [
    { id: 'STANDARD', label: 'Standard', testId: 'button-mode-standard' },
    { id: 'FLASH', label: 'Flash', testId: 'button-mode-flash' },
    { id: 'BOTH', label: 'Both', testId: 'button-mode-both' },
  ];

  return (
    <div className={gg.page}>
      <PageWash />
      <AdminHero
        crumbs={[
          { label: 'Super Admin', href: '/super-admin' },
          { label: 'Agencies', href: '/super-admin/agencies' },
          { label: 'Agency', href: `/super-admin/agencies/${agencyId}`, testId: 'link-back' },
          { label: 'Intake Forms' },
        ]}
        leading={<HeroMark icon={FileText} />}
        title="Intake Forms"
        subtitle="The forms insureds and staff fill in for this agency"
        actions={
          <button type="button" onClick={() => setShowCreate(!showCreate)} className={showCreate ? gg.btn.secondary : gg.btn.primary} data-testid="button-create" aria-expanded={showCreate}>
            {showCreate ? <X className="h-4 w-4" aria-hidden="true" /> : <Plus className="h-4 w-4" aria-hidden="true" />}
            {showCreate ? 'Close' : 'Add Form'}
          </button>
        }
      />

      <main className={cn(gg.wrap, 'space-y-8 pt-6 pb-12')}>
        {showCreate && (
          <section className={cn(gg.card, gg.cardBody, 'animate-in fade-in-0 slide-in-from-top-2 duration-200')}>
            <h2 className={cn(gg.h2, 'mb-6')}>New Intake Form</h2>
            <div className="grid grid-cols-1 gap-[20px] md:grid-cols-[1fr_200px_140px]">
              <div>
                <label htmlFor="form-name" className={gg.label}>Form Name</label>
                <input id="form-name" type="text" value={newForm.name} onChange={(e) => setNewForm({ ...newForm, name: e.target.value })} placeholder="e.g., Commercial GL Intake" className={gg.input} data-testid="input-name" />
              </div>
              <div>
                <label htmlFor="form-lob" className={gg.label}>Line of Business</label>
                <select id="form-lob" value={newForm.lob} onChange={(e) => setNewForm({ ...newForm, lob: e.target.value })} className={gg.select} data-testid="select-lob">
                  <option value="COMMERCIAL_GL">Commercial GL</option>
                </select>
              </div>
              <div>
                <label htmlFor="form-version" className={gg.label}>Version</label>
                <input id="form-version" type="text" value={newForm.version} onChange={(e) => setNewForm({ ...newForm, version: e.target.value })} placeholder="Version (e.g., 1.0)" className={gg.input} data-testid="input-version" />
              </div>
            </div>
            <div className="mt-[20px]">
              <label htmlFor="form-definition" className={gg.label}>Definition JSON</label>
              <textarea
                id="form-definition"
                value={newForm.definition}
                onChange={(e) => { setNewForm({ ...newForm, definition: e.target.value }); setParseError(''); }}
                placeholder={sampleDefinition}
                rows={12}
                className={cn(gg.textarea, 'bg-slate-50/60 font-mono text-xs', parseError && 'border-rose-300 focus:border-rose-500 focus:ring-rose-500/10')}
                aria-invalid={!!parseError}
                data-testid="input-definition"
              />
              {parseError && <p className="mb-0 mt-1.5 text-xs font-medium text-rose-600" role="alert">{parseError}</p>}
            </div>
            <div className="mt-8 flex justify-end gap-[12px] border-t border-slate-100 pt-6">
              <button type="button" onClick={() => setShowCreate(false)} className={gg.btn.secondary}>Cancel</button>
              <button type="button" onClick={createForm} disabled={isCreating || !newForm.definition.trim()} className={gg.btn.primary} data-testid="button-save">
                {isCreating ? 'Adding...' : 'Add Form'}
              </button>
            </div>
          </section>
        )}

        <section className={gg.card}>
          <div className={gg.cardHead}>
            <h2 className={cn(gg.h2, 'flex items-center gap-[12px]')}>
              <FileText className="h-6 w-6 text-amber-500" aria-hidden="true" />
              Forms <span className="font-sans text-base font-medium text-slate-400">({forms.length})</span>
            </h2>
          </div>
          <div className={gg.table.wrap}>
            <table className={cn(gg.table.table, 'min-w-[720px]')}>
              <thead>
                <tr>
                  <th scope="col" className={gg.table.th}>Name / LOB</th>
                  <th scope="col" className={gg.table.th}>Version</th>
                  <th scope="col" className={cn(gg.table.th, 'text-center')}>Status</th>
                  <th scope="col" className={cn(gg.table.th, 'text-center')}>Public</th>
                  <th scope="col" className={gg.table.th}>Created</th>
                  <th scope="col" className={cn(gg.table.th, 'text-right')}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {forms.length === 0 ? (
                  <GgEmptyRow colSpan={6} icon={FileText} title="No intake forms yet" hint="Add your first form above." />
                ) : (
                  forms.map((form) => (
                    <tr key={form.id} className={gg.table.row} data-testid={`row-form-${form.id}`}>
                      <td className={gg.table.td}>
                        <div className="font-semibold text-slate-900">{form.name || 'Unnamed Form'}</div>
                        <div className="text-xs text-slate-500">{form.lob}</div>
                      </td>
                      <td className={gg.table.td}><GgPill tone="slate">v{form.version}</GgPill></td>
                      <td className={cn(gg.table.td, 'text-center')}>
                        <button
                          type="button"
                          onClick={() => toggleActive(form.id, form.isActive)}
                          title={form.isActive ? 'Click to deactivate' : 'Click to activate'}
                          className={cn('inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold ring-1 ring-inset transition-colors',
                            form.isActive ? 'bg-emerald-50 text-brand-forest ring-emerald-600/15 hover:bg-emerald-100' : 'bg-slate-100 text-slate-600 ring-slate-500/15 hover:bg-slate-200')}
                          data-testid={`button-toggle-${form.id}`}
                        >
                          {form.isActive && <CheckCircle className="h-3.5 w-3.5" aria-hidden="true" />}
                          {form.isActive ? 'Active' : 'Inactive'}
                        </button>
                      </td>
                      <td className={cn(gg.table.td, 'text-center')}>
                        <button
                          type="button"
                          onClick={() => fetchPublicSettings(form.id)}
                          className={cn('inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold ring-1 ring-inset transition-colors',
                            form.isPublic ? 'bg-sky-50 text-sky-700 ring-sky-600/15 hover:bg-sky-100' : 'bg-slate-100 text-slate-600 ring-slate-500/15 hover:bg-slate-200')}
                          data-testid={`button-public-${form.id}`}
                        >
                          {form.isPublic ? <Globe className="h-3.5 w-3.5" aria-hidden="true" /> : <Lock className="h-3.5 w-3.5" aria-hidden="true" />}
                          {form.isPublic ? 'Public' : 'Private'}
                        </button>
                      </td>
                      <td className={cn(gg.table.td, 'whitespace-nowrap text-slate-500')}>{new Date(form.createdAt).toLocaleDateString()}</td>
                      <td className={cn(gg.table.td, 'text-right')}>
                        <div className="inline-flex items-center gap-1">
                          <button type="button" onClick={() => fetchPublicSettings(form.id)} className={gg.btn.link} data-testid={`button-settings-${form.id}`}>
                            <Settings2 className="h-3.5 w-3.5" aria-hidden="true" />Settings
                          </button>
                          <button type="button" onClick={() => deleteForm(form.id)} className={gg.btn.danger} data-testid={`button-delete-${form.id}`}>
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />Delete
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      </main>

      {/* Public Settings Modal */}
      <Modal
        open={!!selectedFormId}
        onOpenChange={(o) => { if (!o) closePublicSettings(); }}
        title="Public Access Settings"
        description={publicSettings?.formName}
        size="lg"
        closeTestId="button-close-modal"
        footer={<button type="button" onClick={closePublicSettings} className={gg.btn.primary} data-testid="button-done">Done</button>}
      >
        {isLoadingPublic && !publicSettings ? (
          <div className="flex justify-center py-10" role="status" aria-label="Loading">
            <div className="h-8 w-8 animate-spin rounded-full border-[3px] border-emerald-100 border-t-brand-forest" />
          </div>
        ) : publicSettings ? (
          <div className={cn('space-y-6 transition-opacity', isLoadingPublic && 'pointer-events-none opacity-60')}>
            <div className="flex items-start justify-between gap-[16px] rounded-2xl bg-slate-50/80 px-[20px] py-[16px] ring-1 ring-slate-200/70">
              <div>
                <p className={gg.h3}>Allow Public Submissions</p>
                <p className={gg.hint}>Enable external users to submit this form via a secure link</p>
              </div>
              <GgSwitch checked={publicSettings.isPublic} onChange={(v) => togglePublicAccess(v)} label="Allow Public Submissions" testId="toggle-public-access" />
            </div>

            <div>
              <p className={cn(gg.h3, 'mb-[12px]')}>Presentation Mode</p>
              <div className="grid grid-cols-3 gap-1 rounded-full bg-slate-100/80 p-1" role="radiogroup" aria-label="Presentation Mode">
                {modes.map((m) => {
                  const on = publicSettings.presentationMode === m.id;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      role="radio"
                      aria-checked={on}
                      onClick={() => updatePresentationMode(m.id)}
                      className={cn('rounded-full px-[12px] py-2 text-sm font-medium transition-[background-color,color,box-shadow]',
                        on ? 'bg-brand-forest text-white shadow-[0_6px_14px_-6px_rgb(15_91_62/0.6)]' : 'text-slate-600 hover:bg-white hover:text-slate-900')}
                      data-testid={m.testId}
                    >
                      {m.label}
                    </button>
                  );
                })}
              </div>
              <p className={gg.hint}>
                {publicSettings.presentationMode === 'STANDARD' && 'Show all questions on one page'}
                {publicSettings.presentationMode === 'FLASH' && 'Show one question at a time (flash-card style)'}
                {publicSettings.presentationMode === 'BOTH' && 'Allow user to choose between modes'}
              </p>

              {(publicSettings.presentationMode === 'BOTH' || publicSettings.allowModeToggle) && (
                <div className="mt-[16px] flex items-center justify-between gap-[16px] rounded-2xl bg-slate-50/80 px-[16px] py-[12px] ring-1 ring-slate-200/70">
                  <div>
                    <span className="text-sm font-medium text-slate-800">Allow Mode Toggle</span>
                    <p className={cn(gg.hint, 'mt-0.5')}>Let users switch between modes</p>
                  </div>
                  <GgSwitch checked={publicSettings.allowModeToggle} onChange={(v) => updateAllowModeToggle(v)} label="Allow Mode Toggle" testId="toggle-allow-mode-toggle" />
                </div>
              )}
            </div>

            {publicSettings.isPublic && publicSettings.publicUrl && (
              <div className="space-y-[20px] border-t border-slate-100 pt-6">
                <div>
                  <label htmlFor="public-url" className={cn(gg.label, 'flex items-center gap-1.5')}><Link2 className="h-4 w-4 text-slate-400" aria-hidden="true" />Public Link</label>
                  <div className="flex gap-2">
                    <input id="public-url" type="text" readOnly value={publicSettings.publicUrl} className={cn(gg.input, 'flex-1 bg-slate-50')} data-testid="input-public-url" />
                    <button type="button" onClick={() => copyToClipboard(publicSettings.publicUrl!, 'url')} className={gg.btn.primary} data-testid="button-copy-url">
                      {copySuccess === 'url' ? <CheckCircle className="h-4 w-4" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />}
                      {copySuccess === 'url' ? 'Copied!' : 'Copy'}
                    </button>
                  </div>
                </div>

                <div>
                  <label htmlFor="embed-code" className={cn(gg.label, 'flex items-center gap-1.5')}><Code2 className="h-4 w-4 text-slate-400" aria-hidden="true" />Embed Code</label>
                  <div className="flex gap-2">
                    <textarea id="embed-code" readOnly value={publicSettings.embedCode || ''} rows={2} className={cn(gg.textarea, 'flex-1 resize-none bg-slate-50 font-mono text-xs')} data-testid="input-embed-code" />
                    <button type="button" onClick={() => copyToClipboard(publicSettings.embedCode!, 'embed')} className={cn(gg.btn.primary, 'self-start')} data-testid="button-copy-embed">
                      {copySuccess === 'embed' ? <CheckCircle className="h-4 w-4" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />}
                      {copySuccess === 'embed' ? 'Copied!' : 'Copy'}
                    </button>
                  </div>
                </div>

                <button type="button" onClick={regenerateToken} className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-sm font-semibold text-amber-700 hover:bg-amber-50" data-testid="button-regenerate-token">
                  <RefreshCw className="h-4 w-4" aria-hidden="true" />
                  Regenerate Link (invalidates current link)
                </button>
              </div>
            )}
          </div>
        ) : (
          <div className="py-10 text-center text-slate-500">Failed to load settings</div>
        )}
      </Modal>
    </div>
  );
}
