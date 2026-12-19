/**
 * Module 67: a test agency for the pre-launch walkthrough (Module 68).
 *
 * One fictional agency (Lakeshore Insurance Group, test) with its people, a
 * realistic book (24 accounts, 40 policies, expirations spread over the coming
 * year so renewal outreach and remarketing preparation fall due), the Growth
 * plan, overage settings that ask for approval, and classified accounts; and a
 * test Desk team holding every position, with reporting lines: COO, both
 * Directors, a Senior Account Manager, an Account Manager, a Pod Leader and
 * three VAs. No requests: the walkthrough files them.
 *
 * Two AMS export files to import into it (`testAgencyFiles`): an Applied Epic
 * style policy list (CSV) and a HawkSoft style client export (Excel, with a
 * title block above the column names). Between them they cover new accounts,
 * several policies per account, an account already in the book, a policy
 * already there, producers by name, an unknown producer, a cancelled and a
 * quoted policy, and two rows with mistakes.
 *
 * Everything is marked by its own reserved domain (`desk-test.invalid`, which
 * can't receive mail), apart from the demo's, and removed the same way
 * (`removeDemo` with this domain). Its VAs join the real default pods, as the
 * demo's do, and the agency authorises them by name: remove it before real
 * agencies go live on the same database.
 */
import { zipSync, strToU8 } from 'fflate';
import type { AmsSystem, PrismaClient, ServiceClass, UserRole } from '@prisma/client';
import { hashPassword } from '@/lib/auth';
import { ensureCommercialGlForm } from '@/lib/defaultIntakeForm';
import { ensureDeskDefaults } from './defaults';
import { findDemo } from './demo';
import { insuredNameKey } from './insureds';

type Db = PrismaClient;

export const TEST_AGENCY_DOMAIN = 'desk-test.invalid';
export const TEST_AGENCY_NAME = 'Lakeshore Insurance Group (test)';
const DAY = 86_400_000;

// ── The book ──

type P = [line: string, carrier: string, number: string, expiresInDays: number, premium: number];
interface BookAccount { name: string; industry: string; city: string; contact: string; cls: ServiceClass; producer?: 'dana' | 'ben'; policies: P[] }

