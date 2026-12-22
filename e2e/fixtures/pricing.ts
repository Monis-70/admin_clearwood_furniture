import type { PriceComponentKind } from '../../src/contracts/shared/enums';
import {
  priceAdjustmentCreateSchema,
  priceAdjustmentUpdateSchema,
} from '../../src/contracts/shared/schemas/catalogAdmin';
import { simulateSchema, type SimulateInput } from '../../src/contracts/shared/schemas/pricing';
import type { PriceAdjustmentConflictDto } from '../../src/contracts/shared/types/catalogAdmin';
import type {
  CouponAppliesTo,
  DiscountAction,
  LineBreakdown,
  PriceBreakdown,
  PriceComponent,
  PricingSettings,
  PricingSimulation,
  PricingTraceStep,
  RuleCondition,
  RuleConditionGroup,
  TaxSplit,
} from '../../src/contracts/shared/types/pricing';
import type { TaxClassRow } from '../../src/features/catalog/taxonomy/api';
import type { PriceAdjustmentRow } from '../../src/features/pricing/api';
import type { PincodeRow, RateRow, ZoneRow } from '../../src/features/pricing/delivery-api';
import type {
  CouponDetail,
  CouponRedemptionRow,
  CouponRow,
  CustomerGroupRow,
  GroupMemberRow,
} from '../../src/features/pricing/promotions-api';
import type {
  DiscountEvaluation,
  DiscountRuleRow,
  PriceListItemRow,
  PriceListRow,
  ProductPricingExplanation,
  TierPriceRow,
} from '../../src/features/pricing/rules-api';
import { endpoints } from '../../src/lib/api/endpoints';
import type { FakeApi, FakeReply } from '../fake-api';

import { ago, ahead, all, notFound, paginate, pick, recorded, rupees } from './kit';
import {
  ADMINS,
  BRANDS,
  CUSTOMERS,
  PRODUCTS,
  categoryById,
  productById,
  type ProductRef,
} from './reference';

/**
 * The fixture world for the pricing, priceAdjustments and taxClasses registry modules: GST classes
 * and the pricing settings, price rules (with the overlaps the conflicts panel reports), price
 * lists and quantity tiers, automatic discounts, coupons with their redemptions, customer groups
 * with their members, and delivery zones, rates and pincodes. Products, categories, brands and
 * customers are reference.ts's, so every screen names the same sofa and the same customer.
 */
export function registerPricing(api: FakeApi): void {
  const world = createWorld();
  const pricing = endpoints.pricing;

  /* Tax & GST */
  api.serve(endpoints.taxClasses.list, (call) =>
    paginate(
      [...world.taxClasses].sort(taxOrder).map((row) => recorded(row, ['createdAt', 'deletedAt'])),
      call,
      {
        search: (row) => [row.code, row.name, row.hsnCode],
        filters: { isActive: (row, value) => String(row.isActive) === value },
      },
    ),
  );
  api.serve(pricing.settings, () => ({ data: world.settings }));

  /* Price rules (also the product editor's Pricing tab, by productId) */
  api.serve(endpoints.priceAdjustments.list, (call) =>
    paginate(
      [...world.adjustments].sort(byPriority).map((row) => ({
        // The stored row's fields the screens do not read (U6).
        customerGroupId: null,
        channel: 'ALL',
        conditionsJson: null,
        ...recorded(row, ['createdAt', 'deletedAt']),
        ...productNames(row.productId, row.variantId),
      })),
      call,
      {
        search: (row) => [row.name, row.note],
        filters: {
          scope: (row, value) => row.scope === value,
          productId: (row, value) => row.productId === value,
          variantId: (row, value) => row.variantId === value,
          categoryId: (row, value) => row.categoryId === value,
        },
      },
    ),
  );
  api.serve(endpoints.priceAdjustments.conflicts, (call) =>
    all(conflictsOf(world.adjustments), call),
  );
  // Writes land in the world, so the list, the conflicts and the productId filter show them.
  api.serve(endpoints.priceAdjustments.create, ({ body }) => createAdjustment(world, body));
  api.serve(endpoints.priceAdjustments.update, ({ params, body }) =>
    updateAdjustment(world, params.id, body),
  );
  api.serve(endpoints.priceAdjustments.remove, ({ params }) => {
    const index = world.adjustments.findIndex((row) => row.id === params.id);
    if (index < 0) return notFound('Price adjustment');
    world.adjustments.splice(index, 1);
    return { data: { id: params.id, deleted: true } };
  });

  /* Price simulator, the product editor's "Explain price" and the "Test rules" dialog */
  api.serve(pricing.simulate, ({ body }) => {
    const input = simulateSchema.safeParse(body);
    return input.success ? simulate(world, input.data) : invalid('body', input.error.issues);
  });
  api.serve(pricing.evaluateDiscountRules, ({ body }) => {
    const input = simulateSchema.safeParse(body);
    return input.success ? evaluateRules(world, input.data) : invalid('body', input.error.issues);
  });

  /* Price lists & tiers */
  api.serve(pricing.priceLists, (call) =>
    paginate(
      [...world.priceLists].sort((a, b) => b.priority - a.priority || a.name.localeCompare(b.name)),
      call,
      {
        search: (row) => [row.code, row.name],
        filters: {
          customerGroupId: (row, value) => row.customerGroupId === value,
          channel: (row, value) => row.channel === value,
        },
      },
    ),
  );
  api.serve(pricing.priceListItems, (call) =>
    world.priceLists.some((list) => list.id === call.params.id)
      ? all(
          world.priceListItems.filter((item) => item.priceListId === call.params.id),
          call,
        )
      : notFound('Price list'),
  );
  api.serve(pricing.tierPrices, (call) =>
    paginate(
      [...world.tiers]
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        .map((row) => ({
          ...recorded(row, ['createdAt', 'deletedAt']),
          // 8435dc7: a tier row's version, sent back with an edit (A-170).
          version: 1,
          ...productNames(row.productId, row.variantId),
        })),
      call,
      {
        filters: {
          productId: (row, value) => row.productId === value,
          variantId: (row, value) => row.variantId === value,
          customerGroupId: (row, value) => row.customerGroupId === value,
        },
      },
    ),
  );
  api.serve(pricing.explain, ({ params }) => {
    const explanation = explainProduct(world, params.id);
    return explanation ? { data: explanation } : notFound('Product');
  });

  /* Automatic discounts */
  api.serve(pricing.discountRules, (call) =>
    paginate([...world.discountRules].sort(byPriority), call, {
      search: (row) => [row.code, row.name],
      filters: {
        scope: (row, value) => row.scope === value,
        isActive: (row, value) => String(row.isActive) === value,
      },
    }),
  );

  /* Coupons */
  api.serve(pricing.coupons, (call) =>
    paginate(
      [...world.coupons]
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .map((row) => recorded(row, ['deletedAt'])),
      call,
      {
        search: (row) => [row.code, row.name, row.description],
        filters: {
          type: (row, value) => row.type === value,
          isActive: (row, value) => String(row.isActive) === value,
          activeOnly: (row, value) => value !== 'true' || couponIsLive(row),
        },
      },
    ),
  );
  api.serve(pricing.coupon, ({ params }) => {
    const coupon = world.coupons.find((row) => row.id === params.id);
    return coupon
      ? { data: recorded(couponDetail(world, coupon), ['deletedAt']) }
      : notFound('Coupon');
  });
  api.serve(pricing.couponRedemptions, (call) =>
    world.coupons.some((row) => row.id === call.params.id)
      ? all(
          world.redemptions
            .filter((row) => row.couponId === call.params.id)
            .sort((a, b) => b.reservedAt.localeCompare(a.reservedAt)),
          call,
        )
      : notFound('Coupon'),
  );

  /* Customer groups (also every customer-group picker, with limit=100) */
  api.serve(pricing.customerGroups, (call) =>
    paginate(
      [...world.groups]
        .sort(
          (a, b) =>
            Number(b.isDefault) - Number(a.isDefault) ||
            b.priority - a.priority ||
            a.name.localeCompare(b.name),
        )
        .map((row) => recorded(row, ['createdAt', 'deletedAt'])),
      call,
      {
        search: (row) => [row.code, row.name],
        filters: { isActive: (row, value) => String(row.isActive) === value },
      },
    ),
  );
  api.serve(pricing.groupMembers, (call) =>
    world.groups.some((group) => group.id === call.params.id)
      ? all(
          world.members
            .filter((row) => row.groupId === call.params.id)
            .sort((a, b) => b.assignedAt.localeCompare(a.assignedAt)),
          call,
        )
      : notFound('Customer group'),
  );

  /* Delivery charges */
  const zonePriority = (zoneId: string) =>
    world.zones.find((zone) => zone.id === zoneId)?.priority ?? Number.MAX_SAFE_INTEGER;
  api.serve(pricing.zones, (call) =>
    all(
      [...world.zones]
        .sort((a, b) => a.priority - b.priority)
        .map((row) => recorded(row, ['createdAt', 'deletedAt'])),
      call,
    ),
  );
  api.serve(pricing.rates, (call) => {
    const zoneId = call.url.searchParams.get('zoneId');
    return all(
      world.rates
        .filter((row) => !zoneId || row.zoneId === zoneId)
        .sort((a, b) => zonePriority(a.zoneId) - zonePriority(b.zoneId) || a.priority - b.priority)
        .map((row) => recorded(row, ['createdAt', 'deletedAt'])),
      call,
    );
  });
  api.serve(pricing.pincodes, (call) => {
    // The API reads zoneId unvalidated: an unknown zone simply has no pincodes.
    const zoneId = call.url.searchParams.get('zoneId');
    return all(
      world.pincodes
        .filter((row) => !zoneId || row.zoneId === zoneId)
        .sort((a, b) => a.pincode.localeCompare(b.pincode))
        .map((row) => recorded(row, ['createdAt', 'updatedAt'])),
      call,
    );
  });
}

/* ------------------------------------------------------------------ the world */

interface PricingWorld {
  taxClasses: TaxClassRow[];
  settings: PricingSettings;
  groups: CustomerGroupRow[];
  members: GroupMemberRow[];
  priceLists: PriceListRow[];
  priceListItems: PriceListItemRow[];
  tiers: TierPriceRow[];
  adjustments: PriceAdjustmentRow[];
  /** The number the next created price rule takes (`adj_<n>`); ids are never reused. */
  nextAdjustment: number;
  discountRules: DiscountRuleRow[];
  /** The typed conditions behind each rule's conditionsJson. */
  ruleConditions: Map<string, RuleConditionGroup>;
  /** The typed actions behind each rule's actionsJson. */
  ruleActions: Map<string, DiscountAction[]>;
  coupons: CouponRow[];
  /** The typed scope behind each coupon's appliesToJson. */
  couponTargets: Map<string, CouponAppliesTo | null>;
  redemptions: CouponRedemptionRow[];
  zones: ZoneRow[];
  rates: RateRow[];
  pincodes: PincodeRow[];
}

/** A fresh world per test: tests may change it without touching another test's data. */
function createWorld(): PricingWorld {
  const groups = buildGroups();
  const { priceLists, priceListItems } = buildPriceLists();
  const { discountRules, ruleConditions, ruleActions } = buildDiscountRules();
  const { coupons, couponTargets, redemptions } = buildCoupons();
  const { zones, rates, pincodes } = buildDelivery();
  const adjustments = buildAdjustments();
  return {
    taxClasses: buildTaxClasses(),
    settings: buildSettings(),
    groups,
    members: buildMembers(groups),
    priceLists,
    priceListItems,
    tiers: buildTiers(),
    adjustments,
    nextAdjustment: adjustments.length + 1,
    discountRules,
    ruleConditions,
    ruleActions,
    coupons,
    couponTargets,
    redemptions,
    zones,
    rates,
    pincodes,
  };
}

/* ------------------------------------------------------------------- helpers */

const NOW_ISO = ago(0);
/** 00:00 IST on the day `offset` days from today (negative: before today). */
const midnight = (offset: number) => ago(-offset, 10, 30);
/** 23:59 IST on the day `offset` days from today (negative: before today). */
const lastMinute = (offset: number) => ago(-offset - 1, 10, 31);

const started = (row: { startsAt: string | null }) => !row.startsAt || row.startsAt <= NOW_ISO;
const ended = (row: { endsAt: string | null }) => Boolean(row.endsAt && row.endsAt <= NOW_ISO);

const byPriority = <T extends { priority: number; name: string }>(a: T, b: T) =>
  a.priority - b.priority || a.name.localeCompare(b.name);

function product(id: string): ProductRef {
  const found = productById(id);
  if (!found) throw new Error(`e2e/fixtures/reference.ts has no product ${id}`);
  return found;
}

/** "Trikon Rosewood Swing Chair": a product's name without its long finish suffix. */
const shortName = (id: string) => product(id).name.split(' with ')[0];

/** A category and its ancestors, nearest first (category rules inherit down the tree). */
function lineage(categoryId: string): string[] {
  const out: string[] = [];
  let current = categoryById(categoryId);
  while (current && out.length < 8) {
    out.push(current.id);
    current = current.parentId ? categoryById(current.parentId) : undefined;
  }
  return out;
}

/** Products on sale (stages 0–2 are live in reference.ts). */
const LIVE = PRODUCTS.filter((p) => p.stage <= 2);
/** Live furniture: everything live except the ₹99 care kit. */
const FURNITURE = LIVE.filter((p) => p.categoryId !== 'cat_care');
/** Live furniture in any of these categories or their subcategories. */
const furnitureIn = (...categoryIds: string[]) =>
  FURNITURE.filter((p) => lineage(p.categoryId).some((id) => categoryIds.includes(id)));
/** Every product in these categories, live or not (tiers are set up before a launch too). */
const anyIn = (...categoryIds: string[]) =>
  PRODUCTS.filter((p) => lineage(p.categoryId).some((id) => categoryIds.includes(id)));

/** A shop price ("₹38,199") `offBp` basis points below `paise` (negative: above it). */
function charm(paise: number, offBp: number): number {
  const amount = (paise / 100) * (1 - offBp / 10_000);
  const step = amount >= 1_000 ? 100 : 10;
  return rupees(Math.max(99, Math.round(amount / step) * step - 1));
}

const admin = (id: string) => ADMINS.find((row) => row.id === id)?.name ?? 'an admin';

/* ----------------------------------------------------------------- tax & GST */

/** Products the catalog world leaves without a tax class (it flags them on the product). */
const UNTAXED = new Set(['prd_4', 'prd_10', 'prd_46']);

/**
 * The tax class of a reference product, as the catalog world assigns `taxClassId`: mirrors carry
 * `tax_gst12`, three products none, everything else the default `tax_gst18`.
 */
function taxClassOf(p: ProductRef): string | null {
  if (UNTAXED.has(p.id)) return null;
  return p.sku.split('-')[1] === 'MIR' ? 'tax_gst12' : 'tax_gst18';
}

const taxOrder = (a: TaxClassRow, b: TaxClassRow) =>
  Number(b.isDefault) - Number(a.isDefault) ||
  Number(b.isActive) - Number(a.isActive) ||
  b.rateBp - a.rateBp ||
  a.name.localeCompare(b.name);

function buildTaxClasses(): TaxClassRow[] {
  const rows: [string, string, string, number, string | null, Partial<TaxClassRow>?][] = [
    ['tax_gst18', 'GST_18', 'Furniture and furnishings', 1800, '9403', { isDefault: true }],
    ['tax_gst12', 'GST_12', 'Mirrors and handcrafted decor', 1200, '7009'],
    ['tax_seating', 'GST_18_SEATING', 'Sofas and seating', 1800, '9401'],
    ['tax_bedding', 'GST_18_BEDDING', 'Mattresses and bedding', 1800, '9404'],
    ['tax_lighting', 'GST_18_LIGHTING', 'Lamps and lighting', 1800, '9405'],
    ['tax_care', 'GST_18_CARE', 'Polishes and care kits', 1800, '3405'],
    ['tax_services', 'GST_18_SERVICES', 'Assembly and installation', 1800, '9987'],
    ['tax_delivery', 'GST_18_DELIVERY', 'Delivery charges', 1800, '9965'],
    ['tax_cane', 'GST_5_CANE', 'Cane and bamboo furniture', 500, '9401'],
    ['tax_textiles', 'GST_5_TEXTILES', 'Cushion covers and furnishings', 500, '6304'],
    ['tax_nil', 'GST_0_NIL', 'Gift cards (nil-rated)', 0, null],
    ['tax_export', 'GST_0_EXPORT', 'Exports under LUT (zero-rated)', 0, null, { isActive: false }],
    [
      'tax_old_28',
      'GST_28_LUXURY',
      'Imported luxury furniture (old 28% slab)',
      2800,
      '9403',
      { isActive: false },
    ],
  ];
  return rows.map(([id, code, name, rateBp, hsnCode, extra], index) => ({
    id,
    code,
    name,
    rateBp,
    hsnCode,
    isDefault: false,
    isActive: true,
    updatedAt: ago(41 + index * 23, index % 9, (index * 13) % 60),
    ...extra,
  }));
}

function buildSettings(): PricingSettings {
  return {
    pricesIncludeTax: true,
    // ISO codes, as every address and the place-of-supply logic use them (Karnataka).
    sellerStateCode: 'KA',
    defaultPlaceOfSupply: 'KA',
    shippingTaxable: true,
    shippingTaxRateBp: 1800,
    roundTotalToRupee: true,
    freeShippingThresholdPaise: rupees(25_000),
    showSavingsBadge: true,
    minOrderValuePaise: rupees(499),
    // 559eabe: the class delivery is taxed at (the default class here).
    shippingTaxClassCode: 'GST_18',
  };
}

/**
 * UX-71 (BC-62, be1ae5a): the product a price row is for, as the API joins it to the row; a
 * variant row names its product too (`var_20_2` is the second variant of `prd_20`).
 */
