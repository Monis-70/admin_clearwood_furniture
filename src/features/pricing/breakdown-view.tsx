'use client';

import type { PriceBreakdown, PricingTraceStep } from '@shared/types/pricing';

import { Badge } from '@/components/ui/badge';
import { formatPercent } from '@/lib/format/percent';

import { formatRupees } from '../catalog/model';

import { CHANNEL_LABELS } from './lookups';

const signedRupees = (paise: number) =>
  paise < 0 ? `− ${formatRupees(-paise)}` : formatRupees(paise);

/**
 * The API's price breakdown, line by line: every figure is the engine's. Nothing here adds,
 * subtracts or recomputes; it only lays out the components the API returned.
 */
export function BreakdownView({
  breakdown,
  names = {},
}: {
  breakdown: PriceBreakdown;
  names?: Readonly<Record<string, string>>;
}) {
  return (
    <div className="flex flex-col gap-4">
      {breakdown.lines.map((line) => (
        <section
          key={line.lineId}
          aria-label={`Line: ${names[line.productId] ?? 'product'}`}
          className="rounded-md border"
        >
          <header className="flex flex-wrap items-baseline justify-between gap-2 border-b px-3 py-2">
            <span className="font-medium">
              {names[line.productId] ?? 'Product'} × {line.qty}
            </span>
            <span className="text-sm text-muted-foreground">
              Unit {formatRupees(line.baseUnitPaise)} → {formatRupees(line.unitPricePaise)}
            </span>
          </header>
          <table className="w-full text-sm">
            <caption className="sr-only">Price components</caption>
            <tbody>
              {line.components.map((component, index) => (
                <tr key={`${component.code}-${index}`} className="border-b last:border-0">
                  <td className="px-3 py-1.5">{component.label}</td>
                  <td className="tabular px-3 py-1.5 text-right">
                    {signedRupees(component.amountPaise)}
                  </td>
                </tr>
              ))}
              <tr className="border-t font-medium">
                <td className="px-3 py-1.5">
                  GST {formatPercent(line.taxRateBp)} on {formatRupees(line.taxablePaise)}
                </td>
                <td className="tabular px-3 py-1.5 text-right">{formatRupees(line.taxPaise)}</td>
              </tr>
              <tr className="font-semibold">
                <td className="px-3 py-1.5">Line total</td>
                <td className="tabular px-3 py-1.5 text-right">{formatRupees(line.totalPaise)}</td>
              </tr>
            </tbody>
          </table>
        </section>
      ))}
      {breakdown.components.length > 0 ? (
        <section aria-label="Cart-level components" className="rounded-md border">
          <h4 className="border-b px-3 py-2 text-sm font-medium">Applied to the whole cart</h4>
          <ul className="text-sm">
            {breakdown.components.map((component, index) => (
              <li
                key={`${component.code}-${index}`}
                className="flex justify-between border-b px-3 py-1.5 last:border-0"
              >
                <span>{component.label}</span>
                <span className="tabular">{signedRupees(component.amountPaise)}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 rounded-md border bg-muted/30 p-3 text-sm">
        <dt>Subtotal</dt>
        <dd className="tabular text-right">{formatRupees(breakdown.subtotalPaise)}</dd>
        <dt>Discounts</dt>
        <dd className="tabular text-right">{signedRupees(-breakdown.discountPaise)}</dd>
        <dt>Delivery</dt>
        <dd className="tabular text-right">{deliveryText(breakdown)}</dd>
        <dt>
          GST{' '}
          <span className="text-muted-foreground">
            ({breakdown.placeOfSupply.isIntraState ? 'CGST + SGST' : 'IGST'}
            {breakdown.placeOfSupply.isFallback ? ', default place of supply' : ''})
          </span>
        </dt>
        <dd className="tabular text-right">{formatRupees(breakdown.taxPaise)}</dd>
        {breakdown.roundingPaise !== 0 ? (
          <>
            <dt>Rounding</dt>
            <dd className="tabular text-right">{signedRupees(breakdown.roundingPaise)}</dd>
          </>
        ) : null}
        <dt className="font-semibold">Total</dt>
        <dd className="tabular text-right font-semibold">
          {formatRupees(breakdown.grandTotalPaise)}
        </dd>
      </dl>
      <p className="text-xs text-muted-foreground">
        {breakdown.pricesIncludeTax ? 'Prices include GST.' : 'GST is added to prices.'}
        {breakdown.appliedCouponCode ? ` Coupon ${breakdown.appliedCouponCode} applied.` : ''}
      </p>
    </div>
  );
}

/** BC-44 (1fd85fd): a delivery the breakdown prices at nothing reads Free. */
export function deliveryText(
  breakdown: Pick<PriceBreakdown, 'components' | 'shippingPaise'>,
): string {
  const free = breakdown.components?.some(
    (component) => component.code.startsWith('SHIP_') && component.amountPaise === 0,
  );
  return free ? 'Free' : formatRupees(breakdown.shippingPaise);
}

/** The engine's step kinds in its calculation order, in words (UX-68). */
const KINDS: readonly (readonly [string, string])[] = [
  ['base', 'Base price'],
  ['pricelist', 'Price list'],
  ['tier', 'Quantity price'],
  ['adjustment', 'Price rules, the lowest priority number first'],
  ['customization', 'Customisation'],
  ['customergroup', 'Customer group'],
  ['discountrule', 'Automatic discounts'],
  ['coupon', 'Coupon'],
  ['shipping', 'Delivery'],
];
const KIND_RANK = new Map(KINDS.map(([kind], at) => [kind, at]));
const KIND_WORDS = new Map(KINDS);

/** "L1:adjustment" → line L1, kind adjustment: the engine prefixes every line step with its line. */
function parseStep(step: string): { line: string | null; kind: string } {
  const at = step.lastIndexOf(':');
  return {
    line: at > 0 ? step.slice(0, at) : null,
    kind: (at > 0 ? step.slice(at + 1) : step).replace(/_/g, '').toLowerCase(),
  };
}

/** The engine's reasons with their cut-offs in words (UX-68); any other reason as written. */
export function reasonWords(reason: string): string {
  const least = /^needs qty >= (\d+)$/.exec(reason);
  if (least) return `needs at least ${least[1]} in the line`;
  const most = /^needs qty <= (\d+)$/.exec(reason);
  if (most) return `allows at most ${most[1]} in the line`;
  if (reason === 'outside its date window') return 'outside its dates';
  const channel = /^applies to the (\w+) channel$/.exec(reason);
  if (channel) return `only for ${CHANNEL_LABELS[channel[1]!] ?? channel[1]} orders`;
  return reason;
}

interface TraceGroup {
  key: string;
  title: string;
  kinds: { kind: string; steps: PricingTraceStep[] }[];
}

function groupTrace(
  trace: readonly PricingTraceStep[],
  breakdown: PriceBreakdown | undefined,
  names: Readonly<Record<string, string>>,
): TraceGroup[] {
  const lines = new Map(
    (breakdown?.lines ?? []).map((line) => [
      line.lineId,
      `${names[line.productId] ?? 'Product'} × ${line.qty}`,
    ]),
  );
  const order = [...lines.keys()];
  const byGroup = new Map<string, Map<string, PricingTraceStep[]>>();
  for (const step of trace) {
    const { line, kind } = parseStep(step.step);
    const key = line ?? '';
    if (line && !order.includes(line)) order.push(line);
    const kinds = byGroup.get(key) ?? new Map<string, PricingTraceStep[]>();
    kinds.set(kind, [...(kinds.get(kind) ?? []), step]);
    byGroup.set(key, kinds);
  }
  return [...order, '']
    .filter((key) => byGroup.has(key))
    .map((key) => ({
      key,
      title: key === '' ? 'Whole cart' : (lines.get(key) ?? `Line ${key}`),
      kinds: [...byGroup.get(key)!.entries()]
        .sort(([a], [b]) => (KIND_RANK.get(a) ?? KINDS.length) - (KIND_RANK.get(b) ?? KINDS.length))
        .map(([kind, steps]) => ({ kind, steps })),
    }));
}

/**
 * Every rule the engine considered and why it did or did not apply, grouped by cart line and then
 * by step in the engine's order (UX-68). `collisions` marks rules the server reports as colliding.
 */
export function TraceView({
  trace,
  breakdown,
  names = {},
  collisions,
}: {
  trace: readonly PricingTraceStep[];
  breakdown?: PriceBreakdown;
  names?: Readonly<Record<string, string>>;
  collisions?: ReadonlyMap<string, readonly string[]>;
}) {
  if (trace.length === 0)
    return <p className="text-sm text-muted-foreground">No rules were considered.</p>;
  return (
    <div role="group" aria-label="Rules considered" className="flex flex-col gap-3">
      {groupTrace(trace, breakdown, names).map((group) => (
        <section key={group.key} aria-label={group.title} className="rounded-md border">
          <h4 className="border-b px-3 py-2 text-sm font-medium">{group.title}</h4>
          {group.kinds.map(({ kind, steps }) => (
            <div key={kind} className="border-b last:border-0">
              <p className="px-3 pt-2 text-xs font-medium text-muted-foreground">
                {KIND_WORDS.get(kind) ?? kind}
              </p>
              <ol
                aria-label={`${group.title}: ${KIND_WORDS.get(kind) ?? kind}`}
                className="flex flex-col divide-y text-sm"
              >
                {steps.map((step, index) => {
                  const collidesWith = step.ruleId ? collisions?.get(step.ruleId) : undefined;
                  return (
                    <li
                      key={`${step.ruleId ?? 'step'}-${index}`}
                      className="flex flex-wrap items-center gap-2 px-3 py-2"
                    >
                      <Badge tone={step.matched ? 'success' : 'neutral'}>
                        {step.matched ? 'Applied' : 'Skipped'}
                      </Badge>
                      <span className="font-medium">{step.ruleName}</span>
                      {step.reason ? (
                        <span className="text-muted-foreground">{reasonWords(step.reason)}</span>
                      ) : null}
                      {collidesWith?.length ? (
                        <Badge tone="warning">
                          Collides with {collidesWith.map((name) => `“${name}”`).join(', ')}
                        </Badge>
                      ) : null}
                      {step.amountPaise !== undefined ? (
                        <span className="tabular ml-auto">{signedRupees(step.amountPaise)}</span>
                      ) : null}
                    </li>
                  );
                })}
              </ol>
            </div>
          ))}
        </section>
      ))}
    </div>
  );
}

/** Rule id → the names of the rules it collides with, from the server's conflicts read. */
export function collisionsOf(
  pairs: readonly { adjustmentIds: readonly string[]; names: readonly string[] }[] | undefined,
): ReadonlyMap<string, readonly string[]> {
  const map = new Map<string, string[]>();
  for (const pair of pairs ?? []) {
    pair.adjustmentIds.forEach((id, at) => {
      const others = pair.names.filter((_, other) => other !== at);
      map.set(id, [...(map.get(id) ?? []), ...others]);
    });
  }
  return map;
}