/** Expirations in days from the day it is created: one lapsed, some within 60 days (remarketing), some near 120 (renewal outreach), the rest through the year. */
export const TEST_BOOK: BookAccount[] = [
  { name: 'Maple Street Bakery', industry: 'Food service', city: 'Grand Rapids', contact: 'Rosa Delgado', cls: 'SMALL_COMMERCIAL', producer: 'dana',
    policies: [['Business Owners', 'Great Lakes Mutual', 'BOP-410022', 47, 3_850]] },
  { name: 'Northshore Marine Repair', industry: 'Marine services', city: 'Muskegon', contact: 'Gus Lindqvist', cls: 'MIDDLE_MARKET', producer: 'ben',
    policies: [['General Liability', 'Northshore Casualty', 'GL-880341', 118, 14_200], ['Inland Marine', 'Huron Indemnity', 'IM-220918', 118, 6_400], ['Workers Compensation', 'Wolverine Workers Comp', 'WC-310077', 118, 22_900]] },
  { name: 'Cherry Hill Pediatrics', industry: 'Healthcare', city: 'Traverse City', contact: 'Dr. Amara Okoye', cls: 'MIDDLE_MARKET', producer: 'dana',
    policies: [['Professional Liability', 'Midwest Specialty', 'PL-551203', 52, 18_700], ['Business Owners', 'Great Lakes Mutual', 'BOP-410187', 52, 4_100]] },
  { name: 'Grandview Self Storage', industry: 'Real estate', city: 'Kalamazoo', contact: 'Hal Brenner', cls: 'SMALL_COMMERCIAL',
    policies: [['Commercial Property', 'Huron Indemnity', 'CP-702214', 125, 9_300]] },
  { name: 'Lakeview Brewing Company', industry: 'Manufacturing', city: 'Holland', contact: 'Nils Vandermolen', cls: 'MIDDLE_MARKET', producer: 'ben',
    policies: [['General Liability', 'Northshore Casualty', 'GL-880512', 58, 11_600], ['Liquor Liability', 'Midwest Specialty', 'LL-130044', 58, 7_250], ['Commercial Property', 'Huron Indemnity', 'CP-702390', 58, 16_800]] },
  { name: 'Pinecrest Landscaping', industry: 'Construction', city: 'Lansing', contact: 'Tasha Greene', cls: 'SMALL_COMMERCIAL', producer: 'dana',
    policies: [['General Liability', 'Great Lakes Mutual', 'GL-410533', 95, 5_200], ['Commercial Auto', 'Northshore Casualty', 'CA-660245', 95, 8_900]] },
  { name: 'Superior Freight Lines', industry: 'Transportation', city: 'Grand Rapids', contact: 'Victor Hale', cls: 'COMPLEX_CUSTOM', producer: 'ben',
    policies: [['Commercial Auto', 'Northshore Casualty', 'CA-660401', 140, 96_500], ['Motor Truck Cargo', 'Huron Indemnity', 'IM-221034', 140, 12_300], ['Umbrella', 'Midwest Specialty', 'UMB-90021', 140, 21_000]] },
  { name: 'Willow Creek Veterinary', industry: 'Healthcare', city: 'Kalamazoo', contact: 'Dr. Lena Park', cls: 'SMALL_COMMERCIAL',
    policies: [['Business Owners', 'Great Lakes Mutual', 'BOP-410650', 170, 3_400], ['Professional Liability', 'Midwest Specialty', 'PL-551388', 170, 2_150]] },
  { name: 'Harborline Dental Studio', industry: 'Healthcare', city: 'Holland', contact: 'Dr. Sam Whitaker', cls: 'SMALL_COMMERCIAL', producer: 'dana',
    policies: [['Business Owners', 'Great Lakes Mutual', 'BOP-410712', 15, 2_950]] },
  { name: 'Ironwood Machining LLC', industry: 'Manufacturing', city: 'Lansing', contact: 'Darnell Price', cls: 'MIDDLE_MARKET', producer: 'ben',
    policies: [['General Liability', 'Northshore Casualty', 'GL-880699', 200, 13_400], ['Workers Compensation', 'Wolverine Workers Comp', 'WC-310245', 200, 31_800]] },
  { name: 'Blue Heron Cafe', industry: 'Restaurant', city: 'Traverse City', contact: 'Mia Torres', cls: 'SMALL_COMMERCIAL',
    policies: [['Business Owners', 'Great Lakes Mutual', 'BOP-410801', -20, 3_100]] },
  { name: 'Riverside Auto Body', industry: 'Auto services', city: 'Muskegon', contact: 'Frank Kowal', cls: 'SMALL_COMMERCIAL', producer: 'dana',
    policies: [['Garage Liability', 'Northshore Casualty', 'GL-880754', 230, 7_800]] },
  { name: 'Summit Peak Roofing', industry: 'Construction', city: 'Grand Rapids', contact: 'Jordan Ellis', cls: 'MIDDLE_MARKET', producer: 'ben',
    policies: [['General Liability', 'Midwest Specialty', 'GL-551490', 110, 24_600], ['Workers Compensation', 'Wolverine Workers Comp', 'WC-310388', 110, 38_200]] },
  { name: 'Copper Kettle Catering', industry: 'Food service', city: 'Lansing', contact: 'Priya Raman', cls: 'SMALL_COMMERCIAL',
    policies: [['Business Owners', 'Great Lakes Mutual', 'BOP-410933', 260, 2_700]] },
  { name: 'Brightwater Marina', industry: 'Marine services', city: 'Holland', contact: 'Owen Marsh', cls: 'MIDDLE_MARKET', producer: 'dana',
    policies: [['Marina Operators Liability', 'Huron Indemnity', 'MOL-41022', 121, 19_900], ['Commercial Property', 'Huron Indemnity', 'CP-702577', 121, 14_300]] },
  { name: 'Evergreen Senior Living', industry: 'Healthcare', city: 'Kalamazoo', contact: 'Grace Hollis', cls: 'COMPLEX_CUSTOM', producer: 'ben',
    policies: [['Professional Liability', 'Midwest Specialty', 'PL-551602', 290, 64_000], ['General Liability', 'Midwest Specialty', 'GL-551603', 290, 18_500]] },
  { name: 'Foxglove Florist', industry: 'Retail', city: 'Grand Rapids', contact: 'Ivy Chen', cls: 'SMALL_COMMERCIAL',
    policies: [['Business Owners', 'Great Lakes Mutual', 'BOP-411020', 320, 1_850]] },
  { name: 'Granite Ridge Excavating', industry: 'Construction', city: 'Traverse City', contact: 'Wes Dunbar', cls: 'MIDDLE_MARKET', producer: 'dana',
    policies: [['Contractors Equipment', 'Huron Indemnity', 'IM-221288', 28, 9_700], ['Commercial Auto', 'Northshore Casualty', 'CA-660588', 28, 15_400]] },
  { name: 'Oak & Anchor Hardware', industry: 'Retail', city: 'Muskegon', contact: 'Ruth Abernathy', cls: 'SMALL_COMMERCIAL',
    policies: [['Business Owners', 'Great Lakes Mutual', 'BOP-411104', 340, 3_600]] },
  { name: 'Sunset Shores Motel', industry: 'Hospitality', city: 'Holland', contact: 'Ken Ishida', cls: 'SMALL_COMMERCIAL', producer: 'ben',
    policies: [['Commercial Property', 'Huron Indemnity', 'CP-702811', 75, 8_200]] },
  { name: 'Keystone Tech Solutions', industry: 'Technology', city: 'Lansing', contact: 'Alicia Romero', cls: 'MIDDLE_MARKET', producer: 'ben',
    policies: [['Cyber Liability', 'Midwest Specialty', 'CY-30218', 150, 9_900], ['Professional Liability', 'Midwest Specialty', 'PL-551744', 150, 12_100]] },
  { name: 'Red Barn Farm Market', industry: 'Agriculture', city: 'Traverse City', contact: 'Ezra Lind', cls: 'SMALL_COMMERCIAL',
    policies: [['Farm Owners', 'Great Lakes Mutual', 'FO-20155', 185, 4_450]] },
  { name: 'Clearwater Plumbing & Heating', industry: 'Construction', city: 'Kalamazoo', contact: 'Marcus Webb', cls: 'SMALL_COMMERCIAL', producer: 'dana',
    policies: [['General Liability', 'Great Lakes Mutual', 'GL-411230', 210, 6_300]] },
  { name: 'Lighthouse Learning Center', industry: 'Education', city: 'Grand Rapids', contact: 'Nora Bishop', cls: 'SMALL_COMMERCIAL',
    policies: [['General Liability', 'Midwest Specialty', 'GL-551850', 305, 5_100], ['Abuse & Molestation', 'Midwest Specialty', 'AM-7702', 305, 2_400]] },
];