function productNames(productId: string | null, variantId: string | null) {
  const [, owner, nth] = variantId?.split('_') ?? [];
  const product = productById(productId ?? (owner ? `prd_${owner}` : ''));
  return {
    productName: product?.name ?? null,
    productSku: product?.sku ?? null,
    variantSku: product && nth ? `${product.sku}-${nth}` : null,
  };
}

/* ----------------------------------------------------------- customer groups */

const GROUPS: [string, string, string, number, number | null, boolean?][] = [
  ['cg_retail', 'RETAIL', 'Retail shoppers', 0, null],
  ['cg_employees', 'EMPLOYEES', 'ClearWood employees', 1000, 2500],
  ['cg_staff_family', 'STAFF_FAMILY', "Employees' families", 990, 1500],
  ['cg_franchise', 'FRANCHISE', 'Franchise showrooms', 960, 2200],
  ['cg_dealers_blr', 'DEALERS_BENGALURU', 'Dealers · Bengaluru', 950, 2000],
  ['cg_dealers_mum', 'DEALERS_MUMBAI', 'Dealers · Mumbai', 940, 2000],
  ['cg_dealers_ncr', 'DEALERS_DELHI_NCR', 'Dealers · Delhi NCR', 930, 1800],
  ['cg_dealers_hyd', 'DEALERS_HYDERABAD', 'Dealers · Hyderabad', 920, 1800],
  ['cg_dealers_kol', 'DEALERS_KOLKATA', 'Dealers · Kolkata', 910, 1800, false],
  ['cg_trade', 'TRADE_PARTNERS', 'Trade partners', 900, 1500],
  ['cg_vip', 'VIP_CONCIERGE', 'VIP clients (concierge)', 870, 1000],
  ['cg_hospitality', 'HOSPITALITY', 'Hotels and restaurants', 850, 1800],
  ['cg_coworking', 'CO_WORKING', 'Co-working operators', 820, 1500],
  ['cg_designers', 'INTERIOR_DESIGNERS', 'Interior designers', 800, 1200],
  ['cg_architects', 'ARCHITECTS', 'Architects', 780, 1000],
  ['cg_schools', 'SCHOOLS', 'Schools and colleges', 720, 1200],
  ['cg_newhome', 'NEW_HOME_BUYERS', 'New-home buyers', 700, 1000],
  ['cg_pg', 'PG_HOSTELS', 'PG and hostel operators', 680, 1400],
  ['cg_techpark', 'TECH_PARK_EMPLOYEES', 'Tech park employee programme', 650, 700],
  ['cg_corporate', 'CORPORATE_GIFTING', 'Corporate gifting', 600, 800],
  ['cg_govt', 'GOVERNMENT', 'Government buyers', 550, null],
  ['cg_defence', 'DEFENCE', 'Defence and paramilitary personnel', 500, 1000],
  ['cg_wedding', 'WEDDING_REGISTRY', 'Wedding registry', 450, 500],
  ['cg_seniors', 'SENIOR_CITIZENS', 'Senior citizens', 400, 500],
  ['cg_platinum', 'CLUB_PLATINUM', 'ClearWood Club · Platinum', 330, 750],
  ['cg_gold', 'CLUB_GOLD', 'ClearWood Club · Gold', 320, 500],
  ['cg_silver', 'CLUB_SILVER', 'ClearWood Club · Silver', 310, 300],
  ['cg_creators', 'CREATORS', 'Creators and influencers', 300, 2000, false],
  ['cg_returning', 'RETURNING', 'Returning customers', 200, 200],
  ['cg_students', 'STUDENTS', 'Students', 150, 500, false],
];

const GROUP_NOTES: Record<string, string> = {
  cg_retail: 'Guests and customers without a group: base prices and public offers only.',
  cg_employees: 'Staff purchase scheme: up to three orders a year, delivered to a home address.',
  cg_staff_family: 'Spouses, parents and children registered by an employee.',
  cg_franchise: 'Transfer prices for the Mysuru, Kochi and Coimbatore franchise stores.',
  cg_dealers_blr: 'Authorised dealers billed from the Hoskote warehouse.',
  cg_dealers_mum: 'Authorised dealers billed from the Bhiwandi warehouse.',
  cg_dealers_ncr: 'Authorised dealers in Delhi, Gurugram and Noida.',
  cg_dealers_kol: 'Paused while the Kolkata distributor agreement is renewed.',
  cg_trade: 'Resellers with a signed trade agreement and a GSTIN on file.',
  cg_vip: 'Clients served by the concierge desk; prices agreed per order.',
  cg_hospitality: 'Bulk fit-outs for hotels, cafés and restaurants.',
  cg_coworking: 'Desks, chairs and storage for managed offices.',
  cg_designers: 'Verified designers buying for client projects.',
  cg_architects: 'Practices that specify ClearWood pieces in their drawings.',
  cg_newhome: 'Referred by our builder tie-ups at handover.',
  cg_pg: 'Beds, wardrobes and desks in bulk for paying-guest homes.',
  cg_techpark: 'Employees of partner companies in Manyata and Whitefield tech parks.',
  cg_govt: 'Priced from the GeM rate contract; no group discount.',
  cg_defence: 'Serving and retired personnel with a valid ID card.',
  cg_wedding: 'Couples with an active registry, and their guests.',
  cg_seniors: 'Customers aged 60 and above.',
  cg_platinum: 'Spent ₹5,00,000 or more in the last 12 months.',
  cg_gold: 'Spent ₹2,00,000 or more in the last 12 months.',
  cg_silver: 'Spent ₹75,000 or more in the last 12 months.',
  cg_creators: 'Paused after the Diwali 2026 campaign.',
  cg_returning: 'Two or more delivered orders.',
  cg_students: 'Not launched yet: kept for the 2027 back-to-college plan.',
};

function buildGroups(): CustomerGroupRow[] {
  return GROUPS.map(([id, code, name, priority, discountBp, isActive], index) => ({
    id,
    code,
    name,
    description: GROUP_NOTES[id] ?? null,
    isDefault: id === 'cg_retail',
    priority,
    discountBp,
    isActive: isActive ?? true,
    version: 1 + (index % 4),
    updatedAt: ago(3 + index * 9, index % 11, (index * 7) % 60),
  }));
}

/** Each customer in one group, every third one also in a ClearWood Club tier. */
function buildMembers(groups: readonly CustomerGroupRow[]): GroupMemberRow[] {
  const assignable = groups.filter(
    (group) => !group.isDefault && group.id !== 'cg_students' && !group.code.startsWith('CLUB_'),
  );
  const tiers = ['cg_platinum', 'cg_gold', 'cg_silver'];
  const rows: GroupMemberRow[] = [];
  CUSTOMERS.forEach((customer, index) => {
    const memberships = [pick(assignable, index * 7).id];
    if (index % 3 === 0) memberships.push(pick(tiers, index / 3));
    for (const groupId of memberships) {
      rows.push({
        id: `cgm_${rows.length + 1}`,
        customerId: customer.id,
        groupId,
        assignedAt: ago(
          2 + ((index * 37 + rows.length * 11) % 290),
          (index * 5) % 24,
          (index * 13) % 60,
        ),
      });
    }
  });
  return rows;
}

/* ---------------------------------------------------------- price lists & tiers */

interface ListSpec {
  id: string;
  code: string;
  name: string;
  group: string | null;
  channel: string;
  priority: number;
  /** Day offsets from today for startsAt / endsAt. */
  starts?: number;
  ends?: number;
  isActive?: boolean;
  products: readonly ProductRef[];
  offBp: number;
  minQty?: number;
  /** Variant-only prices, as an import sets them. */
  variants?: string[];
}

function buildPriceLists(): { priceLists: PriceListRow[]; priceListItems: PriceListItemRow[] } {
  const specs: ListSpec[] = [
    {
      id: 'pl_trade_2026',
      code: 'TRADE_2026',
      name: 'Trade price list 2026',
      group: 'cg_trade',
      channel: 'B2B',
      priority: 900,
      starts: -340,
      ends: 24,
      products: [...FURNITURE.slice(0, 11), product('prd_64')],
      offBp: 1500,
      variants: ['var_2_2', 'var_8_2'],
    },
    {
      id: 'pl_trade_2025',
      code: 'TRADE_2025',
      name: 'Trade price list 2025',
      group: 'cg_trade',
      channel: 'B2B',
      priority: 890,
      starts: -705,
      ends: -341,
      isActive: false,
      products: FURNITURE.slice(0, 8),
      offBp: 1400,
    },
    {
      id: 'pl_franchise',
      code: 'FRANCHISE_TRANSFER',
      name: 'Franchise transfer prices',
      group: 'cg_franchise',
      channel: 'B2B',
      priority: 960,
      products: FURNITURE.slice(4, 16),
      offBp: 2200,
    },
    {
      id: 'pl_dealers_blr',
      code: 'DEALERS_BLR',
      name: 'Dealer prices · Bengaluru',
      group: 'cg_dealers_blr',
      channel: 'B2B',
      priority: 950,
      products: furnitureIn('cat_sofas', 'cat_beds', 'cat_wardrobes'),
      offBp: 2000,
    },
    {
      id: 'pl_dealers_mum',
      code: 'DEALERS_MUM',
      name: 'Dealer prices · Mumbai',
      group: 'cg_dealers_mum',
      channel: 'B2B',
      priority: 940,
      products: furnitureIn('cat_living'),
      offBp: 2000,
    },
    {
      id: 'pl_dealers_ncr',
      code: 'DEALERS_NCR',
      name: 'Dealer prices · Delhi NCR',
      group: 'cg_dealers_ncr',
      channel: 'B2B',
      priority: 930,
      products: furnitureIn('cat_dining'),
      offBp: 1800,
    },
    {
      id: 'pl_dealers_hyd',
      code: 'DEALERS_HYD',
      name: 'Dealer prices · Hyderabad',
      group: 'cg_dealers_hyd',
      channel: 'B2B',
      priority: 920,
      products: furnitureIn('cat_bedroom'),
      offBp: 1800,
    },
    {
      id: 'pl_dealers_kol',
      code: 'DEALERS_KOL',
      name: 'Dealer prices · Kolkata',
      group: 'cg_dealers_kol',
      channel: 'B2B',
      priority: 910,
      isActive: false,
      products: furnitureIn('cat_study'),
      offBp: 1800,
    },
    {
      id: 'pl_staff',
      code: 'STAFF_PRICES',
      name: 'Staff prices',
      group: 'cg_employees',
      channel: 'ALL',
      priority: 1000,
      products: FURNITURE.slice(0, 10),
      offBp: 2500,
    },
    {
      id: 'pl_hospitality',
      code: 'HOSPITALITY_Q4_2026',
      name: 'Hotel and restaurant projects · Oct–Dec',
      group: 'cg_hospitality',
      channel: 'B2B',
      priority: 850,
      starts: -67,
      ends: 24,
      products: furnitureIn('cat_dining', 'cat_accent'),
      offBp: 1800,
      minQty: 5,
    },
    {
      id: 'pl_coworking',
      code: 'COWORKING_FITOUTS',
      name: 'Co-working fit-outs',
      group: 'cg_coworking',
      channel: 'B2B',
      priority: 820,
      products: furnitureIn('cat_study', 'cat_accent'),
      offBp: 1500,
      minQty: 10,
    },
    {
      id: 'pl_designers',
      code: 'DESIGNER_2026',
      name: 'Interior designer prices 2026',
      group: 'cg_designers',
      channel: 'ALL',
      priority: 800,
      starts: -340,
      ends: 24,
      products: FURNITURE.slice(10, 22),
      offBp: 1200,
    },
    {
      id: 'pl_architects',
      code: 'ARCHITECT_SPEC',
      name: 'Architect specification prices',
      group: 'cg_architects',
      channel: 'ALL',
      priority: 780,
      products: FURNITURE.slice(16, 22),
      offBp: 1000,
    },
    {
      id: 'pl_schools',
      code: 'SCHOOLS_2026',
      name: 'Schools and colleges',
      group: 'cg_schools',
      channel: 'B2B',
      priority: 720,
      products: furnitureIn('cat_study'),
      offBp: 1200,
      minQty: 20,
    },
    {
      id: 'pl_newhome',
      code: 'NEW_HOME_PACKAGES',
      name: 'New-home packages',
      group: 'cg_newhome',
      channel: 'ALL',
      priority: 700,
      products: furnitureIn('cat_sofas', 'cat_beds', 'cat_wardrobes', 'cat_dining_tables'),
      offBp: 1000,
    },
    {
      id: 'pl_pg',
      code: 'PG_BULK_BEDS',
      name: 'PG and hostel bulk beds',
      group: 'cg_pg',
      channel: 'B2B',
      priority: 680,
      products: furnitureIn('cat_bedroom', 'cat_desks'),
      offBp: 1400,
      minQty: 6,
    },
    {
      id: 'pl_corporate',
      code: 'CORPORATE_GIFTING',
      name: 'Corporate gifting catalogue',
      group: 'cg_corporate',
      channel: 'B2B',
      priority: 600,
      starts: -30,
      ends: 55,
      products: furnitureIn('cat_decor'),
      offBp: 800,
      minQty: 25,
    },
    {
      id: 'pl_govt',
      code: 'GEM_RATE_CONTRACT',
      name: 'GeM rate contract 2026–27',
      group: 'cg_govt',
      channel: 'B2B',
      priority: 550,
      starts: -250,
      ends: 114,
      products: furnitureIn('cat_study', 'cat_wardrobes'),
      offBp: 1600,
    },
    {
      id: 'pl_defence',
      code: 'DEFENCE_PRICES',
      name: 'Defence personnel prices',
      group: 'cg_defence',
      channel: 'ALL',
      priority: 500,
      products: FURNITURE.slice(2, 8),
      offBp: 1000,
    },
    {
      id: 'pl_wedding',
      code: 'WEDDING_SEASON',
      name: 'Wedding season 2026–27',
      group: 'cg_wedding',
      channel: 'ALL',
      priority: 450,
      starts: -36,
      ends: 83,
      products: furnitureIn('cat_bedroom', 'cat_dining_tables'),
      offBp: 500,
    },
    {
      id: 'pl_platinum',
      code: 'CLUB_PLATINUM',
      name: 'ClearWood Club · Platinum prices',
      group: 'cg_platinum',
      channel: 'WEB',
      priority: 330,
      products: FURNITURE.slice(20, 26),
      offBp: 750,
    },
    {
      id: 'pl_showroom_blr',
      code: 'SHOWROOM_BLR',
      name: 'Showroom prices · Bengaluru',
      group: null,
      channel: 'STORE',
      priority: 300,
      products: FURNITURE.slice(0, 6),
      offBp: 300,
    },
    {
      id: 'pl_showroom_mum',
      code: 'SHOWROOM_MUM',
      name: 'Showroom prices · Mumbai',
      group: null,
      channel: 'STORE',
      priority: 290,
      products: FURNITURE.slice(0, 6),
      offBp: -200,
    },
    {
      id: 'pl_ex_display',
      code: 'EX_DISPLAY_CLEARANCE',
      name: 'Ex-display clearance',
      group: null,
      channel: 'STORE',
      priority: 280,
      starts: -12,
      ends: 10,
      products: ['prd_2', 'prd_8', 'prd_26', 'prd_38', 'prd_50'].map(product),
      offBp: 3500,
    },
    {
      id: 'pl_app',
      code: 'APP_ONLY',
      name: 'App-only prices',
      group: null,
      channel: 'APP',
      priority: 200,
      products: FURNITURE.slice(6, 10),
      offBp: 400,
    },
    {
      id: 'pl_christmas',
      code: 'CHRISTMAS_2026',
      name: 'Christmas and New Year 2026',
      group: null,
      channel: 'WEB',
      priority: 520,
      starts: 13,
      ends: 27,
      products: furnitureIn('cat_dining'),
      offBp: 1000,
    },
    {
      id: 'pl_republic_day',
      code: 'REPUBLIC_DAY_2027',
      name: 'Republic Day sale 2027',
      group: null,
      channel: 'WEB',
      priority: 510,
      starts: 46,
      ends: 52,
      products: [],
      offBp: 0,
    },
    {
      id: 'pl_black_friday',
      code: 'BLACK_FRIDAY_2026',
      name: 'Black Friday weekend 2026',
      group: null,
      channel: 'WEB',
      priority: 505,
      starts: -10,
      ends: -7,
      products: FURNITURE.slice(0, 14),
      offBp: 1800,
    },
    {
      id: 'pl_monsoon',
      code: 'MONSOON_OUTDOOR_2026',
      name: 'Monsoon outdoor sale',
      group: null,
      channel: 'ALL',
      priority: 400,
      starts: -150,
      ends: -130,
      isActive: false,
      products: furnitureIn('cat_outdoor'),
      offBp: 2000,
    },
  ];
  const priceLists = specs.map((spec, index): PriceListRow => ({
    id: spec.id,
    code: spec.code,
    name: spec.name,
    customerGroupId: spec.group,
    channel: spec.channel,
    priority: spec.priority,
    startsAt: spec.starts === undefined ? null : midnight(spec.starts),
    endsAt: spec.ends === undefined ? null : lastMinute(spec.ends),
    isActive: spec.isActive ?? true,
    version: 1 + (index % 5),
    updatedAt: ago(1 + ((index * 13) % 120), (index * 7) % 24, (index * 19) % 60),
  }));
  const priceListItems = specs.flatMap((spec): PriceListItemRow[] => [
    ...spec.products.map((p, index) => ({
      id: `pli_${spec.id.slice(3)}_${index + 1}`,
      priceListId: spec.id,
      productId: p.id,
      variantId: null,
      minQty: spec.minQty ?? 1,
      pricePaise: charm(p.pricePaise, spec.offBp),
    })),
    ...(spec.variants ?? []).map((variantId, index) => {
      const p = product(`prd_${variantId.split('_')[1]}`);
      return {
        id: `pli_${spec.id.slice(3)}_v${index + 1}`,
        priceListId: spec.id,
        productId: null,
        variantId,
        minQty: 1,
        pricePaise: charm(p.pricePaise * 1.08, spec.offBp),
      };
    }),
  ]);
  return { priceLists, priceListItems };
}

