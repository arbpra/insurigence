'use client';

import { useEffect, useState } from 'react';
import type { DocumentSensitivity } from '@prisma/client';
import type { CategoryChoice } from '@/lib/desk/document-categories';
import { CATEGORY_HINTS } from '@/lib/desk/document-files';
import { SENSITIVITY_LABELS } from '@/lib/desk/need-to-know';

export interface Classification { categoryId: string; sensitivity: DocumentSensitivity | '' }
export const UNCLASSIFIED: Classification = { categoryId: '', sensitivity: '' };
export const classified = (c: Classification) => !!c.categoryId && !!c.sensitivity;

/** Adds the classification to an upload's form. */
export function appendClassification(form: FormData, c: Classification) {
  form.append('categoryId', c.categoryId);
  form.append('sensitivity', c.sensitivity);
}

const SENSITIVITIES = Object.keys(SENSITIVITY_LABELS) as DocumentSensitivity[];
let cached: Promise<CategoryChoice[]> | null = null;

/** Module 59: the active document categories, loaded once per page. */
export function useDocumentCategories(): { categories: CategoryChoice[] | null; error: string | null } {
  const [categories, setCategories] = useState<CategoryChoice[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    cached ??= fetch('/api/desk/document-categories').then(async (res) => {
      if (!res.ok) throw new Error('Could not load the document categories.');
      return ((await res.json()) as { categories: CategoryChoice[] }).categories;
    });
    cached.then((c) => { if (live) setCategories(c); }).catch((e: Error) => { cached = null; if (live) setError(e.message); });
    return () => { live = false; };
  }, []);
  return { categories, error };
}

/**
 * Module 59: what kind of document a file is (its category) and how sensitive
 * it is. Choosing a category suggests its sensitivity; the uploader may
 * change it. Only the sensitivity decides who can open the file.
 */
export function DocumentClassifier({ value, onChange, categories, error, inputClass, testId, fileName }: {
  value: Classification;
  onChange: (next: Classification) => void;
  categories: CategoryChoice[] | null;
  error: string | null;
  inputClass: string;
  /** Prefix for the test ids: `${testId}-category`, `${testId}-sensitivity`. */
  testId: string;
  /** Names the file in the labels, when a form holds several. */
  fileName?: string;
}) {
  const of = fileName ? ` for ${fileName}` : '';
  const chosen = categories?.find((c) => c.id === value.categoryId);
  if (error) return <p className="text-sm text-red-600">{error}</p>;
  return (
    <div className="grid gap-2">
      <select aria-label={`Category${of}`} className={inputClass} value={value.categoryId} disabled={!categories}
        onChange={(e) => {
          const next = categories?.find((c) => c.id === e.target.value);
          onChange({ categoryId: e.target.value, sensitivity: next ? next.sensitivity : '' });
        }} data-testid={`${testId}-category`}>
        <option value="">{categories ? 'Choose a category…' : 'Loading categories…'}</option>
        {categories?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
      </select>
      {chosen?.description && <p className="text-xs text-slate-500">{chosen.description}</p>}
      {value.categoryId && (
        <>
          <select aria-label={`Sensitivity${of}`} className={inputClass} value={value.sensitivity}
            onChange={(e) => onChange({ ...value, sensitivity: e.target.value as DocumentSensitivity | '' })} data-testid={`${testId}-sensitivity`}>
            <option value="">Choose how sensitive it is…</option>
            {SENSITIVITIES.map((s) => <option key={s} value={s}>Sensitivity: {SENSITIVITY_LABELS[s]}</option>)}
          </select>
          {value.sensitivity && <p className="text-xs text-slate-500">{CATEGORY_HINTS[value.sensitivity]} Who can open the file depends on its sensitivity.</p>}
        </>
      )}
    </div>
  );
}
