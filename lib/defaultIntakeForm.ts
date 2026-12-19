import { randomBytes } from 'crypto';
import type { PrismaClient } from '@prisma/client';

/**
 * Default Commercial GL intake form provisioned for a newly signed-up agency.
 *
 * Without an active COMMERCIAL_GL form, an agency cannot submit intakes
 * (app/api/intake/submit requires one), so self-signup provisions this so the
 * workspace is usable immediately. Mirrors the definition used by prisma/seed.ts.
 */
export const DEFAULT_COMMERCIAL_GL_FORM = {
  name: 'Commercial General Liability Application',
  lob: 'COMMERCIAL_GL' as const,
  definition: {
    version: '1.0',
    sections: [
      {
        id: 'business_info',
        title: 'Business Information',
        fields: [
          { id: 'companyName', type: 'text', label: 'Company Name', required: true },
          { id: 'yearsInBusiness', type: 'number', label: 'Years in Business', required: true },
          {
            id: 'industry',
            type: 'select',
            label: 'Industry',
            required: true,
            options: [
              'construction', 'manufacturing', 'retail', 'professional_services',
              'hospitality', 'healthcare', 'technology', 'other',
            ],
          },
          { id: 'annualRevenue', type: 'currency', label: 'Annual Revenue', required: true },
          { id: 'numberOfEmployees', type: 'number', label: 'Number of Employees', required: true },
        ],
      },
      {
        id: 'coverage_info',
        title: 'Coverage Information',
        fields: [
          {
            id: 'requestedLimits',
            type: 'select',
            label: 'Requested Limits',
            required: true,
            options: ['500000', '1000000', '2000000', '5000000'],
          },
          { id: 'effectiveDate', type: 'date', label: 'Requested Effective Date', required: true },
          { id: 'priorClaims', type: 'boolean', label: 'Any claims in the past 5 years?', required: true },
          {
            id: 'priorClaimsDetails',
            type: 'textarea',
            label: 'Claims Details',
            required: false,
            showIf: { field: 'priorClaims', value: true },
          },
        ],
      },
      {
        id: 'contact_info',
        title: 'Contact Information',
        fields: [
          { id: 'contactName', type: 'text', label: 'Contact Name', required: true },
          { id: 'contactEmail', type: 'email', label: 'Contact Email', required: true },
          { id: 'contactPhone', type: 'phone', label: 'Contact Phone', required: true },
          { id: 'additionalNotes', type: 'textarea', label: 'Additional Notes', required: false },
        ],
      },
    ],
  },
};

type IntakeDb = Pick<PrismaClient, 'intakeForm' | 'agency'>;

/** A new form's data. publicToken is `String? @unique`, so always give one; the form stays private (isPublic false). */
const newForm = (agencyId: string) => ({
  agencyId,
  lob: DEFAULT_COMMERCIAL_GL_FORM.lob,
  name: DEFAULT_COMMERCIAL_GL_FORM.name,
  isActive: true,
  definition: DEFAULT_COMMERCIAL_GL_FORM.definition,
  publicToken: randomBytes(32).toString('hex'),
});

/**
 * Gives the agency the standard Commercial GL form if it has none at all.
 * Every way an agency is created calls this (sign-up, Super Admin, the Desk
 * demo and test agency). A form the agency switched off is left switched off.
 * Returns whether one was created.
 */
export async function ensureCommercialGlForm(db: IntakeDb, agencyId: string): Promise<boolean> {
  if (await db.intakeForm.count({ where: { agencyId, lob: 'COMMERCIAL_GL' } })) return false;
  await db.intakeForm.create({ data: newForm(agencyId) });
  return true;
}

/**
 * Adds the standard form to every agency without one (run by `npm run
 * db:seed:desk` on each deploy): agencies created before every path gave one.
 * `agencyIds` limits it, for tests. Returns the names of the agencies given one.
 */
export async function addMissingCommercialGlForms(db: IntakeDb, opts: { agencyIds?: string[] } = {}): Promise<string[]> {
  const agencies = await db.agency.findMany({ where: opts.agencyIds ? { id: { in: opts.agencyIds } } : {}, select: { id: true, name: true } });
  const added: string[] = [];
  for (const a of agencies) if (await ensureCommercialGlForm(db, a.id)) added.push(a.name);
  return added;
}