interface TierSpec {
  productId: string | null;
  variantId?: string;
  group?: string;
  minQty: number;
  /** A percentage off the price… */
  discountBp?: number;
  /** …or a unit price this far below it. */
  unitOffBp?: number;
  isActive?: boolean;
}

function buildTiers(): TierPriceRow[] {
  const specs: TierSpec[] = [
    { productId: 'prd_1', minQty: 2, discountBp: 400 },
    { productId: 'prd_1', minQty: 5, unitOffBp: 1400, group: 'cg_trade' },
    { productId: 'prd_1', minQty: 10, discountBp: 1800, isActive: false },
    ...anyIn('cat_dining_chairs').flatMap((p): TierSpec[] => [
      { productId: p.id, minQty: 4, unitOffBp: 800 },
      { productId: p.id, minQty: 8, unitOffBp: 1200 },
    ]),
    ...anyIn('cat_bedside').map((p): TierSpec => ({ productId: p.id, minQty: 2, discountBp: 500 })),
    ...anyIn('cat_desks').flatMap((p): TierSpec[] => [
      { productId: p.id, minQty: 10, unitOffBp: 1500, group: 'cg_coworking' },
      { productId: p.id, minQty: 25, unitOffBp: 2000, group: 'cg_coworking' },
    ]),
    ...furnitureIn('cat_beds')
      .slice(0, 3)
      .map((p): TierSpec => ({ productId: p.id, minQty: 6, discountBp: 1000, group: 'cg_pg' })),
    { productId: 'prd_63', minQty: 3, discountBp: 1000 },
    { productId: 'prd_63', minQty: 6, discountBp: 1500 },
    { productId: 'prd_63', minQty: 24, discountBp: 2000, group: 'cg_corporate' },
    ...anyIn('cat_accent').map((p, index): TierSpec => ({
      productId: p.id,
      minQty: 2,
      discountBp: 600,
      isActive: index !== 1,
    })),
    { productId: 'prd_64', minQty: 2, unitOffBp: 500, group: 'cg_hospitality' },
    { productId: null, variantId: 'var_20_2', minQty: 2, discountBp: 300 },
    { productId: null, variantId: 'var_21_2', minQty: 4, unitOffBp: 700 },
  ];
  return specs.map((spec, index) => {
    const base = product(spec.productId ?? `prd_${spec.variantId?.split('_')[1] ?? '1'}`);
    return {
      id: `tier_${index + 1}`,
      productId: spec.productId,
      variantId: spec.variantId ?? null,
      customerGroupId: spec.group ?? null,
      minQty: spec.minQty,
      pricePaise: spec.unitOffBp === undefined ? null : charm(base.pricePaise, spec.unitOffBp),
      discountBp: spec.unitOffBp === undefined ? (spec.discountBp ?? 0) : null,
      isActive: spec.isActive ?? true,
      updatedAt: ago(1 + ((index * 11) % 150), (index * 5) % 24, (index * 23) % 60),
    };
  });
}

/* --------------------------------------------------------------- price rules */

type AdjustmentSpec = Partial<PriceAdjustmentRow> &
  Pick<PriceAdjustmentRow, 'name' | 'scope' | 'adjustmentType' | 'priority'>;

function buildAdjustments(): PriceAdjustmentRow[] {
  const sofa = shortName('prd_1');
  const maharaja = 'Maharaja dining set';
  const specs: AdjustmentSpec[] = [
    {
      name: 'Year-end sale: 8% off sitewide',
      scope: 'GLOBAL',
      adjustmentType: 'PERCENT',
      valueBp: -800,
      priority: 20,
      startsAt: midnight(-2),
      endsAt: lastMinute(24),
      note: 'Matches the Year-end sale banner on the home page.',
    },
    {
      name: 'Year-end clearance: extra 5%',
      scope: 'GLOBAL',
      adjustmentType: 'PERCENT',
      basis: 'RUNNING_SUBTOTAL',
      valueBp: -500,
      priority: 20,
      startsAt: midnight(-1),
      endsAt: lastMinute(24),
      note: `Added by ${admin('adm_3')} for slow-moving stock; check the order against the Year-end sale.`,
    },
    {
      name: 'Diwali festive: 10% off',
      scope: 'GLOBAL',
      adjustmentType: 'PERCENT',
      valueBp: -1000,
      priority: 10,
      startsAt: midnight(-52),
      endsAt: lastMinute(-21),
    },
    {
      name: 'Republic Day sale: 12% off',
      scope: 'GLOBAL',
      adjustmentType: 'PERCENT',
      valueBp: -1200,
      priority: 15,
      startsAt: midnight(46),
      endsAt: lastMinute(52),
    },
    {
      name: 'Raw-material surcharge ×1.03',
      scope: 'GLOBAL',
      adjustmentType: 'MULTIPLIER',
      valueBp: 10_300,
      priority: 90,
      isActive: false,
      note: 'Paused once teak and sheesham prices settled in November.',
    },
    {
      name: 'Sofas: festive 12% off',
      scope: 'CATEGORY',
      adjustmentType: 'PERCENT',
      valueBp: -1200,
      categoryId: 'cat_sofas',
      priority: 30,
      startsAt: midnight(-5),
      endsAt: lastMinute(20),
    },
    {
      name: 'Living room week: 7% off',
      scope: 'CATEGORY',
      adjustmentType: 'PERCENT',
      valueBp: -700,
      categoryId: 'cat_living',
      priority: 30,
      startsAt: midnight(-1),
      endsAt: lastMinute(6),
    },
    {
      name: 'Beds: ₹2,000 off',
      scope: 'CATEGORY',
      adjustmentType: 'FIXED_AMOUNT',
      valuePaise: -rupees(2_000),
      categoryId: 'cat_beds',
      priority: 40,
    },
    {
      name: 'Wardrobes: on-site assembly ₹1,500',
      scope: 'CATEGORY',
      adjustmentType: 'FIXED_AMOUNT',
      valuePaise: rupees(1_500),
      categoryId: 'cat_wardrobes',
      priority: 60,
      note: 'Three-door wardrobes are assembled in the customer’s home.',
    },
    {
      name: 'Dining tables: Christmas 10% off',
      scope: 'CATEGORY',
      adjustmentType: 'PERCENT',
      valueBp: -1000,
      categoryId: 'cat_dining_tables',
      priority: 35,
      startsAt: midnight(13),
      endsAt: lastMinute(26),
    },
    {
      name: 'Outdoor: monsoon 15% off',
      scope: 'CATEGORY',
      adjustmentType: 'PERCENT',
      valueBp: -1500,
      categoryId: 'cat_outdoor',
      priority: 45,
      startsAt: midnight(-150),
      endsAt: lastMinute(-130),
    },
    {
      name: 'Bar cabinets: clearance 20% off',
      scope: 'CATEGORY',
      adjustmentType: 'PERCENT',
      valueBp: -2000,
      categoryId: 'cat_bar',
      priority: 50,
      isActive: false,
      note: 'The category is hidden from the store; kept for its relaunch.',
    },
    {
      name: 'Study: back-to-school 6% off',
      scope: 'CATEGORY',
      adjustmentType: 'PERCENT',
      valueBp: -600,
      categoryId: 'cat_study',
      priority: 55,
      startsAt: midnight(-189),
      endsAt: lastMinute(-160),
    },
    {
      name: 'Lamps: e-waste handling ₹99 per unit',
      scope: 'CATEGORY',
      adjustmentType: 'PER_UNIT',
      valuePaise: rupees(99),
      categoryId: 'cat_lamps',
      priority: 70,
    },
    {
      name: 'Mirrors: fragile handling ₹350 per unit',
      scope: 'CATEGORY',
      adjustmentType: 'PER_UNIT',
      valuePaise: rupees(350),
      categoryId: 'cat_mirrors',
      priority: 72,
    },
    {
      name: 'Decor: Christmas ₹500 off',
      scope: 'CATEGORY',
      adjustmentType: 'FIXED_AMOUNT',
      valuePaise: -rupees(500),
      categoryId: 'cat_decor',
      priority: 74,
      startsAt: midnight(13),
      endsAt: lastMinute(26),
    },
    {
      name: `${sofa}: launch offer`,
      scope: 'PRODUCT',
      adjustmentType: 'FIXED_AMOUNT',
      valuePaise: -rupees(5_000),
      productId: 'prd_1',
      priority: 100,
      startsAt: midnight(-10),
      endsAt: lastMinute(21),
    },
    {
      name: `${sofa}: festive bundle 5% off`,
      scope: 'PRODUCT',
      adjustmentType: 'PERCENT',
      valueBp: -500,
      productId: 'prd_1',
      priority: 100,
      startsAt: midnight(-3),
      endsAt: lastMinute(10),
      note: `Requested by ${admin('adm_2')} for the sofa + coffee table bundle.`,
    },
    {
      name: `${sofa}: pre-launch price`,
      scope: 'PRODUCT',
      adjustmentType: 'FIXED_AMOUNT',
      valuePaise: -rupees(3_000),
      productId: 'prd_1',
      priority: 105,
      startsAt: midnight(-60),
      endsAt: lastMinute(-11),
    },
    {
      name: `${sofa} in walnut and mustard: ₹2,000 off`,
      scope: 'VARIANT',
      adjustmentType: 'FIXED_AMOUNT',
      valuePaise: -rupees(2_000),
      productId: 'prd_1',
      variantId: 'var_1_4',
      priority: 150,
      note: 'The slowest of the five colourways; on backorder from the workshop.',
    },
    {
      name: `${maharaja}: white-glove installation`,
      scope: 'PRODUCT',
      adjustmentType: 'FIXED_AMOUNT',
      valuePaise: rupees(14_999),
      productId: 'prd_64',
      priority: 120,
      note: 'Two carpenters for a day, quoted by the Jodhpur workshop.',
    },
    {
      name: `${maharaja}: Diwali ₹1,00,000 off`,
      scope: 'PRODUCT',
      adjustmentType: 'FIXED_AMOUNT',
      valuePaise: -rupees(1_00_000),
      productId: 'prd_64',
      priority: 121,
      startsAt: midnight(-52),
      endsAt: lastMinute(-21),
    },
    {
      name: 'Care kit: 10% off three or more',
      scope: 'PRODUCT',
      adjustmentType: 'PERCENT',
      valueBp: -1000,
      productId: 'prd_63',
      minQty: 3,
      priority: 130,
    },
    {
      name: `${shortName('prd_14')}: first two at 15% off`,
      scope: 'PRODUCT',
      adjustmentType: 'PERCENT',
      valueBp: -1500,
      productId: 'prd_14',
      maxQty: 2,
      priority: 140,
    },
    {
      name: `${shortName('prd_9')}: 10% off two to four`,
      scope: 'PRODUCT',
      adjustmentType: 'PERCENT',
      valueBp: -1000,
      productId: 'prd_9',
      minQty: 2,
      maxQty: 4,
      priority: 145,
    },
    {
      name: `${shortName('prd_7')}: second finish ₹3,000 off`,
      scope: 'VARIANT',
      adjustmentType: 'FIXED_AMOUNT',
      valuePaise: -rupees(3_000),
      productId: 'prd_7',
      variantId: 'var_7_2',
      priority: 155,
      startsAt: midnight(7),
      endsAt: lastMinute(21),
    },
    {
      name: `${shortName('prd_8')}: soft-close hinges ₹2,400`,
      scope: 'PRODUCT',
      adjustmentType: 'FIXED_AMOUNT',
      valuePaise: rupees(2_400),
      productId: 'prd_8',
      priority: 160,
      isActive: false,
      note: 'Soft-close hinges are standard from the October batch.',
    },
    {
      name: 'Top-grain leather upholstery: ₹8,000 extra',
      scope: 'ATTRIBUTE_VALUE',
      adjustmentType: 'FIXED_AMOUNT',
      valuePaise: rupees(8_000),
      attributeId: 'att_fabric',
      attributeValueId: 'atv_fabric_leather',
      priority: 200,
    },
    {
      name: 'Velvet upholstery: ₹4,500 extra',
      scope: 'ATTRIBUTE_VALUE',
      adjustmentType: 'FIXED_AMOUNT',
      valuePaise: rupees(4_500),
      attributeId: 'att_fabric',
      attributeValueId: 'atv_fabric_velvet',
      priority: 205,
    },
    {
      name: 'Solid teak: 12% extra',
      scope: 'ATTRIBUTE_VALUE',
      adjustmentType: 'PERCENT',
      valueBp: 1200,
      attributeId: 'att_material',
      attributeValueId: 'atv_material_teak',
      priority: 210,
    },
    {
      name: 'Makrana marble top: ₹9,500 extra',
      scope: 'ATTRIBUTE_VALUE',
      adjustmentType: 'FIXED_AMOUNT',
      valuePaise: rupees(9_500),
      attributeId: 'att_top',
      attributeValueId: 'atv_top_marble',
      priority: 215,
    },
    {
      name: 'Rosewood ×1.25',
      scope: 'ATTRIBUTE_VALUE',
      adjustmentType: 'MULTIPLIER',
      valueBp: 12_500,
      basis: 'RUNNING_SUBTOTAL',
      attributeId: 'att_material',
      attributeValueId: 'atv_material_rosewood',
      priority: 220,
    },
    {
      name: 'King size: ₹6,500 extra',
      scope: 'ATTRIBUTE_VALUE',
      adjustmentType: 'FIXED_AMOUNT',
      valuePaise: rupees(6_500),
      attributeId: 'att_bed_size',
      attributeValueId: 'atv_bed_size_king',
      priority: 230,
      isActive: false,
      note: 'Replaced by separate king-size bed products.',
    },
    {
      name: 'Custom dimensions: 15% extra',
      scope: 'CUSTOMIZATION',
      adjustmentType: 'PERCENT',
      valueBp: 1500,
      priority: 300,
    },
    {
      name: 'Brass name plate engraving: ₹1,200',
      scope: 'CUSTOMIZATION',
      adjustmentType: 'FIXED_AMOUNT',
      valuePaise: rupees(1_200),
      priority: 310,
    },
    {
      name: 'Rush made-to-order: ₹2,500',
      scope: 'CUSTOMIZATION',
      adjustmentType: 'FIXED_AMOUNT',
      valuePaise: rupees(2_500),
      priority: 320,
      startsAt: midnight(7),
      note: 'Starts once the second Jodhpur workshop shift begins.',
    },
  ];
  return specs.map((spec, index) => ({
    id: `adj_${index + 1}`,
    basis: 'BASE',
    isActive: true,
    valuePaise: null,
    valueBp: null,
    categoryId: null,
    productId: null,
    variantId: null,
    attributeId: null,
    attributeValueId: null,
    minQty: null,
    maxQty: null,
    startsAt: null,
    endsAt: null,
    note: null,
    version: 1 + (index % 3),
    updatedAt: ago(1 + ((index * 17) % 90), index % 10, (index * 23) % 60),
    ...spec,
  }));
}

/**
 * The price rules that target a reference product directly (`adj_<n>`): what the catalog world's
 * product detail can carry as `priceAdjustmentIds`, so the editor's summary counts the rules its
 * Pricing tab lists.
 */
export function priceAdjustmentIdsFor(productId: string): string[] {
  return buildAdjustments()
    .filter((rule) => rule.productId === productId)
    .map((rule) => rule.id);
}

const overlaps = (a: PriceAdjustmentRow, b: PriceAdjustmentRow) =>
  (a.startsAt ?? '') < (b.endsAt ?? '9999') && (b.startsAt ?? '') < (a.endsAt ?? '9999');

/**
 * Rules the engine cannot order on its own: switched on, not ended, the same scope and priority,
 * and windows that overlap. The window reported is the overlap.
 */
function conflictsOf(rules: readonly PriceAdjustmentRow[]): PriceAdjustmentConflictDto[] {
  const groups = new Map<string, PriceAdjustmentRow[]>();
  for (const rule of rules) {
    if (!rule.isActive || ended(rule)) continue;
    const key = `${rule.scope}|${rule.priority}`;
    groups.set(key, [...(groups.get(key) ?? []), rule]);
  }
  const out: PriceAdjustmentConflictDto[] = [];
  for (const members of groups.values()) {
    const clashing = members.filter((a) => members.some((b) => b !== a && overlaps(a, b)));
    if (clashing.length < 2) continue;
    const starts = clashing.flatMap((rule) => (rule.startsAt ? [rule.startsAt] : [])).sort();
    const ends = clashing.flatMap((rule) => (rule.endsAt ? [rule.endsAt] : [])).sort();
    out.push({
      scope: clashing[0]!.scope,
      priority: clashing[0]!.priority,
      window: { startsAt: starts.at(-1) ?? null, endsAt: ends[0] ?? null },
      adjustmentIds: clashing.map((rule) => rule.id),
      names: clashing.map((rule) => rule.name),
    });
  }
  return out.sort((a, b) => a.priority - b.priority || a.scope.localeCompare(b.scope));
}

/* -------------------------------------------------------- price rules: writes */

interface Problem {
  path: (string | number)[];
  code: string;
  message: string;
}

/** 422 VALIDATION_ERROR, its details listed the way the API's validate middleware lists them. */
function invalid(location: 'body' | 'query', problems: readonly Problem[]): FakeReply {
  return {
    status: 422,
    error: {
      code: 'VALIDATION_ERROR',
      message: 'Request validation failed',
      details: problems.map((problem) => ({
        location,
        path: problem.path.join('.'),
        code: problem.code,
        message: problem.message,
      })),
    },
  };
}