// ── The import files (fixed dates, as an export would carry) ──

const EPIC_HEADERS = ['Lookup Code', 'Account Name', 'Address', 'City', 'State', 'Zip', 'Phone', 'Email', 'Producer', 'Policy Number', 'Line of Business', 'Writing Company', 'Effective Date', 'Expiration Date', 'Annual Premium', 'Policy Status'];
/** An Applied Epic style policy list: one row per policy. */
export const EPIC_ROWS: string[][] = [
  ['ACMEW-01', 'Acme Welding & Fabrication', '410 Industrial Dr', 'Grand Rapids', 'MI', '49503', '(616) 555-0141', 'office@acmewelding.example', 'Kowalski, Dana', 'GL-912001', 'General Liability', 'Northshore Casualty', '03/01/2027', '03/01/2028', '$12,480.00', 'Active'],
  ['ACMEW-01', 'Acme Welding & Fabrication', '410 Industrial Dr', 'Grand Rapids', 'MI', '49503', '(616) 555-0141', 'office@acmewelding.example', 'Kowalski, Dana', 'WC-912002', 'Workers Compensation', 'Wolverine Workers Comp', '03/01/2027', '03/01/2028', '$26,900.00', 'Active'],
  ['BAYPT-01', 'Bay Point Apartments', '22 Shoreline Ave', 'Muskegon', 'MI', '49440', '(231) 555-0187', 'manager@baypoint.example', 'Ortiz, Ben', 'CP-912010', 'Commercial Property', 'Huron Indemnity', '04/15/2027', '04/15/2028', '$31,250.00', 'Active'],
  ['BAYPT-01', 'Bay Point Apartments', '22 Shoreline Ave', 'Muskegon', 'MI', '49440', '(231) 555-0187', 'manager@baypoint.example', 'Ortiz, Ben', 'GL-912011', 'General Liability', 'Northshore Casualty', '04/15/2027', '04/15/2028', '$8,700.00', 'Active'],
  ['BAYPT-01', 'Bay Point Apartments', '22 Shoreline Ave', 'Muskegon', 'MI', '49440', '(231) 555-0187', 'manager@baypoint.example', 'Ortiz, Ben', 'UMB-912012', 'Umbrella', 'Midwest Specialty', '04/15/2027', '04/15/2028', '$5,400.00', 'Active'],
  ['CEDRK-01', 'Cedar Rock Coffee Roasters', '7 Front St', 'Traverse City', 'MI', '49684', '(231) 555-0112', 'hello@cedarrock.example', 'Kowalski, Dana', 'BOP-912020', 'Business Owners', 'Great Lakes Mutual', '02/01/2027', '02/01/2028', '$2,980.00', 'Active'],
  ['DUNEE-01', 'Dune Edge Electrical', '88 Lakeshore Blvd', 'Holland', 'MI', '49423', '(616) 555-0168', 'jobs@duneedge.example', 'Ortiz, Ben', 'GL-912030', 'General Liability', 'Midwest Specialty', '05/01/2027', '05/01/2028', '$9,150.00', 'Active'],
  ['DUNEE-01', 'Dune Edge Electrical', '88 Lakeshore Blvd', 'Holland', 'MI', '49423', '(616) 555-0168', 'jobs@duneedge.example', 'Ortiz, Ben', 'CA-912031', 'Commercial Auto', 'Northshore Casualty', '05/01/2027', '05/01/2028', '$7,600.00', 'Active'],
  ['ELMWD-01', 'Elmwood Family Practice', '150 Elm St', 'Lansing', 'MI', '48933', '(517) 555-0190', 'admin@elmwoodfp.example', 'Kowalski, Dana', 'PL-912040', 'Professional Liability', 'Midwest Specialty', '06/01/2027', '06/01/2028', '$15,700.00', 'Active'],
  ['FRNTR-01', 'Frontier Trucking Co', '900 Depot Rd', 'Kalamazoo', 'MI', '49007', '(269) 555-0133', 'dispatch@frontier.example', 'Ortiz, Ben', 'CA-912050', 'Commercial Auto', 'Northshore Casualty', '01/15/2027', '01/15/2028', '$88,400.00', 'Active'],
  ['FRNTR-01', 'Frontier Trucking Co', '900 Depot Rd', 'Kalamazoo', 'MI', '49007', '(269) 555-0133', 'dispatch@frontier.example', 'Ortiz, Ben', 'IM-912051', 'Motor Truck Cargo', 'Huron Indemnity', '01/15/2027', '01/15/2028', '$10,200.00', 'Active'],
  ['GLDNH-01', 'Golden Hour Photography', '3 Main St', 'Holland', 'MI', '49423', '(616) 555-0109', 'studio@goldenhour.example', 'Fischer, Paul', 'BOP-912060', 'Business Owners', 'Great Lakes Mutual', '03/20/2027', '03/20/2028', '$1,450.00', 'Active'],
  ['HILLT-01', 'Hilltop Daycare', '61 Ridge Rd', 'Grand Rapids', 'MI', '49505', '(616) 555-0175', 'care@hilltop.example', 'Kowalski, Dana', 'GL-912070', 'General Liability', 'Midwest Specialty', '07/01/2027', '07/01/2028', '$4,300.00', 'Active'],
  ['HILLT-01', 'Hilltop Daycare', '61 Ridge Rd', 'Grand Rapids', 'MI', '49505', '(616) 555-0175', 'care@hilltop.example', 'Kowalski, Dana', 'AM-912071', 'Abuse & Molestation', 'Midwest Specialty', '07/01/2027', '07/01/2028', '$1,900.00', 'Quoted'],
  ['INDGO-01', 'Indigo Print Shop', '19 Cass Ave', 'Lansing', 'MI', '48912', '(517) 555-0122', 'orders@indigoprint.example', 'Ortiz, Ben', 'BOP-912080', 'Business Owners', 'Great Lakes Mutual', '02/10/2027', '02/10/2028', '$2,200.00', 'Cancelled'],
  ['JUNPR-01', 'Juniper Yoga Studio', '5 Bay St', 'Traverse City', 'MI', '49686', '(231) 555-0158', 'namaste@juniper.example', 'Kowalski, Dana', 'BOP-912090', 'Business Owners', 'Great Lakes Mutual', '08/01/2027', '13/45/2028', '$1,250.00', 'Active'],
  ['KNGFR-01', 'Kingfisher Outfitters', '240 River Rd', 'Muskegon', 'MI', '49441', '(231) 555-0144', 'shop@kingfisher.example', 'Ortiz, Ben', 'BOP-912100', 'Business Owners', 'Great Lakes Mutual', '05/15/2027', '05/15/2028', '$3,150.00', 'Reinstated'],
  // Already in the book: one policy the book has, one it doesn't.
  ['MAPLE-01', 'Maple Street Bakery', '12 Maple St', 'Grand Rapids', 'MI', '49503', '(616) 555-0100', 'rosa@maplestreet.example', 'Kowalski, Dana', 'BOP-410022', 'Business Owners', 'Great Lakes Mutual', '01/01/2027', '01/01/2028', '$3,850.00', 'Active'],
  ['MAPLE-01', 'Maple Street Bakery', '12 Maple St', 'Grand Rapids', 'MI', '49503', '(616) 555-0100', 'rosa@maplestreet.example', 'Kowalski, Dana', 'CA-912110', 'Commercial Auto', 'Northshore Casualty', '01/01/2027', '01/01/2028', '$2,640.00', 'Active'],
];

