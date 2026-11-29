/**
 * Module 55: pricing an overage from the price list (client, 24 Nov 2026).
 * Pure: no server imports, so the screens can share it.
 *
 * A request's type picks its price line. The line's basis picks one of its
 * two amounts: standard / complex from the request's complexity, or small
 * commercial / middle-market from its classification. A plan may have its own
 * amounts (Complete's remarketing). Rush adds the line's surcharge. Complex /
 * Custom work is priced individually, so it gets no list amount.
 */
import type { ChargePricing, PriceBasis, ServiceClass, TaskComplexity, TaskType } from '@prisma/client';

export const PRICE_LIMITS = {
  /** $100,000 for one unit: anything above is a typing error. */
  cents: 10_000_000,
  rushPercent: 500,
} as const;

export const PRICE_BASIS_LABELS: Record<PriceBasis, { basis: string; low: string; high: string }> = {
  COMPLEXITY: { basis: 'Standard / complex', low: 'Standard', high: 'Complex' },
  CLASSIFICATION: { basis: 'Small commercial / middle-market', low: 'Small commercial', high: 'Middle-market' },
};

export const CHARGE_PRICING_LABELS: Record<ChargePricing, string> = {
  LISTED: 'List price',
  MINIMUM: '"From" price: the least it costs, to be reviewed',
  CUSTOM: 'Complex / Custom: priced individually',
  UNPRICED: 'No price applies',
};

export interface PriceLine {
  id: string;
  taskTypes: TaskType[];
  basis: PriceBasis;
  lowCents: number | null;
  highCents: number | null;
  lowIsFrom: boolean;
  highIsFrom: boolean;
  rushPercent: number;
  isActive: boolean;
  planPrices: { planId: string; lowCents: number | null; highCents: number | null }[];
}

export interface ChargeWork {
  type: TaskType;
  complexity: TaskComplexity;
  rush: boolean;
  billableUnits: number;
}

export type ChargeReason = 'LISTED' | 'FROM' | 'CUSTOM' | 'NO_PRICE_LINE' | 'NO_CLASSIFICATION' | 'NO_AMOUNT';

export interface Charge {
  pricing: ChargePricing;
  priceId: string | null;
  /** Which of the line's two amounts applied. */
  tier: 'low' | 'high' | null;
  /** One unit, rush included. */
  unitCents: number | null;
  cents: number | null;
  reason: ChargeReason;
}

/** The active line pricing a request type, if any. */
export const lineFor = (lines: readonly PriceLine[], type: TaskType): PriceLine | undefined =>
  lines.find((l) => l.isActive && l.taskTypes.includes(type));

export function priceCharge(lines: readonly PriceLine[], work: ChargeWork, serviceClass: ServiceClass | null, planId: string | null): Charge {
  const line = lineFor(lines, work.type);
  const none = (pricing: ChargePricing, reason: ChargeReason, tier: Charge['tier'] = null): Charge =>
    ({ pricing, priceId: line?.id ?? null, tier, unitCents: null, cents: null, reason });
  // Complex / Custom is priced individually, whatever the list says.
  if (serviceClass === 'COMPLEX_CUSTOM') return none('CUSTOM', 'CUSTOM');
  if (!line) return none('UNPRICED', 'NO_PRICE_LINE');

  let tier: 'low' | 'high';
  if (line.basis === 'COMPLEXITY') tier = work.complexity === 'COMPLEX' ? 'high' : 'low';
  else if (serviceClass === 'MIDDLE_MARKET') tier = 'high';
  else if (serviceClass === 'SMALL_COMMERCIAL') tier = 'low';
  else return none('UNPRICED', 'NO_CLASSIFICATION');

  const own = planId ? line.planPrices.find((p) => p.planId === planId) : undefined;
  const amount = tier === 'high' ? (own?.highCents ?? line.highCents) : (own?.lowCents ?? line.lowCents);
  if (amount === null) return none('UNPRICED', 'NO_AMOUNT', tier);

  const unitCents = Math.round(amount * (100 + (work.rush ? line.rushPercent : 0)) / 100);
  const from = tier === 'high' ? line.highIsFrom : line.lowIsFrom;
  return {
    pricing: from ? 'MINIMUM' : 'LISTED', priceId: line.id, tier, unitCents,
    cents: unitCents * Math.max(1, work.billableUnits), reason: from ? 'FROM' : 'LISTED',
  };
}