/** The field each scope targets; the rule is meaningless without it. */
const TARGET_OF: Partial<
  Record<string, 'categoryId' | 'productId' | 'variantId' | 'attributeValueId'>
> = {
  CATEGORY: 'categoryId',
  PRODUCT: 'productId',
  VARIANT: 'variantId',
  ATTRIBUTE_VALUE: 'attributeValueId',
};

/** `var_<n>` and `var_<n>_<k>` are variants of `prd_<n>` (the catalog world's variant ids). */
function productOfVariant(variantId: string): string | null {
  const n = /^var_(\d+)(?:_\d+)?$/.exec(variantId)?.[1];
  return n && productById(`prd_${n}`) ? `prd_${n}` : null;
}

const isoOf = (date: Date | null | undefined) => (date ? date.toISOString() : null);

/**
 * `POST /admin/catalog/price-adjustments`: the shared schema validates the body (defaults
 * included); a scoped rule needs its target, and a category or product the catalog knows. The
 * dialog sends only `variantId` for a variant rule; its product is derived, as the API does.
 */
function createAdjustment(world: PricingWorld, body: unknown): FakeReply {
  const parsed = priceAdjustmentCreateSchema.safeParse(body);
  if (!parsed.success) return invalid('body', parsed.error.issues);
  const input = parsed.data;
  const target = TARGET_OF[input.scope];
  if (target && !input[target]) {
    return invalid('body', [
      {
        path: [target],
        code: 'custom',
        message: `${target} is required for a ${input.scope} rule`,
      },
    ]);
  }
  if (input.categoryId && !categoryById(input.categoryId)) return notFound('Category');
  if (input.productId && !productById(input.productId)) return notFound('Product');
  const row: PriceAdjustmentRow = {
    id: `adj_${world.nextAdjustment}`,
    name: input.name,
    scope: input.scope,
    adjustmentType: input.adjustmentType,
    basis: input.basis,
    priority: input.priority,
    isActive: input.isActive,
    valuePaise: input.valuePaise ?? null,
    valueBp: input.valueBp ?? null,
    categoryId: input.categoryId ?? null,
    productId: input.productId ?? (input.variantId ? productOfVariant(input.variantId) : null),
    variantId: input.variantId ?? null,
    attributeId: input.attributeId ?? null,
    attributeValueId: input.attributeValueId ?? null,
    minQty: input.minQty ?? null,
    maxQty: input.maxQty ?? null,
    startsAt: isoOf(input.startsAt),
    endsAt: isoOf(input.endsAt),
    note: input.note ?? null,
    version: 1,
    updatedAt: ago(0),
  };
  world.nextAdjustment += 1;
  world.adjustments.push(row);
  return { status: 201, data: row };
}

/**
 * `PATCH /admin/catalog/price-adjustments/{id}`: optimistic locking on the loaded `version` (a
 * mismatch is 409 STALE_RESOURCE), then only the fields sent change; switching a rule on or off
 * is the same call with `isActive`.
 */
function updateAdjustment(world: PricingWorld, id: string, body: unknown): FakeReply {
  const index = world.adjustments.findIndex((row) => row.id === id);
  const current = world.adjustments[index];
  if (!current) return notFound('Price adjustment');
  const parsed = priceAdjustmentUpdateSchema.safeParse(body);
  if (!parsed.success) return invalid('body', parsed.error.issues);
  const { version, startsAt, endsAt, ...changes } = parsed.data;
  if (version !== current.version) {
    return {
      status: 409,
      error: {
        code: 'STALE_RESOURCE',
        message: 'Price adjustment was modified by someone else',
        details: { yourVersion: version, currentVersion: current.version },
      },
    };
  }
  const next: PriceAdjustmentRow = {
    ...current,
    ...changes,
    ...(startsAt === undefined ? {} : { startsAt: isoOf(startsAt) }),
    ...(endsAt === undefined ? {} : { endsAt: isoOf(endsAt) }),
    version: current.version + 1,
    updatedAt: ago(0),
  };
  if (next.startsAt && next.endsAt && next.endsAt <= next.startsAt) {
    return invalid('body', [
      { path: ['endsAt'], code: 'custom', message: 'endsAt must be after startsAt' },
    ]);
  }
  world.adjustments[index] = next;
  return { data: next };
}

/* ----------------------------------------------------------- automatic discounts */

const when = (match: 'ALL' | 'ANY', ...conditions: RuleCondition[]): RuleConditionGroup => ({
  match,
  conditions,
});
const is = (field: string, operator: string, value: RuleCondition['value']): RuleCondition => ({
  field,
  operator,
  value,
});
const cartFrom = (amount: number) => is('cartSubtotalPaise', 'GREATER_OR_EQUAL', rupees(amount));
const percentOff = (valueBp: number, capRupees?: number): DiscountAction =>
  capRupees === undefined
    ? { type: 'PERCENT', valueBp }
    : { type: 'PERCENT', valueBp, maxDiscountPaise: rupees(capRupees) };
const amountOff = (amount: number): DiscountAction => ({
  type: 'FIXED',
  valuePaise: rupees(amount),
});
const FREE_DELIVERY: DiscountAction = { type: 'FREE_SHIPPING' };

interface RuleSpec {
  code: string;
  name: string;
  scope: 'LINE' | 'CART';
  priority: number;
  when: RuleConditionGroup;
  give: DiscountAction[];
  stop?: boolean;
  starts?: number;
  ends?: number;
  isActive?: boolean;
  usageLimit?: number;
  used: number;
}

function buildDiscountRules(): {
  discountRules: DiscountRuleRow[];
  ruleConditions: Map<string, RuleConditionGroup>;
  ruleActions: Map<string, DiscountAction[]>;
} {
  const specs: RuleSpec[] = [
    {
      code: 'DIWALI_MEGA_12',
      name: 'Diwali mega sale: 12% off above ₹20,000',
      scope: 'CART',
      priority: 1,
      when: when('ALL', cartFrom(20_000)),
      give: [percentOff(1200, 20_000)],
      starts: -52,
      ends: -21,
      usageLimit: 5_000,
      used: 4_870,
    },
    {
      code: 'FLASH_7_DEC',
      name: 'Flash sale: 9% off today only',
      scope: 'CART',
      priority: 2,
      when: when('ALL', cartFrom(10_000)),
      give: [percentOff(900, 9_000)],
      starts: 0,
      ends: 0,
      usageLimit: 400,
      used: 133,
    },
    {
      code: 'STAFF_25',
      name: 'Staff: 25% off, capped at ₹15,000',
      scope: 'CART',
      priority: 3,
      when: when('ALL', is('customerGroupCode', 'EQUALS', 'EMPLOYEES')),
      give: [percentOff(2500, 15_000)],
      stop: true,
      used: 212,
    },
    {
      code: 'BIG_CART_10',
      name: '10% off carts above ₹1,50,000',
      scope: 'CART',
      priority: 5,
      when: when('ALL', cartFrom(1_50_000)),
      give: [percentOff(1000, 25_000)],
      stop: true,
      used: 318,
    },
    {
      code: 'YEAR_END_BONUS',
      name: 'Year-end: free delivery and ₹1,500 off above ₹30,000',
      scope: 'CART',
      priority: 8,
      when: when('ALL', cartFrom(30_000)),
      give: [FREE_DELIVERY, amountOff(1_500)],
      starts: -2,
      ends: 24,
      used: 409,
    },
    {
      code: 'REPUBLIC_DAY_2600',
      name: 'Republic Day: ₹2,600 off above ₹26,000',
      scope: 'CART',
      priority: 9,
      when: when('ALL', cartFrom(26_000)),
      give: [amountOff(2_600)],
      starts: 46,
      ends: 52,
      usageLimit: 3_000,
      used: 0,
    },
    {
      code: 'BIG_CART_5',
      name: '5% off carts above ₹50,000',
      scope: 'CART',
      priority: 10,
      when: when('ALL', cartFrom(50_000)),
      give: [percentOff(500, 7_500)],
      used: 1_284,
    },
    {
      code: 'TRADE_EXTRA_2',
      name: 'Trade and dealers: extra 2% from ₹2,00,000',
      scope: 'CART',
      priority: 15,
      when: when(
        'ALL',
        is('customerGroupCode', 'IN', ['TRADE_PARTNERS', 'DEALERS_BENGALURU', 'DEALERS_MUMBAI']),
        cartFrom(2_00_000),
      ),
      give: [percentOff(200)],
      used: 57,
    },
    {
      code: 'PLATINUM_EXTRA_3',
      name: 'Club Platinum: extra 3%',
      scope: 'CART',
      priority: 18,
      when: when('ALL', is('customerGroupCode', 'EQUALS', 'CLUB_PLATINUM')),
      give: [percentOff(300, 6_000)],
      usageLimit: 2_000,
      used: 2_000,
    },
    {
      code: 'FIRST_ORDER_1000',
      name: '₹1,000 off a first order above ₹15,000',
      scope: 'CART',
      priority: 20,
      when: when('ALL', is('isFirstOrder', 'EQUALS', true), cartFrom(15_000)),
      give: [amountOff(1_000)],
      usageLimit: 10_000,
      used: 3_412,
    },
    {
      code: 'HIGH_VALUE_5000',
      name: '₹5,000 off any piece above ₹1,00,000',
      scope: 'LINE',
      priority: 25,
      when: when('ALL', is('unitPricePaise', 'GREATER_THAN', rupees(1_00_000))),
      give: [amountOff(5_000)],
      used: 96,
    },
    {
      code: 'BULK_10_ITEMS',
      name: '6% off orders of 10 or more items',
      scope: 'CART',
      priority: 28,
      when: when('ALL', is('cartItemCount', 'GREATER_OR_EQUAL', 10)),
      give: [percentOff(600, 30_000)],
      used: 41,
    },
    {
      code: 'SOFA_TABLE_COMBO',
      name: 'Sofa with a coffee table: 7% off both',
      scope: 'LINE',
      priority: 30,
      when: when(
        'ALL',
        is('categoryId', 'IN', ['cat_sofas', 'cat_coffee']),
        is('cartItemCount', 'GREATER_OR_EQUAL', 2),
      ),
      give: [percentOff(700)],
      used: 233,
    },
    {
      code: 'CHRISTMAS_DINING',
      name: 'Christmas: 10% off dining tables',
      scope: 'LINE',
      priority: 33,
      when: when('ALL', is('categoryId', 'EQUALS', 'cat_dining_tables')),
      give: [percentOff(1000)],
      starts: 13,
      ends: 26,
      used: 0,
    },
    {
      code: 'JODHPUR_BRAND_6',
      name: 'Jodhpur Heritage Works: 6% off',
      scope: 'LINE',
      priority: 35,
      when: when('ALL', is('brandId', 'EQUALS', 'brd_jodhpur')),
      give: [percentOff(600)],
      used: 377,
    },
    {
      code: 'WINTER_EDIT_8',
      name: 'The Winter Living Room Edit: 8% off',
      scope: 'LINE',
      priority: 36,
      when: when('ALL', is('collectionId', 'EQUALS', 'col_1')),
      give: [percentOff(800)],
      starts: -12,
      ends: 30,
      used: 158,
    },
    {
      code: 'MONSOON_OUTDOOR',
      name: 'Monsoon: 15% off outdoor furniture',
      scope: 'LINE',
      priority: 37,
      when: when('ALL', is('categoryId', 'IN', ['cat_outdoor', 'cat_swings'])),
      give: [percentOff(1500)],
      starts: -150,
      ends: -130,
      isActive: false,
      used: 264,
    },
    {
      code: 'WEDDING_BEDROOM_9',
      name: 'Wedding registry: 9% off beds and wardrobes',
      scope: 'LINE',
      priority: 38,
      when: when(
        'ALL',
        is('customerGroupCode', 'EQUALS', 'WEDDING_REGISTRY'),
        is('categoryId', 'IN', ['cat_beds', 'cat_wardrobes']),
      ),
      give: [percentOff(900)],
      used: 61,
    },
    {
      code: 'DINING_CHAIRS_4',
      name: 'Dining chairs: 10% off four or more',
      scope: 'LINE',
      priority: 40,
      when: when(
        'ALL',
        is('categoryId', 'EQUALS', 'cat_dining_chairs'),
        is('qty', 'GREATER_OR_EQUAL', 4),
      ),
      give: [percentOff(1000)],
      used: 512,
    },
    {
      code: 'ARMCHAIRS_PAIR',
      name: 'Accent armchairs: 25% off a pair',
      scope: 'LINE',
      priority: 42,
      when: when('ALL', is('categoryId', 'EQUALS', 'cat_accent'), is('qty', 'GREATER_OR_EQUAL', 2)),
      give: [percentOff(2500, 12_000)],
      used: 87,
    },
    {
      code: 'BENGALURU_FREE_DELIVERY',
      name: 'Free delivery in central Bengaluru',
      scope: 'CART',
      priority: 45,
      when: when(
        'ALL',
        is('pincode', 'IN', ['560001', '560008', '560025', '560034', '560038', '560066', '560103']),
      ),
      give: [FREE_DELIVERY],
      used: 2_906,
    },
    {
      code: 'FREE_DELIVERY_25K',
      name: 'Free delivery above ₹25,000',
      scope: 'CART',
      priority: 50,
      when: when('ALL', cartFrom(25_000)),
      give: [FREE_DELIVERY],
      used: 5_930,
    },
    {
      code: 'FREE_DELIVERY_NOT_ISLANDS',
      name: 'Free delivery above ₹40,000 (except the islands)',
      scope: 'CART',
      priority: 55,
      when: when('ALL', cartFrom(40_000), is('pincode', 'NOT_IN', ['744101', '744103', '682555'])),
      give: [FREE_DELIVERY],
      used: 1_117,
    },
    {
      code: 'SHOWROOM_WEEKEND',
      name: 'Showroom weekends: ₹2,000 off',
      scope: 'CART',
      priority: 60,
      when: when('ALL', is('channel', 'EQUALS', 'STORE'), is('weekday', 'IN', [0, 6])),
      give: [amountOff(2_000)],
      used: 744,
    },
    {
      code: 'MIRROR_LAMP_COMBO',
      name: 'Mirror with a lamp: ₹750 off',
      scope: 'CART',
      priority: 65,
      when: when(
        'ALL',
        is('categoryId', 'IN', ['cat_mirrors', 'cat_lamps']),
        is('cartItemCount', 'GREATER_OR_EQUAL', 2),
      ),
      give: [amountOff(750)],
      isActive: false,
      used: 23,
    },
    {
      code: 'APP_ONLY_3',
      name: 'App only: 3% extra',
      scope: 'CART',
      priority: 70,
      when: when('ALL', is('channel', 'EQUALS', 'APP')),
      give: [percentOff(300, 3_000)],
      used: 1_502,
    },
    {
      code: 'MIDWEEK_WEB_4',
      name: 'Midweek web deal: 4% off Tuesday to Thursday',
      scope: 'CART',
      priority: 75,
      when: when('ALL', is('channel', 'EQUALS', 'WEB'), is('weekday', 'IN', [2, 3, 4])),
      give: [percentOff(400, 4_000)],
      isActive: false,
      used: 380,
    },
    {
      code: 'FREE_CARE_KIT',
      name: 'Free care kit in carts of two or more items',
      scope: 'LINE',
      priority: 80,
      when: when(
        'ALL',
        is('productId', 'EQUALS', 'prd_63'),
        is('cartItemCount', 'GREATER_OR_EQUAL', 2),
      ),
      give: [amountOff(99)],
      used: 1_045,
    },
  ];
  const ruleConditions = new Map<string, RuleConditionGroup>();
  const ruleActions = new Map<string, DiscountAction[]>();
  const discountRules = specs.map((spec, index): DiscountRuleRow => {
    const id = `dr_${index + 1}`;
    ruleConditions.set(id, spec.when);
    ruleActions.set(id, spec.give);
    return {
      id,
      code: spec.code,
      name: spec.name,
      scope: spec.scope,
      priority: spec.priority,
      stopFurtherRules: spec.stop ?? false,
      conditionsJson: JSON.stringify(spec.when),
      actionsJson: JSON.stringify(spec.give),
      startsAt: spec.starts === undefined ? null : midnight(spec.starts),
      endsAt: spec.ends === undefined ? null : lastMinute(spec.ends),
      isActive: spec.isActive ?? true,
      usageLimit: spec.usageLimit ?? null,
      usedCount: spec.used,
      version: 1 + (index % 4),
      updatedAt: ago(1 + ((index * 19) % 160), (index * 3) % 24, (index * 31) % 60),
    };
  });
  return { discountRules, ruleConditions, ruleActions };
}

/* ------------------------------------------------------------------- coupons */

interface CouponSpec extends Partial<Omit<CouponRow, 'id' | 'appliesToJson' | 'createdAt'>> {
  code: string;
  name: string;
  type: CouponRow['type'];
  appliesTo?: CouponAppliesTo;
  /** Day offsets from today for startsAt / endsAt (an explicit startsAt / endsAt wins). */
  starts?: number;
  ends?: number;
  /** Days before today it was created, or the exact moment. */
  created: number | string;
}

const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

/** Six code characters derived from `seed`, like the bulk generator's. */
function codeSuffix(seed: number): string {
  let state = ((seed + 1) * 2_654_435_761) >>> 0;
  let out = '';
  for (let i = 0; i < 6; i += 1) {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    out += CODE_CHARS.charAt(state % CODE_CHARS.length);
  }
  return out;
}