const HAWKSOFT_HEADERS = ['Client Code', 'Client Name', 'Contact', 'Business Type', 'Address 1', 'City', 'State', 'Zip', 'Policy #', 'Coverage', 'Carrier', 'Eff Date', 'Exp Date', 'Premium', 'Status', 'Agent'];
type HawkRow = [code: string, name: string, contact: string, type: string, address: string, city: string, zip: string, policy: string, coverage: string, carrier: string, eff: string, exp: string, premium: number, status: string, agent: string];
/** A HawkSoft style client export: dates and premiums as real spreadsheet values. */
export const HAWKSOFT_ROWS: HawkRow[] = [
  ['5001', 'Northern Lights Bistro', 'Elsa Berg', 'Restaurant', '77 Harbor St', 'Holland', '49423', 'BOP-930001', 'Business Owners', 'Great Lakes Mutual', '2027-02-01', '2028-02-01', 4_120, 'Active', 'Dana Kowalski'],
  ['5001', 'Northern Lights Bistro', 'Elsa Berg', 'Restaurant', '77 Harbor St', 'Holland', '49423', 'LL-930002', 'Liquor Liability', 'Midwest Specialty', '2027-02-01', '2028-02-01', 3_300, 'Active', 'Dana Kowalski'],
  ['5002', 'Prairie Wind Solar', 'Caleb Stone', 'Contractor', '400 Energy Way', 'Lansing', '48906', 'GL-930010', 'General Liability', 'Northshore Casualty', '2027-03-15', '2028-03-15', 17_800, 'Active', 'Ben Ortiz'],
  ['5002', 'Prairie Wind Solar', 'Caleb Stone', 'Contractor', '400 Energy Way', 'Lansing', '48906', 'WC-930011', 'Workers Compensation', 'Wolverine Workers Comp', '2027-03-15', '2028-03-15', 29_400, 'Active', 'Ben Ortiz'],
  ['5002', 'Prairie Wind Solar', 'Caleb Stone', 'Contractor', '400 Energy Way', 'Lansing', '48906', 'IM-930012', 'Contractors Equipment', 'Huron Indemnity', '2027-03-15', '2028-03-15', 6_150, 'Active', 'Ben Ortiz'],
  ['5003', 'Quarry Lane Stoneworks', 'Hugo Ferris', 'Manufacturing', '9 Quarry Ln', 'Kalamazoo', '49001', 'CP-930020', 'Commercial Property', 'Huron Indemnity', '2027-04-01', '2028-04-01', 11_900, 'Active', 'Ben Ortiz'],
  ['5004', 'Rosewood Chiropractic', 'Dr. Tia Grant', 'Healthcare', '18 Rose Ave', 'Grand Rapids', '49506', 'PL-930030', 'Professional Liability', 'Midwest Specialty', '2027-01-20', '2028-01-20', 5_600, 'Active', 'Dana Kowalski'],
  ['5004', 'Rosewood Chiropractic', 'Dr. Tia Grant', 'Healthcare', '18 Rose Ave', 'Grand Rapids', '49506', 'BOP-930031', 'Business Owners', 'Great Lakes Mutual', '2027-01-20', '2028-01-20', 2_450, 'Active', 'Dana Kowalski'],
  ['5005', 'Silver Birch Cabinetry', 'Leo Novak', 'Manufacturing', '300 Mill St', 'Traverse City', '49684', 'GL-930040', 'General Liability', 'Northshore Casualty', '2027-05-10', '2028-05-10', 7_350, 'Active', 'Ben Ortiz'],
  ['5006', 'Tidewater Boat Rentals', 'June Alvarez', 'Marine services', '1 Pier Rd', 'Muskegon', '49440', 'MOL-930050', 'Marina Operators Liability', 'Huron Indemnity', '2027-04-25', '2028-04-25', 13_200, 'Active', 'Dana Kowalski'],
  ['5006', 'Tidewater Boat Rentals', 'June Alvarez', 'Marine services', '1 Pier Rd', 'Muskegon', '49440', 'IM-930051', 'Watercraft', 'Huron Indemnity', '2027-04-25', '2028-04-25', 8_900, 'Active', 'Dana Kowalski'],
  ['5007', 'Upland Veterinary Hospital', 'Dr. Omar Haddad', 'Healthcare', '55 Upland Dr', 'Lansing', '48911', 'PL-930060', 'Professional Liability', 'Midwest Specialty', '2027-06-01', '2028-06-01', 6_700, 'Active', 'Ben Ortiz'],
  ['5008', 'Valley Forge Ironworks', 'Ray Mitchell', 'Manufacturing', '700 Forge Rd', 'Grand Rapids', '49504', 'GL-930070', 'General Liability', 'Midwest Specialty', '2027-07-15', '2028-07-15', 21_300, 'Active', 'Dana Kowalski'],
  ['5008', 'Valley Forge Ironworks', 'Ray Mitchell', 'Manufacturing', '700 Forge Rd', 'Grand Rapids', '49504', 'WC-930071', 'Workers Compensation', 'Wolverine Workers Comp', '2027-07-15', '2028-07-15', 44_800, 'Active', 'Dana Kowalski'],
  ['5009', 'Westwind Travel Agency', 'Pia Larsen', 'Services', '2 Market Sq', 'Holland', '49423', 'BOP-930080', 'Business Owners', 'Great Lakes Mutual', '2027-02-28', '2028-02-28', 1_780, 'Active', 'Ben Ortiz'],
  ['5010', 'Yellow Pine Lodge', 'Arlo James', 'Hospitality', '400 Forest Rd', 'Traverse City', '49686', 'CP-930090', 'Commercial Property', 'Huron Indemnity', '2027-05-30', '2028-05-30', 15_600, 'Active', 'Ben Ortiz'],
];