function buildCoupons(): {
  coupons: CouponRow[];
  couponTargets: Map<string, CouponAppliesTo | null>;
  redemptions: CouponRedemptionRow[];
} {
  const specs: CouponSpec[] = [
    {
      code: 'FLASH7DEC',
      name: 'Flash sale · 7 December',
      type: 'PERCENT',
      valueBp: 900,
      maxDiscountPaise: rupees(9_000),
      minSubtotalPaise: rupees(15_000),
      usageLimit: 250,
      perCustomerLimit: 1,
      usedCount: 97,
      starts: 0,
      ends: 0,
      created: 1,
      description: 'Announced in the 7 December newsletter.',
    },
    {
      code: 'WINTER10',
      name: 'Winter sale 10%',
      type: 'PERCENT',
      valueBp: 1000,
      minSubtotalPaise: rupees(25_000),
      maxDiscountPaise: rupees(5_000),
      usedCount: 286,
      // As the audit log records its creation (Rahul Khanna, 1 Dec): ends with 31 December.
      created: ago(5, 1, 0),
      endsAt: ahead(24, 13.5),
      description: 'Runs with The Winter Living Room Edit.',
    },
    {
      code: 'XMAS2026',
      name: 'Christmas 2026',
      type: 'FIXED',
      valuePaise: rupees(3_000),
      minSubtotalPaise: rupees(30_000),
      perCustomerLimit: 1,
      starts: 13,
      ends: 19,
      created: 3,
      termsText: 'One use per customer on orders of ₹30,000 or more. Not valid on gift cards.',
    },
    {
      code: 'NEWYEAR2027',
      name: 'New Year 2027',
      type: 'PERCENT',
      valueBp: 1200,
      maxDiscountPaise: rupees(15_000),
      minSubtotalPaise: rupees(40_000),
      starts: 24,
      ends: 27,
      created: 4,
    },
    {
      code: 'REPUBLICDAY27',
      name: 'Republic Day 2027',
      type: 'FIXED',
      valuePaise: rupees(2_600),
      minSubtotalPaise: rupees(26_000),
      usageLimit: 2_600,
      starts: 46,
      ends: 52,
      created: 6,
    },
    {
      code: 'SOFA15',
      name: '15% off sofas',
      type: 'PERCENT',
      valueBp: 1500,
      maxDiscountPaise: rupees(12_000),
      appliesTo: { categoryIds: ['cat_sofas'] },
      usedCount: 642,
      starts: -5,
      ends: 20,
      created: 7,
      description: 'Runs with the sofa festival on the home page.',
    },
    {
      code: 'BLACKFRIDAY26',
      name: 'Black Friday 2026',
      type: 'PERCENT',
      valueBp: 1500,
      maxDiscountPaise: rupees(20_000),
      usageLimit: 2_000,
      perCustomerLimit: 1,
      usedCount: 1_602,
      starts: -10,
      ends: -7,
      created: 14,
    },
    {
      code: 'MAHARAJA25K',
      name: '₹25,000 off the Maharaja dining set',
      type: 'FIXED',
      valuePaise: rupees(25_000),
      minSubtotalPaise: rupees(10_00_000),
      appliesTo: { productIds: ['prd_64'] },
      usageLimit: 10,
      perCustomerLimit: 1,
      usedCount: 3,
      created: 18,
      description: 'For the concierge desk to share with serious buyers.',
    },
    {
      code: 'CARE99',
      name: 'Free wood care kit',
      type: 'FIXED',
      valuePaise: rupees(99),
      appliesTo: { productIds: ['prd_63'] },
      usageLimit: 500,
      perCustomerLimit: 1,
      usedCount: 500,
      created: 21,
    },
    {
      code: 'WEEKEND1500',
      name: 'Weekend ₹1,500 off',
      type: 'FIXED',
      valuePaise: rupees(1_500),
      minSubtotalPaise: rupees(15_000),
      usedCount: 1_329,
      created: 25,
    },
    {
      code: 'CORPGIFT8',
      name: 'Corporate gifting 8%',
      type: 'PERCENT',
      valueBp: 800,
      minSubtotalPaise: rupees(50_000),
      appliesTo: { customerGroupIds: ['cg_corporate'], categoryIds: ['cat_decor', 'cat_care'] },
      isStackable: true,
      usedCount: 46,
      created: 29,
    },
    {
      code: 'SITEWIDE5',
      name: '5% off everything except the Maharaja set',
      type: 'PERCENT',
      valueBp: 500,
      maxDiscountPaise: rupees(2_500),
      appliesTo: { excludeProductIds: ['prd_64'], excludeCategoryIds: ['cat_care'] },
      usedCount: 2_288,
      created: 33,
    },
    {
      code: 'PGBULK6',
      name: 'PG and hostel bulk orders 6%',
      type: 'PERCENT',
      valueBp: 600,
      minSubtotalPaise: rupees(2_00_000),
      maxDiscountPaise: rupees(50_000),
      appliesTo: { customerGroupIds: ['cg_pg'] },
      usedCount: 14,
      created: 38,
    },
    {
      code: 'BANKFEST5',
      name: 'Bank card festival 5%',
      type: 'PERCENT',
      valueBp: 500,
      maxDiscountPaise: rupees(5_000),
      usedCount: 3_105,
      starts: -40,
      ends: -30,
      created: 44,
    },
    {
      code: 'DIWALI2026',
      name: 'Diwali 2026',
      type: 'PERCENT',
      valueBp: 1000,
      maxDiscountPaise: rupees(10_000),
      minSubtotalPaise: rupees(20_000),
      usageLimit: 5_000,
      perCustomerLimit: 1,
      usedCount: 3_874,
      starts: -52,
      ends: -21,
      created: 58,
      description: 'Festive 10% off, up to ₹10,000.',
      termsText:
        'Valid on orders of ₹20,000 or more during the Diwali sale. One use per customer. Not valid on gift cards or with other coupons.',
    },
    {
      code: 'DIWALI15',
      name: 'Diwali 15% for big carts',
      type: 'PERCENT',
      valueBp: 1500,
      maxDiscountPaise: rupees(15_000),
      minSubtotalPaise: rupees(75_000),
      perCustomerLimit: 1,
      usedCount: 312,
      starts: -52,
      ends: -21,
      created: 57,
      isActive: false,
      // Switched off the day after the sale, as the audit log records.
      updatedAt: ago(19, 22, 30),
    },
    {
      code: 'DIWALI5000',
      name: 'Diwali ₹5,000 off',
      type: 'FIXED',
      valuePaise: rupees(5_000),
      minSubtotalPaise: rupees(50_000),
      perCustomerLimit: 1,
      usedCount: 1_146,
      starts: -52,
      ends: -21,
      created: 56,
    },
    {
      code: 'STAFFDIWALI',
      name: 'Staff Diwali code',
      type: 'PERCENT',
      valueBp: 1000,
      appliesTo: { customerGroupIds: ['cg_employees'] },
      usageLimit: 300,
      perCustomerLimit: 1,
      usedCount: 300,
      isStackable: true,
      created: 48,
    },
    {
      code: 'CREATOR_ANANYA10',
      name: 'Creator code · Ananya Iyer',
      type: 'PERCENT',
      valueBp: 1000,
      maxDiscountPaise: rupees(5_000),
      perCustomerLimit: 1,
      usedCount: 312,
      isActive: false,
      created: 50,
      description: 'Paused with the creators programme.',
    },
    {
      code: 'NAVRATRI2026',
      name: 'Navratri 2026',
      type: 'PERCENT',
      valueBp: 800,
      maxDiscountPaise: rupees(8_000),
      usedCount: 2_150,
      starts: -58,
      ends: -48,
      created: 62,
    },
    {
      code: 'WELCOMEBACK4',
      name: 'Welcome back 4%',
      type: 'PERCENT',
      valueBp: 400,
      maxDiscountPaise: rupees(4_000),
      appliesTo: { customerGroupIds: ['cg_returning'] },
      isAutoApply: true,
      usedCount: 4_406,
      created: 80,
    },
    {
      code: 'FLAT3000',
      name: 'Flat ₹3,000 off above ₹30,000',
      type: 'FIXED',
      valuePaise: rupees(3_000),
      minSubtotalPaise: rupees(30_000),
      usedCount: 2_481,
      created: 110,
    },
    {
      code: 'REFER1000',
      name: 'Referral reward ₹1,000',
      type: 'FIXED',
      valuePaise: rupees(1_000),
      minSubtotalPaise: rupees(10_000),
      perCustomerLimit: 5,
      usedCount: 761,
      created: 95,
    },
    {
      code: 'APPFIRST750',
      name: 'App first order ₹750',
      type: 'FIXED',
      valuePaise: rupees(750),
      minSubtotalPaise: rupees(7_500),
      firstOrderOnly: true,
      perCustomerLimit: 1,
      usedCount: 2_210,
      created: 120,
    },
    {
      code: 'SPENDMORE',
      name: 'Spend more, save more',
      type: 'TIERED',
      isAutoApply: true,
      usedCount: 1_834,
      created: 140,
      description: '₹2,000 off from ₹50,000 and ₹6,000 off from ₹1,00,000 (tiers set in the API).',
    },
    {
      code: 'MONSOON20',
      name: 'Monsoon outdoor 20%',
      type: 'PERCENT',
      valueBp: 2000,
      appliesTo: { categoryIds: ['cat_outdoor'] },
      usedCount: 488,
      isActive: false,
      starts: -150,
      ends: -130,
      created: 160,
    },
    ...Array.from({ length: 12 }, (_, index): CouponSpec => ({
      code: `THANKYOU${codeSuffix(index)}`,
      name: 'Late delivery apology codes',
      type: 'PERCENT',
      valueBp: 500,
      maxDiscountPaise: rupees(2_500),
      usageLimit: 1,
      perCustomerLimit: 1,
      usedCount: index % 2 === 0 ? 1 : 0,
      ends: 15,
      created: 100,
      description: 'Generated for customers whose delivery slipped in the monsoon.',
    })),
    {
      code: 'DESIGNER12',
      name: 'Interior designers 12%',
      type: 'PERCENT',
      valueBp: 1200,
      appliesTo: { customerGroupIds: ['cg_designers'] },
      isStackable: true,
      usedCount: 431,
      created: 190,
    },
    {
      code: 'TRADEEXTRA3',
      name: 'Trade partners: extra 3%',
      type: 'PERCENT',
      valueBp: 300,
      appliesTo: { customerGroupIds: ['cg_trade', 'cg_dealers_blr', 'cg_dealers_mum'] },
      isStackable: true,
      usedCount: 129,
      created: 200,
    },
    {
      code: 'BEDROOM7500',
      name: '₹7,500 off bedroom sets',
      type: 'FIXED',
      valuePaise: rupees(7_500),
      minSubtotalPaise: rupees(75_000),
      appliesTo: { categoryIds: ['cat_bedroom'] },
      usedCount: 188,
      created: 220,
    },
    {
      code: 'FREESHIP999',
      name: 'Free delivery above ₹9,999',
      type: 'FREE_SHIPPING',
      minSubtotalPaise: rupees(9_999),
      isAutoApply: true,
      isStackable: true,
      usedCount: 22_145,
      created: 260,
    },
    {
      code: 'FIRSTHOME',
      name: 'First home, first order',
      type: 'FIXED',
      valuePaise: rupees(2_500),
      minSubtotalPaise: rupees(25_000),
      firstOrderOnly: true,
      perCustomerLimit: 1,
      usedCount: 1_208,
      created: 300,
      description: 'For customers furnishing a new home.',
    },
    {
      code: 'WELCOME500',
      name: 'Welcome ₹500 off (replaced by WELCOME10)',
      type: 'FIXED',
      valuePaise: rupees(500),
      minSubtotalPaise: rupees(5_000),
      firstOrderOnly: true,
      perCustomerLimit: 1,
      usedCount: 9_412,
      isActive: false,
      created: 500,
      termsText: 'For a first order of ₹5,000 or more. One use per customer.',
    },
    {
      code: 'WELCOME10',
      name: 'Welcome 10% off',
      type: 'PERCENT',
      valueBp: 1000,
      maxDiscountPaise: rupees(2_500),
      perCustomerLimit: 1,
      usedCount: 15_230,
      created: 330,
      description: 'Sent in the welcome email to every new sign-up.',
      termsText: '10% off, up to ₹2,500. One use per customer.',
    },
  ];

  const couponTargets = new Map<string, CouponAppliesTo | null>();
  const coupons = specs.map(({ appliesTo, starts, ends, created, ...spec }, index): CouponRow => {
    // Ids follow the code (`cpn_diwali15`): the audit log of the system world names them so.
    const id = `cpn_${spec.code.toLowerCase()}`;
    couponTargets.set(id, appliesTo ?? null);
    const createdAt =
      typeof created === 'string' ? created : ago(created, 2 + (index % 7), (index * 17) % 60);
    const days = typeof created === 'string' ? 0 : created;
    return {
      id,
      valueBp: null,
      valuePaise: null,
      minSubtotalPaise: null,
      maxDiscountPaise: null,
      usageLimit: null,
      perCustomerLimit: null,
      usedCount: 0,
      startsAt: starts === undefined ? null : midnight(starts),
      endsAt: ends === undefined ? null : lastMinute(ends),
      isActive: true,
      isStackable: false,
      isAutoApply: false,
      firstOrderOnly: false,
      appliesToJson: appliesTo ? JSON.stringify(appliesTo) : null,
      description: null,
      termsText: null,
      version: 1 + (index % 3),
      createdAt,
      updatedAt: index % 4 === 0 || days < 4 ? createdAt : ago(days - 3, index % 12, 5),
      ...spec,
    };
  });
  const redemptions = specs.flatMap((spec, index) =>
    redemptionsOf(coupons[index]!, index, spec.appliesTo ?? null, spec.starts, spec.ends),
  );
  return { coupons, couponTargets, redemptions };
}

/** Switched on, inside its window and not used up: what the Active badge means. */
function couponIsLive(coupon: CouponRow): boolean {
  return (
    coupon.isActive &&
    started(coupon) &&
    !ended(coupon) &&
    (coupon.usageLimit === null || coupon.usedCount < coupon.usageLimit)
  );
}

/** Products a coupon can discount, to price its redemptions. */
function couponProducts(target: CouponAppliesTo | null): ProductRef[] {
  if (target?.productIds?.length) return target.productIds.map(product);
  if (target?.categoryIds?.length) {
    const inCategory = furnitureIn(...target.categoryIds);
    if (inCategory.length > 0) return inCategory;
  }
  return FURNITURE.filter((p) => !target?.excludeProductIds?.includes(p.id));
}

function couponDiscount(coupon: CouponRow, target: CouponAppliesTo | null, seed: number): number {
  const item = pick(couponProducts(target), seed);
  const units = Math.max(1, Math.ceil((coupon.minSubtotalPaise ?? 0) / item.pricePaise));
  const subtotal = item.pricePaise * units;
  switch (coupon.type) {
    case 'PERCENT': {
      const amount = Math.round((subtotal * (coupon.valueBp ?? 0)) / 10_000);
      return coupon.maxDiscountPaise === null ? amount : Math.min(amount, coupon.maxDiscountPaise);
    }
    case 'FIXED':
      return coupon.valuePaise ?? 0;
    case 'FREE_SHIPPING':
      return pick([rupees(499), rupees(999), rupees(1_199), rupees(1_499)], seed);
    default:
      return subtotal >= rupees(1_00_000) ? rupees(6_000) : rupees(2_000);
  }
}

/**
 * The latest uses of a coupon: one still reserved while it is live, one released, the rest
 * confirmed. `starts` / `ends` are the coupon's window as day offsets from today.
 */
function redemptionsOf(
  coupon: CouponRow,
  index: number,
  target: CouponAppliesTo | null,
  starts: number | undefined,
  ends: number | undefined,
): CouponRedemptionRow[] {
  if (coupon.usedCount === 0) return [];
  const live = couponIsLive(coupon);
  // Days before today of the last use: an ended coupon's last day, today while it is live.
  const lastDay = ends !== undefined && ends < 0 ? -ends : live ? 0 : 3;
  // Hours from that day's 10:30 IST back to the coupon's first minute: no use predates it.
  const span = starts === undefined ? Infinity : (-starts - lastDay) * 24 + 10.5;
  const rows: CouponRedemptionRow[] = [];
  for (let k = 0; k < Math.min(coupon.usedCount, 8) && 2 + 6 * k <= span; k += 1) {
    const hours = 1 + 6 * k;
    const minutes = (index * 7 + k * 17) % 50;
    const status = k === 0 && live ? 'RESERVED' : k === 2 ? 'RELEASED' : 'CONFIRMED';
    rows.push({
      id: `red_${index + 1}_${k + 1}`,
      couponId: coupon.id,
      customerId: pick(CUSTOMERS, index * 5 + k * 7).id,
      orderId: `ord_${((index * 37 + k * 11) % 240) + 1}`,
      amountPaise: couponDiscount(coupon, target, index + k * 3),
      status,
      reservedAt: ago(lastDay, hours, minutes),
      confirmedAt: status === 'CONFIRMED' ? ago(lastDay, hours, minutes - 3) : null,
      releasedAt: status === 'RELEASED' ? ago(lastDay, hours, minutes - 30) : null,
    });
  }
  return rows;
}

function couponDetail(world: PricingWorld, coupon: CouponRow): CouponDetail {
  const rows = world.redemptions.filter((row) => row.couponId === coupon.id);
  const reserved = rows.filter((row) => row.status === 'RESERVED').length;
  const released = rows.filter((row) => row.status === 'RELEASED').length;
  // `couponRedemptionService.countFor`: always the three counts, keyed in lower case.
  const redemptions: Record<string, number> = {
    reserved,
    confirmed: Math.max(0, coupon.usedCount - reserved),
    released: released + Math.floor(coupon.usedCount / 40),
  };
  return { ...coupon, redemptions };
}

/* ------------------------------------------------------------------ delivery */

function buildDelivery(): { zones: ZoneRow[]; rates: RateRow[]; pincodes: PincodeRow[] } {
  const zoneRows: [string, string, string, number, boolean][] = [
    ['zone_blr', 'BENGALURU_CITY', 'Bengaluru city', 10, true],
    ['zone_ka', 'REST_OF_KARNATAKA', 'Rest of Karnataka', 20, true],
    ['zone_metro', 'METRO_CITIES', 'Metro cities', 30, true],
    ['zone_south', 'SOUTH_TIER_2', 'South India tier-2 cities', 40, true],
    ['zone_roi', 'REST_OF_INDIA', 'Rest of India', 90, true],
    ['zone_hills', 'HILL_STATIONS', 'Hill stations (paused for winter)', 95, false],
    ['zone_ne', 'NORTH_EAST_ISLANDS', 'North-East and islands', 100, true],
  ];
  const zones = zoneRows.map(([id, code, name, priority, isActive], index): ZoneRow => ({
    id,
    code,
    name,
    priority,
    isActive,
    version: 1 + (index % 3),
    updatedAt: ago(9 + index * 17, index % 8, (index * 11) % 60),
  }));

  const rateRows: [string, string, string, number, Partial<RateRow>][] = [
    [
      'zone_blr',
      'STANDARD',
      'Standard delivery',
      rupees(499),
      { freeAbovePaise: rupees(25_000), etaMinDays: 2, etaMaxDays: 4 },
    ],
    [
      'zone_blr',
      'EXPRESS',
      'Next-day delivery',
      rupees(1_499),
      { minValue: rupees(5_000), maxValue: rupees(3_00_000), etaMinDays: 1, etaMaxDays: 1 },
    ],
    [
      'zone_blr',
      'WHITE_GLOVE',
      'White-glove delivery and assembly',
      rupees(1_999),
      {
        conditionType: 'ITEM_COUNT',
        minValue: 1,
        perUnitPaise: rupees(499),
        etaMinDays: 3,
        etaMaxDays: 5,
      },
    ],
    [
      'zone_blr',
      'SELF_PICKUP',
      'Pickup from the Whitefield experience centre',
      0,
      { etaMinDays: 1, etaMaxDays: 2 },
    ],
    [
      'zone_ka',
      'STANDARD',
      'Standard delivery',
      rupees(799),
      {
        conditionType: 'WEIGHT',
        minValue: 0,
        maxValue: 50_000,
        freeAbovePaise: rupees(35_000),
        etaMinDays: 4,
        etaMaxDays: 6,
      },
    ],
    [
      'zone_ka',
      'STANDARD',
      'Standard delivery (over 50 kg)',
      rupees(1_499),
      {
        conditionType: 'WEIGHT',
        minValue: 50_001,
        freeAbovePaise: rupees(60_000),
        etaMinDays: 5,
        etaMaxDays: 8,
      },
    ],
    [
      'zone_ka',
      'WHITE_GLOVE',
      'White-glove delivery and assembly',
      rupees(2_499),
      {
        conditionType: 'ITEM_COUNT',
        minValue: 1,
        perUnitPaise: rupees(599),
        etaMinDays: 6,
        etaMaxDays: 9,
      },
    ],
    [
      'zone_metro',
      'STANDARD',
      'Standard delivery',
      rupees(999),
      { freeAbovePaise: rupees(25_000), etaMinDays: 5, etaMaxDays: 7 },
    ],
    [
      'zone_metro',
      'EXPRESS',
      'Express delivery',
      rupees(2_499),
      { minValue: rupees(10_000), etaMinDays: 3, etaMaxDays: 4 },
    ],
    [
      'zone_metro',
      'WHITE_GLOVE',
      'White-glove delivery and assembly',
      rupees(2_999),
      {
        conditionType: 'ITEM_COUNT',
        minValue: 1,
        maxValue: 10,
        perUnitPaise: rupees(699),
        etaMinDays: 6,
        etaMaxDays: 9,
      },
    ],
    [
      'zone_south',
      'STANDARD',
      'Standard delivery',
      rupees(1_199),
      { freeAbovePaise: rupees(40_000), etaMinDays: 5, etaMaxDays: 8 },
    ],
    [
      'zone_south',
      'WHITE_GLOVE',
      'White-glove delivery and assembly',
      rupees(3_499),
      {
        conditionType: 'ITEM_COUNT',
        minValue: 1,
        perUnitPaise: rupees(799),
        etaMinDays: 8,
        etaMaxDays: 12,
        isActive: false,
      },
    ],
    [
      'zone_roi',
      'STANDARD',
      'Standard delivery',
      rupees(1_499),
      { freeAbovePaise: rupees(50_000), etaMinDays: 7, etaMaxDays: 12 },
    ],
    [
      'zone_roi',
      'STANDARD',
      'Bulky orders (three or more items)',
      rupees(2_999),
      {
        conditionType: 'ITEM_COUNT',
        minValue: 3,
        perUnitPaise: rupees(399),
        etaMinDays: 8,
        etaMaxDays: 14,
      },
    ],
    [
      'zone_ne',
      'STANDARD',
      'Surface and sea freight',
      rupees(3_499),
      {
        conditionType: 'ITEM_COUNT',
        minValue: 1,
        perUnitPaise: rupees(899),
        etaMinDays: 12,
        etaMaxDays: 21,
      },
    ],
    [
      'zone_ne',
      'STANDARD',
      'Heavy pieces (over 80 kg)',
      rupees(5_999),
      { conditionType: 'WEIGHT', minValue: 80_000, etaMinDays: 15, etaMaxDays: 25 },
    ],
  ];
  const rates = rateRows.map(([zoneId, method, name, basePaise, extra], index): RateRow => ({
    id: `rate_${index + 1}`,
    zoneId,
    method,
    name,
    conditionType: 'PRICE',
    minValue: null,
    maxValue: null,
    basePaise,
    perUnitPaise: null,
    freeAbovePaise: null,
    etaMinDays: null,
    etaMaxDays: null,
    isActive: true,
    priority: 10 + 10 * rateRows.slice(0, index).filter(([zone]) => zone === zoneId).length,
    version: 1 + (index % 4),
    updatedAt: ago(5 + index * 7, index % 9, (index * 29) % 60),
    ...extra,
  }));

  // zone, pincode, city, state, ISO state code, serviceable, cash on delivery, fastest, slowest
  const pincodeRows: [
    string,
    string,
    string,
    string,
    string,
    boolean,
    boolean,
    number | null,
    number | null,
  ][] = [
    ['zone_blr', '560001', 'Bengaluru', 'Karnataka', 'KA', true, true, 2, 3],
    ['zone_blr', '560008', 'Bengaluru', 'Karnataka', 'KA', true, true, 2, 3],
    ['zone_blr', '560011', 'Bengaluru', 'Karnataka', 'KA', true, true, 2, 3],
    ['zone_blr', '560025', 'Bengaluru', 'Karnataka', 'KA', true, true, 2, 3],
    ['zone_blr', '560034', 'Bengaluru', 'Karnataka', 'KA', true, true, 2, 3],
    ['zone_blr', '560037', 'Bengaluru', 'Karnataka', 'KA', true, true, 2, 4],
    ['zone_blr', '560038', 'Bengaluru', 'Karnataka', 'KA', true, true, 2, 3],
    ['zone_blr', '560043', 'Bengaluru', 'Karnataka', 'KA', true, true, 2, 4],
    ['zone_blr', '560058', 'Bengaluru', 'Karnataka', 'KA', true, true, 1, 2],
    ['zone_blr', '560064', 'Bengaluru', 'Karnataka', 'KA', true, false, 3, 4],
    ['zone_blr', '560066', 'Bengaluru', 'Karnataka', 'KA', true, true, 1, 2],
    ['zone_blr', '560076', 'Bengaluru', 'Karnataka', 'KA', true, true, 2, 3],
    ['zone_blr', '560078', 'Bengaluru', 'Karnataka', 'KA', true, true, 2, 3],
    ['zone_blr', '560100', 'Bengaluru', 'Karnataka', 'KA', true, true, 2, 4],
    ['zone_blr', '560102', 'Bengaluru', 'Karnataka', 'KA', true, true, 2, 3],
    ['zone_blr', '560103', 'Bengaluru', 'Karnataka', 'KA', true, true, 2, 3],
    ['zone_blr', '562110', 'Devanahalli', 'Karnataka', 'KA', false, false, null, null],
    ['zone_blr', '562125', 'Sarjapura', 'Karnataka', 'KA', true, false, 3, 5],
    ['zone_ka', '570017', 'Mysuru', 'Karnataka', 'KA', true, true, 4, 6],
    ['zone_ka', '575001', 'Mangaluru', 'Karnataka', 'KA', true, true, 4, 6],
    ['zone_ka', '580020', 'Hubballi', 'Karnataka', 'KA', true, false, 5, 7],
    ['zone_ka', '590001', 'Belagavi', 'Karnataka', 'KA', true, false, 5, 8],
    ['zone_ka', '583101', 'Ballari', 'Karnataka', 'KA', true, false, 5, 8],
    ['zone_ka', '577201', 'Shivamogga', 'Karnataka', 'KA', true, true, 5, 7],
    ['zone_ka', '572101', 'Tumakuru', 'Karnataka', 'KA', true, true, 3, 5],
    ['zone_ka', '585101', 'Kalaburagi', 'Karnataka', 'KA', true, false, 6, 9],
    ['zone_metro', '400050', 'Mumbai', 'Maharashtra', 'MH', true, true, 5, 7],
    ['zone_metro', '400076', 'Mumbai', 'Maharashtra', 'MH', true, true, 5, 7],
    ['zone_metro', '411028', 'Pune', 'Maharashtra', 'MH', true, true, 4, 6],
    ['zone_metro', '110024', 'New Delhi', 'Delhi', 'DL', true, true, 5, 7],
    ['zone_metro', '122002', 'Gurugram', 'Haryana', 'HR', true, false, 5, 8],
    ['zone_metro', '201301', 'Noida', 'Uttar Pradesh', 'UP', true, false, 5, 8],
    ['zone_metro', '600090', 'Chennai', 'Tamil Nadu', 'TN', true, true, 3, 5],
    ['zone_metro', '500034', 'Hyderabad', 'Telangana', 'TG', true, true, 3, 5],
    ['zone_metro', '700019', 'Kolkata', 'West Bengal', 'WB', true, true, 6, 8],
    ['zone_metro', '380054', 'Ahmedabad', 'Gujarat', 'GJ', true, false, 6, 8],
    ['zone_south', '682030', 'Kochi', 'Kerala', 'KL', true, true, 5, 7],
    ['zone_south', '641001', 'Coimbatore', 'Tamil Nadu', 'TN', true, true, 4, 6],
    ['zone_south', '695001', 'Thiruvananthapuram', 'Kerala', 'KL', true, false, 6, 8],
    ['zone_south', '625001', 'Madurai', 'Tamil Nadu', 'TN', true, false, 6, 8],
    ['zone_south', '520010', 'Vijayawada', 'Andhra Pradesh', 'AP', true, false, 6, 9],
    ['zone_south', '530003', 'Visakhapatnam', 'Andhra Pradesh', 'AP', true, false, 7, 9],
    ['zone_south', '605001', 'Puducherry', 'Puducherry', 'PY', true, true, 5, 7],
    ['zone_roi', '302017', 'Jaipur', 'Rajasthan', 'RJ', true, true, 7, 10],
    ['zone_roi', '226010', 'Lucknow', 'Uttar Pradesh', 'UP', true, true, 8, 11],
    ['zone_roi', '160022', 'Chandigarh', 'Chandigarh', 'CH', true, true, 8, 11],
    ['zone_roi', '452010', 'Indore', 'Madhya Pradesh', 'MP', true, false, 7, 10],
    ['zone_roi', '751007', 'Bhubaneswar', 'Odisha', 'OR', true, false, 8, 12],
    ['zone_roi', '440010', 'Nagpur', 'Maharashtra', 'MH', true, true, 6, 9],
    ['zone_roi', '462016', 'Bhopal', 'Madhya Pradesh', 'MP', true, false, 7, 10],
    ['zone_roi', '800001', 'Patna', 'Bihar', 'BR', true, false, 9, 12],
    ['zone_roi', '248001', 'Dehradun', 'Uttarakhand', 'UT', true, false, 9, 12],
    ['zone_roi', '834001', 'Ranchi', 'Jharkhand', 'JH', true, false, 9, 12],
    ['zone_roi', '403001', 'Panaji', 'Goa', 'GA', true, true, 6, 9],
    ['zone_ne', '781024', 'Guwahati', 'Assam', 'AS', true, true, 10, 14],
    ['zone_ne', '793001', 'Shillong', 'Meghalaya', 'ML', true, false, 12, 16],
    ['zone_ne', '737101', 'Gangtok', 'Sikkim', 'SK', true, false, 12, 18],
    ['zone_ne', '799001', 'Agartala', 'Tripura', 'TR', true, false, 12, 18],
    ['zone_ne', '795001', 'Imphal', 'Manipur', 'MN', true, false, 14, 20],
    ['zone_ne', '797001', 'Kohima', 'Nagaland', 'NL', true, false, 14, 20],
    ['zone_ne', '744101', 'Port Blair', 'Andaman and Nicobar Islands', 'AN', true, false, 14, 21],
    ['zone_ne', '682555', 'Kavaratti', 'Lakshadweep', 'LD', false, false, null, null],
  ];
  const pincodes = pincodeRows.map(
    (
      [
        zoneId,
        pincode,
        city,
        state,
        stateCode,
        isServiceable,
        codAvailable,
        etaMinDays,
        etaMaxDays,
      ],
      index,
    ): PincodeRow => ({
      id: `pin_${index + 1}`,
      zoneId,
      pincode,
      city,
      state,
      stateCode,
      isServiceable,
      codAvailable,
      etaMinDays,
      etaMaxDays,
    }),
  );
  return { zones, rates, pincodes };
}

/* ------------------------------------------------------------- explain price */

const TARGET_FIELDS = [
  'productId',
  'variantId',
  'categoryId',
  'collectionId',
  'brandId',
  'attributeValueId',
];

/** Whether a discount rule's conditions can match a line of this product. */
function ruleCouldTouch(
  conditions: RuleConditionGroup | undefined,
  p: ProductRef,
  categoryIds: readonly string[],
): boolean {
  const targeted = (conditions?.conditions ?? []).filter((c) => TARGET_FIELDS.includes(c.field));
  if (targeted.length === 0) return true;
  const own: Record<string, readonly string[]> = {
    productId: [p.id],
    categoryId: categoryIds,
    brandId: [p.brandId],
  };
  const test = (c: RuleCondition) => {
    const values = Array.isArray(c.value) ? c.value.map(String) : [String(c.value)];
    const hit = values.some((value) => (own[c.field] ?? []).includes(value));
    return c.operator === 'NOT_EQUALS' || c.operator === 'NOT_IN' ? !hit : hit;
  };
  return conditions?.match === 'ANY' ? targeted.some(test) : targeted.every(test);
}

/** How far a coupon reaches for this product, or null when it cannot discount it. */
function couponScopeNote(
  target: CouponAppliesTo | null,
  p: ProductRef,
  categoryIds: readonly string[],
): string | null {
  if (!target) return 'Every product';
  if (target.excludeProductIds?.includes(p.id)) return null;
  if (target.excludeCategoryIds?.some((id) => categoryIds.includes(id))) return null;
  const forGroups = target.customerGroupIds?.length ? ', for some customer groups' : '';
  if (target.productIds?.length)
    return target.productIds.includes(p.id) ? `This product${forGroups}` : null;
  if (target.categoryIds?.length) {
    const category = target.categoryIds.find((id) => categoryIds.includes(id));
    return category ? `${categoryById(category)?.name ?? category}${forGroups}` : null;
  }
  return forGroups ? `Every product${forGroups}` : 'Every product, with exclusions';
}

function explainProduct(world: PricingWorld, id: string): ProductPricingExplanation | null {
  const p = productById(id);
  if (!p) return null;
  const categoryIds = lineage(p.categoryId);
  const listCode = new Map(world.priceLists.map((list) => [list.id, list.code]));
  const taxClassId = taxClassOf(p);
  const taxClass = world.taxClasses.find((row) => row.id === taxClassId);
  return {
    productId: p.id,
    sku: p.sku,
    name: p.name,
    basePricePaise: p.pricePaise,
    taxClassCode: taxClass?.code ?? null,
    categoryIds,
    adjustments: world.adjustments
      .filter(
        (rule) =>
          rule.scope === 'GLOBAL' ||
          (rule.scope === 'CATEGORY' && categoryIds.includes(rule.categoryId ?? '')) ||
          ((rule.scope === 'PRODUCT' || rule.scope === 'VARIANT') && rule.productId === p.id),
      )
      .sort(byPriority)
      .map((rule) => ({
        id: rule.id,
        name: rule.name,
        scope: rule.scope,
        type: rule.adjustmentType,
        active: rule.isActive && started(rule) && !ended(rule),
      })),
    tiers: world.tiers
      .filter((tier) => tier.productId === p.id)
      .map((tier) => ({
        id: tier.id,
        minQty: tier.minQty,
        pricePaise: tier.pricePaise,
        discountBp: tier.discountBp,
      })),
    priceListItems: world.priceListItems
      .filter((item) => item.productId === p.id)
      .map((item) => ({
        id: item.id,
        priceListCode: listCode.get(item.priceListId) ?? item.priceListId,
        pricePaise: item.pricePaise,
        minQty: item.minQty,
      })),
    coupons: world.coupons
      .filter(
        (coupon) =>
          coupon.isActive &&
          !ended(coupon) &&
          (coupon.usageLimit === null || coupon.usedCount < coupon.usageLimit),
      )
      .flatMap((coupon) => {
        const scopeNote = couponScopeNote(
          world.couponTargets.get(coupon.id) ?? null,
          p,
          categoryIds,
        );
        return scopeNote
          ? [{ id: coupon.id, code: coupon.code, type: coupon.type, scopeNote }]
          : [];
      }),
    discountRules: world.discountRules
      .filter(
        (rule) =>
          rule.isActive &&
          !ended(rule) &&
          ruleCouldTouch(world.ruleConditions.get(rule.id), p, categoryIds),
      )
      .sort(byPriority)
      .map((rule) => ({
        id: rule.id,
        code: rule.code,
        scope: rule.scope,
        priority: rule.priority,
      })),
  };
}