/** What the files hold, for the walkthrough and the tests. */
export const TEST_FILE_FACTS = {
  epic: { fileName: 'lakeshore-epic-policy-list.csv', rows: EPIC_ROWS.length, accounts: 12, newAccounts: 9, newPolicies: 16, errors: 2, duplicates: 1, unknownProducer: 'Fischer, Paul' },
  hawksoft: { fileName: 'lakeshore-hawksoft-client-export.xlsx', rows: HAWKSOFT_ROWS.length, accounts: 10, headerRow: 4 },
} as const;

const csvCell = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
const xmlText = (v: string) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
/** Excel's day number for a YYYY-MM-DD date (1900 system). */
const excelSerial = (iso: string) => Math.round((Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) - Date.UTC(1899, 11, 30)) / DAY);
const columnName = (i: number) => (i < 26 ? String.fromCharCode(65 + i) : String.fromCharCode(64 + Math.floor(i / 26)) + String.fromCharCode(65 + (i % 26)));

/** A minimal Excel workbook: text inline, dates and premiums as numbers with date and currency formats. */
function workbook(sheetName: string, rows: (string | { date: string } | { money: number })[][]): Uint8Array {
  const sheetRows = rows.map((cells, r) => {
    const xml = cells.map((v, c) => {
      const ref = `${columnName(c)}${r + 1}`;
      if (typeof v === 'string') return v ? `<c r="${ref}" t="inlineStr"><is><t>${xmlText(v)}</t></is></c>` : '';
      if ('date' in v) return `<c r="${ref}" s="1"><v>${excelSerial(v.date)}</v></c>`;
      return `<c r="${ref}" s="2"><v>${v.money}</v></c>`;
    }).join('');
    return `<row r="${r + 1}">${xml}</row>`;
  }).join('');
  const files: Record<string, Uint8Array> = {
    '[Content_Types].xml': strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>'),
    '_rels/.rels': strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'),
    'xl/workbook.xml': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${xmlText(sheetName)}" sheetId="1" r:id="rId1"/></sheets></workbook>`),
    'xl/_rels/workbook.xml.rels': strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>'),
    'xl/styles.xml': strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="1"><numFmt numFmtId="164" formatCode="mm/dd/yyyy"/></numFmts><fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="4" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs></styleSheet>'),
    'xl/worksheets/sheet1.xml': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${sheetRows}</sheetData></worksheet>`),
  };
  // A fixed time, so the same data always gives the same file.
  return zipSync(files, { mtime: new Date('2027-01-04T09:00:00Z') });
}

/** The two AMS export files, ready to upload on the agency's Import page. */
export function testAgencyFiles(): { name: string; bytes: Uint8Array }[] {
  const csv = [EPIC_HEADERS, ...EPIC_ROWS].map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
  const xlsx = workbook('Policies', [
    ['Lakeshore Insurance Group (test)'],
    ['Client policy export, run 01/04/2027'],
    [],
    HAWKSOFT_HEADERS,
    ...HAWKSOFT_ROWS.map(([code, name, contact, type, address, city, zip, policy, coverage, carrier, eff, exp, premium, status, agent]) =>
      [code, name, contact, type, address, city, 'MI', zip, policy, coverage, carrier, { date: eff }, { date: exp }, { money: premium }, status, agent]),
  ]);
  return [
    { name: TEST_FILE_FACTS.epic.fileName, bytes: strToU8(csv) },
    { name: TEST_FILE_FACTS.hawksoft.fileName, bytes: xlsx },
  ];
}

// ── Seeding ──

export interface TestLogin { view: string; who: string; email: string }

/**
 * Creates the test agency and its Desk team. Refuses if anything on this
 * domain already exists (remove it first, with `removeDemo(db, domain)`).
 */
export async function seedTestAgency(db: Db, opts: { password: string; domain?: string; now?: Date }) {
  const domain = opts.domain ?? TEST_AGENCY_DOMAIN;
  const now = opts.now ?? new Date();
  const existing = await findDemo(db, domain);
  if (existing.agencies.length || existing.users.length) {
    throw new Error(`The test agency already exists (${existing.agencies.length} agencies, ${existing.users.length} people). Remove it first.`);
  }
  if (opts.password.length < 12) throw new Error('Use a password of at least 12 characters.');

  await ensureDeskDefaults(db);
  const pods = Object.fromEntries((await db.pod.findMany({ where: { isActive: true } })).map((p) => [p.code, p]));
  for (const code of ['SERVICE_AMS', 'RENEWALS', 'NEW_BUSINESS', 'QA']) {
    if (!pods[code]) throw new Error(`The default pod ${code} is missing or switched off.`);
  }
  const positions = Object.fromEntries((await db.deskPosition.findMany({ where: { isActive: true } })).map((p) => [p.code, p]));
  for (const code of ['COO', 'DIRECTOR_AGENCY_OPS', 'SENIOR_AM', 'AM', 'DIRECTOR_VIRTUAL_OPS', 'POD_LEADER', 'VA']) {
    if (!positions[code]) throw new Error(`The position ${code} is missing or switched off. Run npm run db:seed:desk.`);
  }
  const growth = await db.deskPlan.findUnique({ where: { code: 'GROWTH' } });
  if (!growth) throw new Error('The Growth plan is missing. Run npm run db:seed:desk.');

  const passwordHash = await hashPassword(opts.password);
  const logins: TestLogin[] = [];
  const person = async (view: string, local: string, firstName: string, lastName: string, role: UserRole, extra: { agencyId?: string; bookAccess?: 'ALL' | 'ASSIGNED' } = {}) => {
    const email = `${local}@${domain}`;
    const user = await db.user.create({
      data: { email, firstName, lastName, role, passwordHash, mustChangePassword: false, isActive: true, agencyId: extra.agencyId ?? null, bookAccess: extra.bookAccess ?? null },
    });
    logins.push({ view, who: `${firstName} ${lastName}`, email });
    return user;
  };
  const hold = (userId: string, ...codes: string[]) =>
    db.deskPositionHolder.createMany({ data: codes.map((code) => ({ userId, positionId: positions[code].id, assignedById: null })) });
  const reportsTo = (userId: string, managerId: string) => db.deskReportingLine.create({ data: { userId, managerId } });

  // ── The Desk team, one in every position, with the client's reporting lines ──
  const coo = await person('COO', 'avery.coo', 'Avery', 'Lindgren', 'DESK_ADMIN');
  const dao = await person('Director of Agency Operations', 'morgan.dao', 'Morgan', 'Ellery', 'ACCOUNT_MANAGER');
  const sam = await person('Senior Account Manager', 'renee.sam', 'Renee', 'Castillo', 'ACCOUNT_MANAGER');
  const am = await person('Account Manager', 'theo.am', 'Theo', 'Brandt', 'ACCOUNT_MANAGER');
  const dvo = await person('Director of Virtual Operations', 'jordan.dvo', 'Jordan', 'Achebe', 'DESK_VA');
  const lead = await person('Pod Leader', 'sofia.lead', 'Sofia', 'Marquez', 'DESK_VA');
  const vaService = await person('VA (Service / AMS)', 'eli.va', 'Eli', 'Navarro', 'DESK_VA');
  const vaRenewals = await person('VA (Renewals)', 'maya.va', 'Maya', 'Fontaine', 'DESK_VA');
  const vaNewBiz = await person('VA (New business)', 'kai.va', 'Kai', 'Morrison', 'DESK_VA');
  await hold(coo.id, 'COO');
  await hold(dao.id, 'DIRECTOR_AGENCY_OPS');
  await hold(sam.id, 'SENIOR_AM');
  await hold(am.id, 'AM');
  await hold(dvo.id, 'DIRECTOR_VIRTUAL_OPS');
  await hold(lead.id, 'POD_LEADER', 'VA');
  for (const va of [vaService, vaRenewals, vaNewBiz]) await hold(va.id, 'VA');
  await reportsTo(dao.id, coo.id);
  await reportsTo(sam.id, dao.id);
  await reportsTo(am.id, sam.id);
  await reportsTo(dvo.id, coo.id);
  await reportsTo(lead.id, dvo.id);
  for (const va of [vaService, vaRenewals, vaNewBiz]) await reportsTo(va.id, lead.id);
  await db.podMember.createMany({
    data: [
      ...['SERVICE_AMS', 'RENEWALS', 'NEW_BUSINESS'].map((code) => ({ podId: pods[code].id, userId: lead.id, isLead: true })),
      { podId: pods.SERVICE_AMS.id, userId: vaService.id },
      { podId: pods.RENEWALS.id, userId: vaRenewals.id },
      { podId: pods.NEW_BUSINESS.id, userId: vaNewBiz.id },
      { podId: pods.QA.id, userId: am.id },
    ],
  });

  // ── The agency ──
  const agency = await db.agency.create({
    data: {
      name: TEST_AGENCY_NAME, primaryEmail: `office.lakeshore@${domain}`, phone: '(616) 555-0199', deskEnabled: true, deskEnabledAt: new Date(now.getTime() - 30 * DAY),
      amsSystem: 'APPLIED_EPIC' as AmsSystem,
      deskInstructions: 'Test agency for the pre-launch walkthrough. Certificates copy the producer; renewal summaries go to the Owner / Admin.',
    },
  });
  await ensureCommercialGlForm(db, agency.id);
  const owner = await person('Agency Owner / Admin', 'claire.owner', 'Claire', 'Donovan', 'ADMIN', { agencyId: agency.id });
  const csr = await person('Agency CSR (whole book)', 'pat.csr', 'Pat', 'Guerrero', 'CSR', { agencyId: agency.id, bookAccess: 'ALL' });
  const dana = await person('Agency Producer', 'dana.producer', 'Dana', 'Kowalski', 'AGENT', { agencyId: agency.id });
  const ben = await person('Agency Producer', 'ben.producer', 'Ben', 'Ortiz', 'AGENT', { agencyId: agency.id });

  await db.agencyDeskAssignment.create({ data: { agencyId: agency.id, primaryAmId: am.id, backupAmId: sam.id } });
  await db.agencyDeskPlan.create({ data: { agencyId: agency.id, planId: growth.id, startsOn: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)) } });
  // Named people only, so no one outside the test team is let in to its work.
  await db.agencyPodAccess.createMany({
    data: [
      ...['SERVICE_AMS', 'RENEWALS', 'NEW_BUSINESS'].map((code) => ({ agencyId: agency.id, podId: pods[code].id, userId: lead.id })),
      { agencyId: agency.id, podId: pods.SERVICE_AMS.id, userId: vaService.id },
      { agencyId: agency.id, podId: pods.RENEWALS.id, userId: vaRenewals.id },
      { agencyId: agency.id, podId: pods.NEW_BUSINESS.id, userId: vaNewBiz.id },
      { agencyId: agency.id, podId: pods.QA.id, userId: am.id },
    ],
  });
  // Approval before billable overage work; standard overages approved automatically within the limits.
  await db.agencyOverageSettings.create({
    data: { agencyId: agency.id, requireApproval: true, autoStandard: true, perRequestLimitCents: 25_000, monthlyLimitCents: 100_000, authoriserIds: [owner.id, csr.id], updatedById: am.id },
  });

  // ── The book ──
  const day = (offset: number) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + offset));
  const producers = { dana: dana.id, ben: ben.id };
  let policies = 0;
  for (const a of TEST_BOOK) {
    const local = a.contact.replace(/^Dr\.\s*/, '').split(' ')[0].toLowerCase();
    const insured = await db.insuredAccount.create({
      data: {
        agencyId: agency.id, name: a.name, nameKey: insuredNameKey(a.name), industry: a.industry, city: a.city, state: 'MI',
        contactName: a.contact, contactEmail: `${local}@${domain}`, createdById: owner.id,
      },
    });
    for (const [lineOfBusiness, carrierName, policyNumber, expiresIn, premium] of a.policies) {
      await db.policy.create({
        data: {
          agencyId: agency.id, insuredId: insured.id, lineOfBusiness, carrierName, policyNumber, createdById: owner.id,
          effectiveDate: day(expiresIn - 365), expirationDate: day(expiresIn), premiumCents: BigInt(premium * 100),
          status: expiresIn < 0 ? 'EXPIRED' : 'ACTIVE',
        },
      });
      policies += 1;
    }
    if (a.producer) await db.insuredAssignment.create({ data: { agencyId: agency.id, insuredId: insured.id, userId: producers[a.producer], role: 'PRODUCER', createdById: owner.id } });
    await db.accountClassification.create({ data: { agencyId: agency.id, insuredId: insured.id, serviceClass: a.cls, setById: am.id, setAt: now } });
  }

  return { logins, agency: { id: agency.id, name: agency.name }, accounts: TEST_BOOK.length, policies };
}