/* ----------------------------------------------------------- price simulator */

/**
 * One representative quote from the world, in the engine's order: base price, price list, quantity
 * tier, price rules, group discount, automatic discounts, coupon, delivery, GST and rounding. Every
 * candidate is traced with why it did or did not apply. It is a stand-in for the API's engine (no
 * customisations, auto-applied coupons or usage per customer), plausible rather than exact.
 */
interface QuoteLine {
  lineId: string;
  product: ProductRef;
  variantId: string | null;
  optionValueIds: string[];
  qty: number;
  categoryIds: string[];
  baseUnit: number;
  unit: number;
  components: PriceComponent[];
}

interface QuoteContext {
  at: string;
  channel: string;
  group: CustomerGroupRow | null;
  pincode: string | null;
  /** A shopper without an account (no customerId) is quoted as a first order. */
  isFirstOrder: boolean;
}

const CHANNEL_NAMES: Record<string, string> = {
  WEB: 'the website',
  APP: 'the app',
  STORE: 'showrooms',
  B2B: 'business orders',
};
/** "Needs 4 or more units" / "Only up to 2 units": a quantity bound a line misses. */
const units = (qty: number, min: number | null, max: number | null = null) =>
  min !== null && qty < min
    ? `Needs ${min} or more units`
    : max !== null && qty > max
      ? `Only up to ${max} units`
      : null;
const METHOD_NAMES: Record<string, string> = {
  STANDARD: 'standard',
  EXPRESS: 'express',
  WHITE_GLOVE: 'white-glove',
  SELF_PICKUP: 'pickup',
};
/** Rough weight of one piece by category, enough to pick a weight-based delivery rate. */
const WEIGHT_GRAMS: Record<string, number> = {
  cat_sofas: 60_000,
  cat_beds: 80_000,
  cat_wardrobes: 90_000,
  cat_dining_tables: 70_000,
  cat_tv: 40_000,
  cat_bookshelves: 35_000,
  cat_desks: 30_000,
  cat_swings: 30_000,
  cat_coffee: 25_000,
  cat_accent: 20_000,
  cat_dining_chairs: 15_000,
  cat_bedside: 15_000,
  cat_mirrors: 8_000,
  cat_lamps: 6_000,
  cat_care: 300,
};
const WEEKDAY_NAMES = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
];

const inr = (paise: number) =>
  `₹${(paise / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const DAY = new Intl.DateTimeFormat('en-IN', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'Asia/Kolkata',
});
const dayOf = (at: string) => DAY.format(Date.parse(at));
/** 0 = Sunday, in IST (1 January 1970 was a Thursday). */
const weekdayOf = (at: string) => (Math.floor((Date.parse(at) + 19_800_000) / 86_400_000) + 4) % 7;
const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0);

/** Why a switchable, dated row does not apply at `at`; null when it does. */
function notLive(
  row: { isActive: boolean; startsAt: string | null; endsAt: string | null },
  at: string,
): string | null {
  if (!row.isActive) return 'Switched off';
  if (row.startsAt && row.startsAt > at) return `Starts ${dayOf(row.startsAt)}`;
  if (row.endsAt && row.endsAt <= at) return `Ended ${dayOf(row.endsAt)}`;
  return null;
}

const groupName = (world: PricingWorld, id: string) =>
  world.groups.find((group) => group.id === id)?.name ?? 'another group';

/** Moves a line's unit price and records the change as a component of the line. */
function setUnit(
  line: QuoteLine,
  unit: number,
  source: Pick<PriceComponent, 'code' | 'label' | 'sourceType' | 'sourceId'>,
): number {
  const to = Math.max(0, Math.round(unit));
  const amountPaise = (to - line.unit) * line.qty;
  if (amountPaise !== 0) {
    const kind: PriceComponentKind = to < line.unit ? 'DISCOUNT' : 'ADJUSTMENT';
    line.components.push({ ...source, kind, amountPaise });
  }
  line.unit = to;
  return amountPaise;
}

function priceFromLists(
  world: PricingWorld,
  line: QuoteLine,
  ctx: QuoteContext,
  trace: PricingTraceStep[],
) {
  const fitting: { list: PriceListRow; item: PriceListItemRow }[] = [];
  for (const item of world.priceListItems) {
    const mine =
      item.productId === line.product.id ||
      (item.variantId !== null && item.variantId === line.variantId);
    const list = world.priceLists.find((row) => row.id === item.priceListId);
    if (!mine || !list) continue;
    const reason =
      notLive(list, ctx.at) ??
      (list.customerGroupId && list.customerGroupId !== ctx.group?.id
        ? `Only for ${groupName(world, list.customerGroupId)}`
        : null) ??
      (list.channel !== 'ALL' && list.channel !== ctx.channel
        ? `Only on ${CHANNEL_NAMES[list.channel] ?? list.channel}`
        : null) ??
      units(line.qty, item.minQty);
    if (reason) {
      trace.push({
        step: 'PRICE_LIST',
        ruleId: list.id,
        ruleName: list.name,
        matched: false,
        reason,
      });
    } else fitting.push({ list, item });
  }
  fitting.sort(
    (a, b) => b.list.priority - a.list.priority || a.item.pricePaise - b.item.pricePaise,
  );
  const [best, ...beaten] = fitting;
  for (const { list } of beaten) {
    const reason = `${best?.list.name} has a higher priority`;
    trace.push({
      step: 'PRICE_LIST',
      ruleId: list.id,
      ruleName: list.name,
      matched: false,
      reason,
    });
  }
  if (!best) return;
  const { list, item } = best;
  const amountPaise = setUnit(line, item.pricePaise, {
    code: `PRICE_LIST_${list.code}`,
    label: `Price list: ${list.name}`,
    sourceType: 'PRICE_LIST',
    sourceId: list.id,
  });
  trace.push({
    step: 'PRICE_LIST',
    ruleId: list.id,
    ruleName: list.name,
    matched: true,
    amountPaise,
    runningUnitPaise: line.unit,
  });
}

function priceFromTiers(
  world: PricingWorld,
  line: QuoteLine,
  ctx: QuoteContext,
  trace: PricingTraceStep[],
) {
  const tiers = world.tiers.filter(
    (tier) =>
      tier.productId === line.product.id ||
      (tier.variantId !== null && tier.variantId === line.variantId),
  );
  const unfit = (tier: TierPriceRow) =>
    !tier.isActive
      ? 'Switched off'
      : tier.customerGroupId && tier.customerGroupId !== ctx.group?.id
        ? `Only for ${groupName(world, tier.customerGroupId)}`
        : tier.minQty > line.qty
          ? units(line.qty, tier.minQty)
          : null;
  const best = tiers.filter((tier) => unfit(tier) === null).sort((a, b) => b.minQty - a.minQty)[0];
  for (const tier of tiers) {
    if (tier === best) continue;
    const reason = unfit(tier) ?? `The tier from ${best?.minQty} units applies`;
    const ruleName = `Quantity tier from ${tier.minQty} units`;
    trace.push({ step: 'TIER', ruleId: tier.id, ruleName, matched: false, reason });
  }
  if (!best) return;
  const target =
    best.pricePaise ?? line.unit - Math.round((line.unit * (best.discountBp ?? 0)) / 10_000);
  const amountPaise = setUnit(line, Math.min(line.unit, target), {
    code: `TIER_${best.id}`,
    label: `Quantity tier from ${best.minQty} units`,
    sourceType: 'TIER_PRICE',
    sourceId: best.id,
  });
  trace.push({
    step: 'TIER',
    ruleId: best.id,
    ruleName: `Quantity tier from ${best.minQty} units`,
    matched: true,
    amountPaise,
    runningUnitPaise: line.unit,
  });
}

function priceFromRules(
  world: PricingWorld,
  line: QuoteLine,
  ctx: QuoteContext,
  trace: PricingTraceStep[],
) {
  const candidates = world.adjustments
    .filter((rule) => {
      switch (rule.scope) {
        case 'GLOBAL':
          return true;
        case 'CATEGORY':
          return rule.categoryId !== null && line.categoryIds.includes(rule.categoryId);
        case 'PRODUCT':
        case 'VARIANT':
          return rule.productId === line.product.id;
        case 'ATTRIBUTE_VALUE':
          return (
            rule.attributeValueId !== null && line.optionValueIds.includes(rule.attributeValueId)
          );
        default:
          return false; // CUSTOMIZATION: configured lines only
      }
    })
    .sort(byPriority);
  for (const rule of candidates) {
    const reason =
      notLive(rule, ctx.at) ??
      (rule.scope === 'VARIANT' && rule.variantId !== line.variantId ? 'Another variant' : null) ??
      units(line.qty, rule.minQty, rule.maxQty);
    if (reason) {
      trace.push({
        step: 'ADJUSTMENT',
        ruleId: rule.id,
        ruleName: rule.name,
        matched: false,
        reason,
      });
      continue;
    }
    const of = rule.basis === 'BASE' ? line.baseUnit : line.unit;
    const delta =
      rule.adjustmentType === 'PERCENT'
        ? Math.round((of * (rule.valueBp ?? 0)) / 10_000)
        : rule.adjustmentType === 'MULTIPLIER'
          ? Math.round((of * ((rule.valueBp ?? 10_000) - 10_000)) / 10_000)
          : (rule.valuePaise ?? 0);
    const amountPaise = setUnit(line, line.unit + delta, {
      code: `ADJ_${rule.id}`,
      label: rule.name,
      sourceType: 'PRICE_ADJUSTMENT',
      sourceId: rule.id,
    });
    trace.push({
      step: 'ADJUSTMENT',
      ruleId: rule.id,
      ruleName: rule.name,
      matched: true,
      amountPaise,
      runningUnitPaise: line.unit,
    });
  }
}

function priceForGroup(line: QuoteLine, ctx: QuoteContext, trace: PricingTraceStep[]) {
  const group = ctx.group;
  if (!group?.discountBp) return;
  if (!group.isActive) {
    const reason = 'The group is switched off';
    trace.push({
      step: 'CUSTOMER_GROUP',
      ruleId: group.id,
      ruleName: group.name,
      matched: false,
      reason,
    });
    return;
  }
  const amountPaise = setUnit(
    line,
    line.unit - Math.round((line.unit * group.discountBp) / 10_000),
    {
      code: `GROUP_${group.code}`,
      label: `${group.name} discount`,
      sourceType: 'CUSTOMER_GROUP',
      sourceId: group.id,
    },
  );
  trace.push({
    step: 'CUSTOMER_GROUP',
    ruleId: group.id,
    ruleName: `${group.name} discount`,
    matched: true,
    amountPaise,
    runningUnitPaise: line.unit,
  });
}

/** The lines of a request, each priced up to (not including) the cart-level discounts. */
function quoteLines(
  world: PricingWorld,
  input: SimulateInput,
  ctx: QuoteContext,
  trace: PricingTraceStep[],
): QuoteLine[] | null {
  const lines: QuoteLine[] = [];
  for (const [index, item] of input.items.entries()) {
    const p = item.productId
      ? productById(item.productId)
      : PRODUCTS.find((row) => row.slug === item.slug);
    if (!p) return null;
    const base = p.pricePaise;
    const line: QuoteLine = {
      lineId: `line_${index + 1}`,
      product: p,
      variantId: item.variantId ?? null,
      optionValueIds: item.optionValueIds ?? [],
      qty: item.qty,
      categoryIds: lineage(p.categoryId),
      baseUnit: base,
      unit: base,
      components: [
        {
          code: 'BASE',
          label: 'Base price',
          kind: 'BASE',
          amountPaise: base * item.qty,
          sourceType: 'BASE_PRICE',
          sourceId: p.id,
        },
      ],
    };
    const from = trace.length;
    trace.push({
      step: 'BASE',
      ruleId: null,
      ruleName: `${shortName(p.id)}: base price`,
      matched: true,
      amountPaise: base * item.qty,
      runningUnitPaise: base,
    });
    priceFromLists(world, line, ctx, trace);
    priceFromTiers(world, line, ctx, trace);
    priceFromRules(world, line, ctx, trace);
    priceForGroup(line, ctx, trace);
    // As the engine traces (pricing.engine.ts): a line's steps carry its line id.
    for (let at = from; at < trace.length; at += 1) {
      trace[at] = { ...trace[at]!, step: `${line.lineId}:${engineStep(trace[at]!.step)}` };
    }
    lines.push(line);
  }
  return lines;
}

type Facts = Record<string, string | number | boolean | string[]>;

function cartFacts(lines: readonly QuoteLine[], ctx: QuoteContext, subtotal: number): Facts {
  return {
    cartSubtotalPaise: subtotal,
    cartItemCount: sum(lines.map((line) => line.qty)),
    customerGroupCode: ctx.group?.code ?? '',
    channel: ctx.channel,
    pincode: ctx.pincode ?? '',
    isFirstOrder: ctx.isFirstOrder,
    weekday: weekdayOf(ctx.at),
    productId: lines.map((line) => line.product.id),
    categoryId: [...new Set(lines.flatMap((line) => line.categoryIds))],
    brandId: lines.map((line) => line.product.brandId),
  };
}

const lineFacts = (line: QuoteLine, cart: Facts): Facts => ({
  ...cart,
  qty: line.qty,
  unitPricePaise: line.unit,
  lineSubtotalPaise: line.unit * line.qty,
  productId: [line.product.id],
  categoryId: line.categoryIds,
  brandId: [line.product.brandId],
  variantId: line.variantId ? [line.variantId] : [],
  attributeValueId: line.optionValueIds,
});

/** A condition's value as a list (`IN` takes several, the other operators one). */
const valuesOf = (condition: RuleCondition): (string | number | boolean)[] =>
  Array.isArray(condition.value) ? [...condition.value] : [condition.value];

/** One condition against the facts; a fact the request cannot know never matches. */
function holds(condition: RuleCondition, facts: Facts): boolean {
  const fact = facts[condition.field];
  if (fact === undefined) return false;
  const have = Array.isArray(fact) ? fact : [String(fact)];
  const want = valuesOf(condition).map(String);
  const n = Number(fact);
  const v = Number(condition.value);
  switch (condition.operator) {
    case 'EQUALS':
      return have.includes(want[0] ?? '');
    case 'NOT_EQUALS':
      return !have.includes(want[0] ?? '');
    case 'IN':
      return have.some((value) => want.includes(value));
    case 'NOT_IN':
      return !have.some((value) => want.includes(value));
    case 'CONTAINS':
      return have.some((value) => value.includes(want[0] ?? ''));
    case 'GREATER_THAN':
      return n > v;
    case 'GREATER_OR_EQUAL':
      return n >= v;
    case 'LESS_THAN':
      return n < v;
    case 'LESS_OR_EQUAL':
      return n <= v;
    default:
      return false;
  }
}

const FACT_LABELS: Record<string, string> = {
  qty: 'the quantity',
  unitPricePaise: 'the unit price',
  lineSubtotalPaise: 'the line subtotal',
  cartSubtotalPaise: 'the cart subtotal',
  cartItemCount: 'the number of items',
  productId: 'the product',
  variantId: 'the variant',
  categoryId: 'the category',
  collectionId: 'the collection',
  brandId: 'the brand',
  attributeValueId: 'the option value',
  customerGroupCode: 'the customer group',
  channel: 'the channel',
  pincode: 'the pincode',
  isFirstOrder: 'a first order',
  weekday: 'the day',
};
const OPERATOR_WORDS: Record<string, string> = {
  EQUALS: 'is',
  NOT_EQUALS: 'is not',
  GREATER_THAN: 'is more than',
  GREATER_OR_EQUAL: 'is at least',
  LESS_THAN: 'is less than',
  LESS_OR_EQUAL: 'is at most',
  IN: 'is one of',
  NOT_IN: 'is none of',
  CONTAINS: 'contains',
};

/** "Needs the cart subtotal is at least ₹50,000": the first condition a cart fails, in names. */
function unmet(world: PricingWorld, conditions: RuleConditionGroup, facts: Facts): string {
  const failed = conditions.conditions.find((condition) => !holds(condition, facts));
  if (!failed) return 'Conditions not met';
  const nameOf = (value: string | number | boolean): string => {
    const text = String(value);
    switch (failed.field) {
      case 'unitPricePaise':
      case 'lineSubtotalPaise':
      case 'cartSubtotalPaise':
        return inr(Number(value));
      case 'weekday':
        return WEEKDAY_NAMES[Number(value)] ?? text;
      case 'categoryId':
        return categoryById(text)?.name ?? text;
      case 'brandId':
        return BRANDS.find((brand) => brand.id === text)?.name ?? text;
      case 'productId':
        return productById(text) ? shortName(text) : text;
      case 'customerGroupCode':
        return world.groups.find((group) => group.code === text)?.name ?? text;
      case 'channel':
        return CHANNEL_NAMES[text] ?? text;
      default:
        return text;
    }
  };
  const shown = valuesOf(failed).map(nameOf).join(', ');
  const fact = FACT_LABELS[failed.field] ?? failed.field;
  return `Needs ${fact} ${OPERATOR_WORDS[failed.operator] ?? failed.operator} ${shown}`;
}

function actionAmount(action: DiscountAction, of: number): number {
  const raw =
    action.type === 'PERCENT'
      ? Math.round((of * (action.valueBp ?? 0)) / 10_000)
      : action.type === 'FIXED'
        ? (action.valuePaise ?? 0)
        : 0;
  return Math.min(
    of,
    action.maxDiscountPaise === undefined ? raw : Math.min(raw, action.maxDiscountPaise),
  );
}

interface RulesOutcome {
  applied: string[];
  discount: number;
  components: PriceComponent[];
  freeShipping: boolean;
}

/** The automatic discounts, lowest priority first, until one stops the rest. */
function applyDiscountRules(
  world: PricingWorld,
  lines: readonly QuoteLine[],
  ctx: QuoteContext,
  trace: PricingTraceStep[],
): RulesOutcome {
  const out: RulesOutcome = { applied: [], discount: 0, components: [], freeShipping: false };
  const subtotal = sum(lines.map((line) => line.unit * line.qty));
  const cart = cartFacts(lines, ctx, subtotal);
  let stoppedBy: string | null = null;
  for (const rule of [...world.discountRules].sort(byPriority)) {
    const conditions = world.ruleConditions.get(rule.id);
    const actions = world.ruleActions.get(rule.id) ?? [];
    const skip = (reason: string) =>
      trace.push({
        step: 'DISCOUNT_RULE',
        ruleId: rule.id,
        ruleName: rule.name,
        matched: false,
        reason,
      });
    const off =
      notLive(rule, ctx.at) ??
      (stoppedBy ? `Stopped by ${stoppedBy}` : null) ??
      (rule.usageLimit !== null && rule.usedCount >= rule.usageLimit
        ? 'Usage limit reached'
        : null);
    if (off || !conditions) {
      skip(off ?? 'No conditions');
      continue;
    }
    const pass = (facts: Facts) =>
      conditions.match === 'ANY'
        ? conditions.conditions.some((condition) => holds(condition, facts))
        : conditions.conditions.every((condition) => holds(condition, facts));
    const left = subtotal - out.discount;
    let amount = 0;
    if (rule.scope === 'CART') {
      if (!pass(cart)) {
        skip(unmet(world, conditions, cart));
        continue;
      }
      amount = sum(actions.map((action) => actionAmount(action, left)));
    } else {
      const matching = lines.filter((line) => pass(lineFacts(line, cart)));
      if (matching.length === 0) {
        skip(unmet(world, conditions, lineFacts(lines[0]!, cart)));
        continue;
      }
      amount = sum(
        matching.flatMap((line) =>
          actions.map((action) => actionAmount(action, line.unit * line.qty)),
        ),
      );
    }
    amount = Math.min(amount, left);
    const free = actions.some((action) => action.type === 'FREE_SHIPPING');
    out.applied.push(rule.id);
    out.discount += amount;
    out.freeShipping ||= free;
    if (amount > 0) {
      out.components.push({
        code: `RULE_${rule.code}`,
        label: rule.name,
        kind: 'DISCOUNT',
        amountPaise: -amount,
        sourceType: 'DISCOUNT_RULE',
        sourceId: rule.id,
      });
    }
    trace.push({
      step: 'DISCOUNT_RULE',
      ruleId: rule.id,
      ruleName: rule.name,
      matched: true,
      amountPaise: -amount,
      ...(free ? { reason: 'Free delivery' } : {}),
      runningTotalPaise: subtotal - out.discount,
    });
    if (rule.stopFurtherRules) stoppedBy = rule.code;
  }
  return out;
}

interface CouponOutcome {
  code: string;
  amount: number;
  freeShipping: boolean;
  component: PriceComponent | null;
}

/** The coupon typed in the sample cart, refused with the reason the storefront would give. */
function applyCoupon(
  world: PricingWorld,
  lines: readonly QuoteLine[],
  ctx: QuoteContext,
  typed: string,
  left: number,
  trace: PricingTraceStep[],
): CouponOutcome | null {
  const code = typed.trim().toUpperCase();
  const coupon = world.coupons.find((row) => row.code.toUpperCase() === code);
  const refuse = (reason: string) => {
    trace.push({
      step: 'COUPON',
      ruleId: coupon?.id ?? null,
      ruleName: `Coupon ${code}`,
      matched: false,
      reason,
    });
    return null;
  };
  if (!coupon) return refuse('No coupon has this code');
  const target = world.couponTargets.get(coupon.id) ?? null;
  const eligible = lines.filter(
    (line) =>
      !target?.excludeProductIds?.includes(line.product.id) &&
      !target?.excludeCategoryIds?.some((id) => line.categoryIds.includes(id)) &&
      (!target?.productIds?.length || target.productIds.includes(line.product.id)) &&
      (!target?.categoryIds?.length ||
        target.categoryIds.some((id) => line.categoryIds.includes(id))),
  );
  const base = Math.min(left, sum(eligible.map((line) => line.unit * line.qty)));
  const reason =
    notLive(coupon, ctx.at) ??
    (coupon.usageLimit !== null && coupon.usedCount >= coupon.usageLimit
      ? 'Fully redeemed'
      : null) ??
    (target?.customerGroupIds?.length && !target.customerGroupIds.includes(ctx.group?.id ?? '')
      ? 'Not for this customer group'
      : null) ??
    (coupon.firstOrderOnly && !ctx.isFirstOrder ? 'First orders only' : null) ??
    (base <= 0 ? 'Not for these products' : null) ??
    (coupon.minSubtotalPaise !== null && left < coupon.minSubtotalPaise
      ? `Needs a cart of ${inr(coupon.minSubtotalPaise)}`
      : null);
  if (reason) return refuse(reason);
  const raw =
    coupon.type === 'PERCENT'
      ? Math.round((base * (coupon.valueBp ?? 0)) / 10_000)
      : coupon.type === 'FIXED'
        ? (coupon.valuePaise ?? 0)
        : coupon.type === 'TIERED'
          ? base >= rupees(1_00_000)
            ? rupees(6_000)
            : base >= rupees(50_000)
              ? rupees(2_000)
              : 0
          : 0;
  const amount = Math.min(
    base,
    coupon.maxDiscountPaise === null ? raw : Math.min(raw, coupon.maxDiscountPaise),
  );
  const freeShipping = coupon.type === 'FREE_SHIPPING';
  if (amount === 0 && !freeShipping) return refuse('Below the first tier (₹50,000)');
  trace.push({
    step: 'COUPON',
    ruleId: coupon.id,
    ruleName: `Coupon ${coupon.code}`,
    matched: true,
    amountPaise: -amount,
    ...(freeShipping ? { reason: 'Free delivery' } : {}),
  });
  const component: PriceComponent | null =
    amount > 0
      ? {
          code: `COUPON_${coupon.code}`,
          label: `Coupon ${coupon.code}`,
          kind: 'COUPON',
          amountPaise: -amount,
          sourceType: 'COUPON',
          sourceId: coupon.id,
        }
      : null;
  return { code: coupon.code, amount, freeShipping, component };
}

interface DeliveryOutcome {
  amount: number;
  component: PriceComponent | null;
  /** The buyer's state from the pincode; null when it is not known. */
  stateCode: string | null;
}

/** The zone from the pincode, then the cheapest fitting rate (pickup only when asked for). */
function priceDelivery(
  world: PricingWorld,
  lines: readonly QuoteLine[],
  ctx: QuoteContext,
  method: string | null,
  cartValue: number,
  free: boolean,
  trace: PricingTraceStep[],
): DeliveryOutcome {
  const pin = ctx.pincode ? world.pincodes.find((row) => row.pincode === ctx.pincode) : undefined;
  const zone = pin ? world.zones.find((row) => row.id === pin.zoneId) : undefined;
  const none = (reason: string): DeliveryOutcome => {
    trace.push({ step: 'SHIPPING', ruleId: null, ruleName: 'Delivery', matched: false, reason });
    return { amount: 0, component: null, stateCode: pin?.stateCode ?? null };
  };
  if (!ctx.pincode) return none('No pincode: delivery is priced at checkout');
  if (!pin || !zone) return none(`${ctx.pincode} is in no delivery zone`);
  if (!pin.isServiceable) return none(`We do not deliver to ${ctx.pincode}`);
  if (!zone.isActive) return none(`${zone.name} is switched off`);
  const items = sum(lines.map((line) => line.qty));
  const grams = sum(
    lines.map((line) => line.qty * (WEIGHT_GRAMS[line.product.categoryId] ?? 30_000)),
  );
  const measure = (rate: RateRow) =>
    rate.conditionType === 'WEIGHT'
      ? grams
      : rate.conditionType === 'ITEM_COUNT'
        ? items
        : cartValue;
  const charge = (rate: RateRow) => {
    const threshold = rate.freeAbovePaise ?? (world.settings.freeShippingThresholdPaise || null);
    if (free || (threshold !== null && cartValue >= threshold)) return 0;
    return rate.basePaise + (rate.perUnitPaise ?? 0) * items;
  };
  const best = world.rates
    .filter(
      (rate) =>
        rate.zoneId === zone.id &&
        rate.isActive &&
        (method ? rate.method === method : rate.method !== 'SELF_PICKUP') &&
        (rate.minValue === null || measure(rate) >= rate.minValue) &&
        (rate.maxValue === null || measure(rate) <= rate.maxValue),
    )
    .sort((a, b) => charge(a) - charge(b) || a.priority - b.priority)[0];
  if (!best) {
    return none(
      `No ${method ? `${METHOD_NAMES[method] ?? method} ` : ''}rate in ${zone.name} fits this cart`,
    );
  }
  const amount = charge(best);
  trace.push({
    step: 'SHIPPING',
    ruleId: best.id,
    ruleName: `${zone.name}: ${best.name}`,
    matched: true,
    amountPaise: amount,
    ...(amount === 0 && best.basePaise > 0
      ? { reason: free ? 'Free delivery from a discount' : 'Free above the threshold' }
      : {}),
  });
  return {
    amount,
    component: {
      code: `SHIPPING_${best.method}`,
      label: best.name,
      kind: 'SHIPPING',
      amountPaise: amount,
      sourceType: 'SHIPPING_RATE',
      sourceId: best.id,
    },
    stateCode: pin.stateCode,
  };
}

const splitOf = (tax: number, intraState: boolean): TaxSplit =>
  intraState
    ? { cgstPaise: Math.floor(tax / 2), sgstPaise: tax - Math.floor(tax / 2), igstPaise: 0 }
    : { cgstPaise: 0, sgstPaise: 0, igstPaise: tax };

const addSplits = (splits: readonly TaxSplit[]): TaxSplit => ({
  cgstPaise: sum(splits.map((split) => split.cgstPaise)),
  sgstPaise: sum(splits.map((split) => split.sgstPaise)),
  igstPaise: sum(splits.map((split) => split.igstPaise)),
});

/** A short stable hash of the request, as the engine stamps every quote. */
function fingerprint(text: string): string {
  let h = 2166136261;
  for (const char of text) h = Math.imul(h ^ char.charCodeAt(0), 16777619);
  return (h >>> 0).toString(16).padStart(8, '0');
}

function contextOf(world: PricingWorld, input: SimulateInput): QuoteContext | null {
  const group = input.customerGroupId
    ? world.groups.find((row) => row.id === input.customerGroupId)
    : world.groups.find((row) => row.isDefault);
  if (input.customerGroupId && !group) return null;
  return {
    at: input.now ? input.now.toISOString() : NOW_ISO,
    channel: input.channel,
    group: group ?? null,
    pincode: input.pincode ?? null,
    isFirstOrder: input.customerId === undefined,
  };
}

/** `POST /admin/pricing/simulate`: the breakdown and the trace of one sample cart. */
function simulate(world: PricingWorld, input: SimulateInput): FakeReply {
  const ctx = contextOf(world, input);
  if (!ctx) return notFound('Customer group');
  const trace: PricingTraceStep[] = [];
  const lines = quoteLines(world, input, ctx, trace);
  if (!lines) return notFound('Product');
  const settings = world.settings;
  const subtotal = sum(lines.map((line) => line.unit * line.qty));
  const rules = applyDiscountRules(world, lines, ctx, trace);
  const coupon = input.couponCode
    ? applyCoupon(world, lines, ctx, input.couponCode, subtotal - rules.discount, trace)
    : null;
  const discount = rules.discount + (coupon?.amount ?? 0);
  const delivery = priceDelivery(
    world,
    lines,
    ctx,
    input.shippingMethod ?? null,
    subtotal - discount,
    rules.freeShipping || Boolean(coupon?.freeShipping),
    trace,
  );
  const buyerStateCode = delivery.stateCode ?? settings.defaultPlaceOfSupply;
  const intraState = buyerStateCode === settings.sellerStateCode;
  const gst = (amount: number, rateBp: number) =>
    settings.pricesIncludeTax
      ? Math.round((amount * rateBp) / (10_000 + rateBp))
      : Math.round((amount * rateBp) / 10_000);
  // Cart discounts are shared across the lines by value, so GST is on what each line costs.
  let unshared = discount;
  const breakdownLines = lines.map((line, index): LineBreakdown => {
    const gross = line.unit * line.qty;
    const share =
      index === lines.length - 1
        ? unshared
        : Math.min(unshared, Math.round((discount * gross) / Math.max(1, subtotal)));
    unshared -= share;
    const net = gross - share;
    const taxClass =
      world.taxClasses.find((row) => row.id === taxClassOf(line.product)) ??
      world.taxClasses.find((row) => row.isDefault);
    const taxRateBp = taxClass?.rateBp ?? 1800;
    const taxPaise = gst(net, taxRateBp);
    const savingsPaise = Math.max(0, line.baseUnit * line.qty - gross) + share;
    return {
      lineId: line.lineId,
      productId: line.product.id,
      variantId: line.variantId,
      qty: line.qty,
      baseUnitPaise: line.baseUnit,
      unitPricePaise: line.unit,
      ...(line.product.mrpPaise === null ? {} : { listPricePaise: line.product.mrpPaise }),
      components: line.components,
      subtotalPaise: gross,
      discountPaise: savingsPaise,
      taxablePaise: settings.pricesIncludeTax ? net - taxPaise : net,
      taxPaise,
      taxRateBp,
      taxSplit: splitOf(taxPaise, intraState),
      ...(taxClass?.hsnCode ? { hsnCode: taxClass.hsnCode } : {}),
      totalPaise: settings.pricesIncludeTax ? net : net + taxPaise,
      savingsPaise,
      savingsPercentBp: Math.round((savingsPaise * 10_000) / Math.max(1, line.baseUnit * line.qty)),
      isMadeToOrder: false,
    };
  });
  const shippingTax = settings.shippingTaxable
    ? gst(delivery.amount, settings.shippingTaxRateBp)
    : 0;
  const taxPaise = sum(breakdownLines.map((line) => line.taxPaise)) + shippingTax;
  const beforeRounding =
    subtotal - discount + delivery.amount + (settings.pricesIncludeTax ? 0 : taxPaise);
  const grandTotalPaise = settings.roundTotalToRupee
    ? Math.round(beforeRounding / 100) * 100
    : beforeRounding;
  const roundingPaise = grandTotalPaise - beforeRounding;
  const components: PriceComponent[] = [
    ...rules.components,
    ...(coupon?.component ? [coupon.component] : []),
    ...(delivery.component ? [delivery.component] : []),
    ...(roundingPaise === 0
      ? []
      : [
          {
            code: 'ROUNDING',
            label: 'Rounded to the rupee',
            kind: 'ROUNDING' as const,
            amountPaise: roundingPaise,
            sourceType: 'ROUNDING' as const,
          },
        ]),
  ];
  const breakdown: PriceBreakdown = {
    currency: 'INR',
    lines: breakdownLines,
    components,
    subtotalPaise: subtotal,
    discountPaise: discount,
    shippingPaise: delivery.amount,
    taxPaise,
    taxSplit: addSplits([
      ...breakdownLines.map((line) => line.taxSplit),
      splitOf(shippingTax, intraState),
    ]),
    roundingPaise,
    grandTotalPaise,
    totalSavingsPaise: sum(breakdownLines.map((line) => line.savingsPaise)),
    ...(coupon ? { appliedCouponCode: coupon.code } : {}),
    appliedRuleIds: rules.applied,
    placeOfSupply: {
      sellerStateCode: settings.sellerStateCode,
      buyerStateCode,
      isIntraState: intraState,
      isFallback: delivery.stateCode === null,
    },
    pricesIncludeTax: settings.pricesIncludeTax,
    calculatedAt: ctx.at,
    engineVersion: 1,
    contextHash: fingerprint(JSON.stringify(input)),
  };
  const data: PricingSimulation = {
    breakdown,
    trace: input.includeTrace ? trace.map(asEngineStep) : [],
  };
  return { data };
}

/** The engine's step kinds ("PRICE_LIST" here, "priceList" in pricing.engine.ts). */
const ENGINE_STEPS: Readonly<Record<string, string>> = {
  BASE: 'base',
  PRICE_LIST: 'priceList',
  TIER: 'tier',
  ADJUSTMENT: 'adjustment',
  CUSTOMER_GROUP: 'customerGroup',
  DISCOUNT_RULE: 'discountRule',
  COUPON: 'coupon',
  SHIPPING: 'shipping',
};
const engineStep = (step: string) => ENGINE_STEPS[step] ?? step;
const asEngineStep = (step: PricingTraceStep): PricingTraceStep =>
  step.step.includes(':') ? step : { ...step, step: engineStep(step.step) };

/** `POST /admin/pricing/discount-rules/evaluate`: which automatic discounts a sample cart gets. */
function evaluateRules(world: PricingWorld, input: SimulateInput): FakeReply {
  const ctx = contextOf(world, input);
  if (!ctx) return notFound('Customer group');
  const lines = quoteLines(world, input, ctx, []);
  if (!lines) return notFound('Product');
  const trace: PricingTraceStep[] = [];
  const rules = applyDiscountRules(world, lines, ctx, trace);
  const data: DiscountEvaluation = {
    appliedRuleIds: rules.applied,
    discountPaise: rules.discount,
    trace: trace.map(asEngineStep),
  };
  return { data };
}
