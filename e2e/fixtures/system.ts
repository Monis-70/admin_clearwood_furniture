import { RENDITION_PRESETS, SYSTEM_MEDIA_FOLDERS } from '../../src/contracts/shared/constants';
import {
  PERMISSION_CODES,
  PRODUCT_SORTS,
  RENDITION_LABELS,
  isDangerousPermission,
  permissionGroup,
  type AdminUserStatus,
  type AuditAction,
  type AuditSeverity,
  type AuthRealm,
  type ImageFormat,
  type MediaKind,
  type MediaSource,
  type MediaStatus,
  type MediaUsageType,
  type Permission,
  type PrincipalType,
  type ProductSort,
  type SearchEntityType,
  type SearchIndexJobStatus,
} from '../../src/contracts/shared/enums';
import type {
  AdminUserDto,
  AuditLogDto,
  PermissionDto,
  RoleDto,
  SessionDto,
} from '../../src/contracts/shared/types/auth';
import type {
  FocalPoint,
  MediaAssetDto,
  MediaConfigDto,
  MediaDetailDto,
  MediaFolderDto,
  MediaGarbageReportDto,
  MediaUsageDto,
  MediaVariantDto,
} from '../../src/contracts/shared/types/media';
import type {
  ProductCardDto,
  ProductImageDto,
  SearchAnalyticsDto,
  SearchIndexJobDto,
  SearchResponseDto,
  SortOptionDto,
} from '../../src/contracts/shared/types/storefront';
import { deviceLabel } from '../../src/features/auth/device-label';
import type { PermissionRegistry } from '../../src/features/roles/api';
import type { SearchDocumentView, SynonymRow } from '../../src/features/search/api';
import { endpoints } from '../../src/lib/api/endpoints';
import { PERMISSION_LABELS } from '../../src/lib/permissions/labels';
import { ROLE_PERMISSIONS } from '../../src/tests/fixtures/roles';
import type { FakeApi, FakeReply, ServeCall } from '../fake-api';

import { ago, ahead, all, mediaUrl, notFound, paginate, pick, rupees } from './kit';
import {
  ADMINS,
  BRANDS,
  CATEGORIES,
  PRODUCTS,
  categoryById,
  customerById,
  productById,
  type ProductRef,
} from './reference';

/**
 * The fixture world for the users, roles, audit, media, search and maintenance registry modules
 * and the session routes of auth: ClearWood's admin team with their roles, devices and sign-ins,
 * the audit trail, the media library and storefront search upkeep, as the API answers them at NOW
 * (Monday 7 Dec 2026, 10:30 IST). Each test gets a fresh world; every handler is a pure function
 * of it. Not served here: GET /admin/products/{productId}/media and the storefront gallery
 * GET /catalog/products/{slug}/gallery, which the catalog world answers from its product media.
 *
 * Ids other worlds rely on: admins `adm_1`–`adm_8` (reference.ts) plus `adm_9` (invited) and
 * `adm_10` (temporary password); roles `role_1`–`role_5` (seeded, in ADMIN_ROLE_CODES order) and
 * `role_6` AUDITOR, `role_7` WAREHOUSE_LEAD, `role_8` FESTIVE_SALE_EDITOR; and the media library's
 * asset ids, which the catalog and content worlds point at: product photos `med_p<n>_<view>`,
 * `med_cat_*`, `med_icon_*`, `med_brand_*`, `med_col_*`, `med_sw_*`, `med_bn_*`, `med_store_*`,
 * `med_workshop`, `med_up_whatsapp`, `med_blurry` (in trash) and `med_processing`.
 */

/* ------------------------------------------------------------------ helpers */

/** A moment as days, hours and minutes before NOW. */
type When = readonly [days: number, hours: number, minutes: number];

const minutesBefore = ([days, hours, minutes]: When): number => (days * 24 + hours) * 60 + minutes;
const at = (when: When): string => ago(0, 0, minutesBefore(when));
/** `minutes` after a moment, but never later than NOW. */
const after = (when: When, minutes: number): string =>
  ago(0, 0, Math.max(0, minutesBefore(when) - minutes));

/** FNV-1a: a stable number for a seed (checksums, ids, day-to-day variation). */
function hashOf(text: string): number {
  let hash = 2166136261;
  for (const char of text) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  return hash >>> 0;
}

/** Hex digits for a seed (murmur3's finaliser spreads the bits, so no pattern repeats). */
function hexOf(seed: string, length: number): string {
  let out = '';
  for (let round = 0; out.length < length; round += 1) {
    let hash = hashOf(`${round}:${seed}`);
    hash = Math.imul(hash ^ (hash >>> 16), 0x85ebca6b);
    hash = Math.imul(hash ^ (hash >>> 13), 0xc2b2ae35);
    out += ((hash ^ (hash >>> 16)) >>> 0).toString(16).padStart(8, '0');
  }
  return out.slice(0, length);
}

function uuidOf(seed: string): string {
  const hex = hexOf(seed, 32);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20)}`;
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const isTrue = (value: string | null) => value === 'true' || value === '1' || value === 'yes';
const mentions = (texts: readonly (string | null)[], value: string) => {
  const needle = value.trim().toLowerCase();
  return texts.some((text) => text?.toLowerCase().includes(needle) ?? false);
};
const slugify = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

function productRef(id: string): ProductRef {
  const product = productById(id);
  if (!product) throw new Error(`reference.ts has no product ${id}`);
  return product;
}

type SortValue = string | number | null;

/** Orders a list as the API does: by `sort` (one of `keys`) and `order`, nulls last. */
function sorted<T>(
  rows: readonly T[],
  url: URL,
  keys: Readonly<Record<string, (row: T) => SortValue>>,
  fallback: { sort: string; order: 'asc' | 'desc' },
): T[] {
  const asked = url.searchParams.get('sort');
  const key = keys[asked && Object.hasOwn(keys, asked) ? asked : fallback.sort];
  const order = url.searchParams.get('order');
  const direction =
    (order === 'asc' || order === 'desc' ? order : fallback.order) === 'asc' ? 1 : -1;
  if (!key) return [...rows];
  return [...rows].sort((a, b) => {
    const x = key(a);
    const y = key(b);
    if (x === y) return 0;
    if (x === null) return 1;
    if (y === null) return -1;
    const difference =
      typeof x === 'number' && typeof y === 'number'
        ? x - y
        : String(x).localeCompare(String(y), 'en-IN');
    return difference * direction;
  });
}

/* ------------------------------------------------------------------ devices */

interface Device {
  ip: string;
  userAgent: string;
}

const UA = {
  chromeWindows:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/155.0.0.0 Safari/537.36',
  edgeWindows:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/155.0.0.0 Safari/537.36 Edg/155.0.0.0',
  firefoxWindows:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:158.0) Gecko/20100101 Firefox/158.0',
  chromeMac:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/155.0.0.0 Safari/537.36',
  safariMac:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.1 Safari/605.1.15',
  safariIphone:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.1 Mobile/15E148 Safari/604.1',
  chromeAndroid:
    'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/155.0.0.0 Mobile Safari/537.36',
  firefoxLinux: 'Mozilla/5.0 (X11; Ubuntu; Linux x86_64; rv:158.0) Gecko/20100101 Firefox/158.0',
} as const;

/** Where each person usually works from (admins, and the customers the audit trail names). */
const DEVICE: Readonly<Partial<Record<string, Device>>> = {
  adm_1: { ip: '49.207.204.18', userAgent: UA.chromeWindows },
  adm_2: { ip: '103.211.18.36', userAgent: UA.edgeWindows },
  adm_3: { ip: '49.36.201.77', userAgent: UA.chromeMac },
  adm_4: { ip: '117.217.43.19', userAgent: UA.chromeAndroid },
  adm_5: { ip: '122.171.66.140', userAgent: UA.safariMac },
  adm_6: { ip: '59.95.12.201', userAgent: UA.chromeWindows },
  adm_7: { ip: '182.73.10.58', userAgent: UA.firefoxWindows },
  adm_8: { ip: '203.192.230.11', userAgent: UA.edgeWindows },
  cus_5: { ip: '49.204.66.13', userAgent: UA.safariIphone },
  cus_12: { ip: '157.48.77.201', userAgent: UA.chromeAndroid },
  cus_20: { ip: '106.198.12.44', userAgent: UA.chromeAndroid },
};

/** Priya Sharma's devices: the signed-in Super Admin's sessions and sign-ins. */
const PRIYA = {
  office: { ip: '49.207.204.18', userAgent: UA.chromeWindows },
  iphone: { ip: '106.51.72.140', userAgent: UA.safariIphone },
  storeCounter: { ip: '122.171.18.94', userAgent: UA.edgeWindows },
  macbook: { ip: '157.45.110.23', userAgent: UA.safariMac },
  apiClient: { ip: '49.207.204.18', userAgent: 'insomnia/11.6.1' },
  android: { ip: '27.61.18.201', userAgent: UA.chromeAndroid },
  homeLaptop: { ip: '49.205.38.77', userAgent: UA.firefoxLinux },
} satisfies Record<string, Device>;

/* -------------------------------------------------------------------- roles */

interface RoleSeed {
  code: string;
  name: string;
  description: string;
  isSystem: boolean;
  isActive: boolean;
  permissions: readonly Permission[];
}

/** WAREHOUSE_LEAD before 3 Dec, when Priya added order.order.update (see the audit trail). */
const WAREHOUSE_LEAD_FIRST: readonly Permission[] = [
  'catalog.product.read',
  'catalog.variant.read',
  'catalog.inventory.read',
  'catalog.inventory.update',
  'order.order.read',
  'order.order.fulfil',
];

const FESTIVE_SALE_EDITOR: readonly Permission[] = [
  'catalog.product.read',
  'catalog.collection.read',
  'catalog.collection.create',
  'catalog.collection.update',
  'pricing.adjustment.read',
  'pricing.adjustment.create',
  'pricing.adjustment.update',
  'pricing.coupon.read',
  'pricing.coupon.create',
  'pricing.coupon.update',
  'media.asset.read',
  'media.asset.upload',
  'media.asset.update',
  'cms.banner.read',
  'cms.banner.create',
  'cms.banner.update',
];

/** The five seeded roles (with their real grants) and three custom ones. */
const ROLE_SEEDS: readonly RoleSeed[] = [
  {
    code: 'SUPER_ADMIN',
    name: 'Super Admin',
    description:
      'Everything, including admin accounts, roles and payment settings. Always holds every permission, also ones added in later releases.',
    isSystem: true,
    isActive: true,
    permissions: ROLE_PERMISSIONS.SUPER_ADMIN,
  },
  {
    code: 'ADMIN',
    name: 'Admin',
    description:
      'Runs the business day to day: catalog, pricing, orders, customers, content and enquiries. Cannot change roles or delete admins.',
    isSystem: true,
    isActive: true,
    permissions: ROLE_PERMISSIONS.ADMIN,
  },
  {
    code: 'CATALOG_MANAGER',
    name: 'Catalog Manager',
    description:
      'Products, categories, attributes, collections, stock levels and the media library.',
    isSystem: true,
    isActive: true,
    permissions: ROLE_PERMISSIONS.CATALOG_MANAGER,
  },
  {
    code: 'ORDER_MANAGER',
    name: 'Order Manager',
    description: 'Orders, shipments, customers and stock levels.',
    isSystem: true,
    isActive: true,
    permissions: ROLE_PERMISSIONS.ORDER_MANAGER,
  },
  {
    code: 'CONTENT_MANAGER',
    name: 'Content Manager',
    description: 'Pages, banners, menus, FAQs, media and enquiries.',
    isSystem: true,
    isActive: true,
    permissions: ROLE_PERMISSIONS.CONTENT_MANAGER,
  },
  {
    code: 'AUDITOR',
    name: 'Auditor',
    description:
      'Read-only access for the statutory audit by Iyer & Associates: sees every screen, changes nothing, exports nothing.',
    isSystem: false,
    isActive: true,
    permissions: PERMISSION_CODES.filter((code) => code.endsWith('.read')),
  },
  {
    code: 'WAREHOUSE_LEAD',
    name: 'Warehouse lead',
    description:
      'Bhiwandi warehouse: stock counts and adjustments, packing and dispatch of confirmed orders.',
    isSystem: false,
    isActive: true,
    permissions: [...WAREHOUSE_LEAD_FIRST, 'order.order.update'],
  },
  {
    code: 'FESTIVE_SALE_EDITOR',
    name: 'Festive-sale editor',
    description:
      'Diwali 2026 sale: sale collections, banners, coupons and price adjustments. Switched off when the sale ended on 11 Nov.',
    isSystem: false,
    isActive: false,
    permissions: FESTIVE_SALE_EDITOR,
  },
];

function seedRoles(): RoleDto[] {
  return ROLE_SEEDS.map((seed, index) => ({
    id: `role_${index + 1}`,
    code: seed.code,
    name: seed.name,
    description: seed.description,
    isSystem: seed.isSystem,
    position: seed.isSystem ? index : 10 + index,
    isActive: seed.isActive,
    permissionCount: seed.permissions.length,
    permissions: [...seed.permissions],
  }));
}

const withoutGrants = ({ permissions: _permissions, ...role }: RoleDto): RoleDto => role;

/** Why a dangerous permission is flagged, as the seed describes it. */
const PERMISSION_NOTES: Partial<Record<Permission, string>> = {
  'system.role.read': 'Sees every role and what it allows; needed to give roles to admins.',
  'system.role.create': 'Defines new roles. A role can only grant what its creator holds.',
  'system.role.update': 'Changes what every admin holding the role can do, from their next click.',
  'system.role.delete': 'Removes a custom role that no admin holds.',
  'system.user.delete': 'Removes an admin account for good; there is no restore.',
  'payment.settings.read': 'Payment provider settings. Payments are on hold in this release.',
  'payment.settings.update': 'Changes payment provider settings. Payments are on hold.',
  'payment.split.read': 'Payout accounts and split rules. Payments are on hold.',
  'payment.split.update': 'Changes payout accounts and split rules. Payments are on hold.',
  'payment.cod.collect':
    'Records the cash a courier or crew collected on a cash-on-delivery order.',
  'order.refund.approve': 'Approves refunds. Refunds are on hold in this release.',
};

/** `GET /admin/permissions`: the registry grouped by area, in the seed's order. */
function permissionRegistry(): PermissionRegistry {
  const groups: PermissionRegistry = {};
  PERMISSION_CODES.forEach((code, index) => {
    const group = permissionGroup(code);
    const dangerous = isDangerousPermission(code);
    const permission: PermissionDto = {
      id: `perm_${String(index + 1).padStart(3, '0')}`,
      code,
      name: PERMISSION_LABELS[code],
      group,
      description: dangerous
        ? (PERMISSION_NOTES[code] ??
          'Downloads data in bulk, which can include customer names, phones and addresses.')
        : null,
      isDangerous: dangerous,
    };
    (groups[group] ??= []).push(permission);
  });
  return groups;
}

/* ------------------------------------------------------------------- admins */

interface StaffSeed {
  id: string;
  name: string;
  email: string;
  status: AdminUserStatus;
  roles: readonly string[];
  phone: string | null;
  added: When;
  /** Who added the account; null for the seed. */
  addedBy: string | null;
  lastLogin: When | null;
  mustChangePassword?: boolean;
  avatarMediaId?: string;
}

type StaffDetail = Omit<StaffSeed, 'id' | 'name' | 'email' | 'status' | 'roles'> & {
  /** Roles given after the first one (reference.ts holds the first). */
  extraRoles?: readonly string[];
};

const STAFF_DETAILS: Partial<Record<string, StaffDetail>> = {
  // Priya's phone and creation time are the ones GET /auth/me reports (fake-api.ts).
  adm_1: { phone: null, added: [97, 0, 30], addedBy: null, lastLogin: [0, 1, 12] },
  adm_2: {
    phone: '9820418873',
    added: [91, 0, 0],
    addedBy: 'adm_1',
    lastLogin: [0, 2, 41],
    avatarMediaId: 'med_avatar_rahul',
  },
  adm_3: {
    phone: '9767043218',
    added: [84, 1, 30],
    addedBy: 'adm_1',
    lastLogin: [0, 0, 47],
    extraRoles: ['FESTIVE_SALE_EDITOR'],
  },
  adm_4: {
    phone: '9930458712',
    added: [77, 1, 0],
    addedBy: 'adm_1',
    lastLogin: [0, 2, 10],
    extraRoles: ['WAREHOUSE_LEAD'],
  },
  adm_5: { phone: '9886723405', added: [70, 0, 0], addedBy: 'adm_1', lastLogin: [2, 22, 15] },
  adm_6: { phone: '9811245096', added: [63, 1, 0], addedBy: 'adm_1', lastLogin: [11, 0, 0] },
  adm_7: { phone: '9873310452', added: [90, 2, 0], addedBy: 'adm_1', lastLogin: [41, 1, 0] },
  // Locked out on 4 Dec; Priya set a temporary password she has not replaced yet.
  adm_8: {
    phone: '9444016628',
    added: [48, 0, 0],
    addedBy: 'adm_1',
    lastLogin: [9, 0, 15],
    mustChangePassword: true,
  },
};

const STAFF: readonly StaffSeed[] = [
  ...ADMINS.map((admin): StaffSeed => {
    const detail = STAFF_DETAILS[admin.id];
    if (!detail) throw new Error(`No staff details for ${admin.id}`);
    const { extraRoles = [], ...rest } = detail;
    return {
      id: admin.id,
      name: admin.name,
      email: admin.email,
      status: admin.status,
      roles: [admin.roleCode, ...extraRoles],
      ...rest,
    };
  }),
  // Invited by the old email flow on Friday: with MAIL_DRIVER=log the invitation never arrived.
  {
    id: 'adm_9',
    name: 'Harpreet Sandhu',
    email: 'harpreet.sandhu@clearwood.test',
    status: 'INVITED',
    roles: ['CONTENT_MANAGER'],
    phone: '9988712340',
    added: [2, 21, 0],
    addedBy: 'adm_2',
    lastLogin: null,
  },
  // Added this morning with a temporary password; has not signed in yet.
  {
    id: 'adm_10',
    name: 'Vivek Menon',
    email: 'vivek.menon@clearwood.test',
    status: 'ACTIVE',
    roles: ['ORDER_MANAGER'],
    phone: null,
    added: [0, 0, 25],
    addedBy: 'adm_2',
    lastLogin: null,
    mustChangePassword: true,
  },
];

function staffUser(seed: StaffSeed, roles: readonly RoleDto[]): AdminUserDto {
  return {
    id: seed.id,
    email: seed.email,
    name: seed.name,
    phone: seed.phone,
    status: seed.status,
    avatarMediaId: seed.avatarMediaId ?? null,
    mustChangePassword: seed.mustChangePassword ?? false,
    lastLoginAt: seed.lastLogin ? at(seed.lastLogin) : null,
    createdAt: at(seed.added),
    roles: seed.roles.flatMap((code) => {
      const role = roles.find((candidate) => candidate.code === code);
      return role ? [{ id: role.id, code: role.code, name: role.name }] : [];
    }),
  };
}

/* ----------------------------------------------------------------- sessions */

/** The signed-in admin's devices (`GET /admin/auth/sessions`). */
function adminSessions(): SessionDto[] {
  const session = (
    device: Device,
    signedInAt: When,
    renewed: When | null,
    current = false,
    labelled = true,
  ) => {
    const id = `fam_${hexOf(`${device.ip} ${device.userAgent}`, 16)}`;
    const [days, hours, minutes] = renewed ?? signedInAt;
    return {
      id,
      familyId: id,
      // ab9ebcb: the sign-in form's label; without one the API names the device from its
      // User-Agent, and an API client's it cannot read stays null ("Unknown device").
      deviceLabel: labelled ? deviceLabel(device.userAgent) : null,
      ip: device.ip,
      userAgent: device.userAgent,
      // ab9ebcb: createdAt is the sign-in, lastUsedAt the latest renewal (null until one).
      createdAt: at(signedInAt),
      // ADMIN_REFRESH_TOKEN_TTL: a session ends 7 days after its latest renewal.
      expiresAt: ago(days - 7, hours, minutes),
      lastUsedAt: renewed ? at(renewed) : null,
      isCurrent: current,
    } satisfies SessionDto;
  };
  return [
    // Signed in when /auth/me's lastLoginAt says (1 h 12 min ago), renewed 9 minutes ago.
    session(PRIYA.office, [0, 1, 12], [0, 0, 9], true),
    session(PRIYA.iphone, [4, 8, 0], [0, 13, 20]),
    session(PRIYA.storeCounter, [1, 19, 5], null),
    session(PRIYA.macbook, [5, 3, 0], [3, 20, 30]),
    // Signed in from an API client, which sends no device label.
    session(PRIYA.apiClient, [5, 1, 50], null, false, false),
    session(PRIYA.android, [6, 1, 25], null),
    // Expired yesterday: listed only with includeExpired=true.
    session(PRIYA.homeLaptop, [9, 0, 0], [8, 2, 0]),
  ];
}

/* -------------------------------------------------------------------- audit */

interface AuditSpec {
  at: When;
  /** adm_… or cus_… for a person; null for the system (seeds and background jobs). */
  by: string | null;
  action: AuditAction;
  entity: string;
  entityId: string | null;
  severity: AuditSeverity;
  changes?: unknown;
  meta?: unknown;
  /** Rows one request wrote share its request id. */
  request?: string;
  /** The device, when not the actor's usual one. */
  from?: Device;
  /** A sign-in attempt for an email no admin has. */
  email?: string;
}

/** What the price of the queen bed was before this morning's change (the index still has it). */
const PRICE_CUT = rupees(4_000);

const signedIn = (
  by: string,
  when: When,
  from: Device = DEVICE[by] ?? PRIYA.office,
): AuditSpec => ({
  at: when,
  by,
  action: 'LOGIN',
  entity: 'AdminUser',
  entityId: by,
  severity: 'INFO',
  from,
  // The admin's sign-in form sends a device label; an API client sends none.
  meta: { deviceLabel: from === PRIYA.apiClient ? null : deviceLabel(from.userAgent) },
});

/** Every account's creation and first role, from the seed's Super Admin onwards. */
function staffHistory(): AuditSpec[] {
  return STAFF.flatMap((seed): AuditSpec[] => {
    const invited = seed.status === 'INVITED';
    const request = `add ${seed.id}`;
    return [
      {
        at: seed.added,
        by: seed.addedBy,
        action: 'CREATE',
        entity: 'AdminUser',
        entityId: seed.id,
        severity: 'NOTICE',
        request,
        changes: {
          email: seed.email,
          name: seed.name,
          status: invited ? 'INVITED' : 'ACTIVE',
          mustChangePassword: seed.addedBy !== null && !invited,
        },
        meta: seed.addedBy
          ? invited
            ? { invitation: 'Written to the server log only (MAIL_DRIVER=log); no email was sent' }
            : { temporaryPassword: true }
          : { source: 'seed' },
      },
      {
        at: seed.added,
        by: seed.addedBy,
        action: 'ROLE_ASSIGNED',
        entity: 'AdminUser',
        entityId: seed.id,
        severity: 'CRITICAL',
        request,
        changes: { roles: { from: [], to: seed.roles.slice(0, 1) } },
      },
    ];
  });
}

/** Everything else the team, the customers and the background jobs did. */
function auditEvents(): AuditSpec[] {
  const queenBed = productRef('prd_7');
  const diningTable = productRef('prd_26');
  const scheduled = productRef('prd_31');
  const upcoming = productRef('prd_5');
  const wardrobe = productRef('prd_8');
  const swing = productRef('prd_14');
  const restored = productRef('prd_45');
  const withdrawn = productRef('prd_40');
  const archived = productRef('prd_6');
  const tvUnit = productRef('prd_4');
  return [
    // Monday 7 Dec
    {
      at: [0, 0, 4],
      by: 'adm_3',
      action: 'UPDATE',
      entity: 'Product',
      entityId: queenBed.id,
      severity: 'INFO',
      changes: {
        basePricePaise: { from: queenBed.pricePaise + PRICE_CUT, to: queenBed.pricePaise },
      },
      meta: { sku: queenBed.sku, fields: ['basePricePaise'] },
    },
    {
      at: [0, 0, 12],
      by: 'adm_3',
      action: 'PUBLISH',
      entity: 'Product',
      entityId: diningTable.id,
      severity: 'INFO',
      changes: { status: { from: 'DRAFT', to: 'ACTIVE' } },
      meta: { sku: diningTable.sku, slug: diningTable.slug },
    },
    {
      at: [0, 0, 30],
      by: 'adm_3',
      action: 'CREATE',
      entity: 'Media',
      entityId: 'med_p26_front',
      severity: 'INFO',
      meta: { originalName: `${diningTable.slug}-front.jpg`, folder: 'products/dining' },
    },
    {
      at: [0, 0, 35],
      by: 'adm_3',
      action: 'IMPORT',
      entity: 'Product',
      entityId: null,
      severity: 'NOTICE',
      meta: {
        file: 'new-arrivals-december.csv',
        rows: 23,
        created: 6,
        updated: 16,
        failed: 1,
        errors: ['Row 17: no category is called "Daybeds"'],
      },
    },
    signedIn('adm_3', [0, 0, 47]),
    signedIn('adm_1', [0, 1, 12], PRIYA.office),
    {
      at: [0, 1, 40],
      by: 'adm_4',
      action: 'UPDATE',
      entity: 'Order',
      entityId: 'ord_3',
      severity: 'INFO',
      changes: { status: { from: 'CONFIRMED', to: 'PROCESSING' } },
    },
    {
      at: [0, 1, 50],
      by: 'adm_2',
      action: 'CREATE',
      entity: 'Media',
      entityId: 'med_bn_republic',
      severity: 'INFO',
      meta: { originalName: 'republic-day-2027-teaser.jpg', folder: 'banners' },
    },
    {
      at: [0, 1, 58],
      by: 'adm_4',
      action: 'UPDATE',
      entity: 'ProductVariant',
      entityId: `var_${wardrobe.id}_1`,
      severity: 'INFO',
      changes: { stockQty: { from: 6, to: 4 } },
      meta: { sku: wardrobe.sku, reason: 'Two units damaged in transit from Bhiwandi to Pune' },
    },
    signedIn('adm_4', [0, 2, 10]),
    signedIn('adm_2', [0, 2, 41]),
    {
      at: [0, 4, 30],
      by: null,
      action: 'PUBLISH',
      entity: 'Product',
      entityId: scheduled.id,
      severity: 'INFO',
      changes: { publishedAt: { from: null, to: at([0, 4, 30]) } },
      meta: { job: 'publish-scheduled-products', sku: scheduled.sku },
    },
    {
      at: [0, 6, 58],
      by: 'cus_12',
      action: 'LOGIN_FAILED',
      entity: 'Customer',
      entityId: 'cus_12',
      severity: 'WARNING',
      meta: {
        reason: 'INVALID_CREDENTIALS',
        failedAttempts: 5,
        lockedUntil: after([0, 6, 58], 15),
      },
    },
    {
      at: [0, 9, 12],
      by: null,
      email: 'admin@clearwood.in',
      action: 'LOGIN_FAILED',
      entity: 'AdminUser',
      entityId: null,
      severity: 'WARNING',
      from: {
        ip: '185.220.101.47',
        userAgent: 'Mozilla/5.0 (X11; Linux x86_64; rv:128.0) Gecko/20100101 Firefox/128.0',
      },
      meta: { reason: 'UNKNOWN_EMAIL', attemptsFromThisAddress: 14 },
    },
    {
      at: [0, 13, 42],
      by: 'adm_1',
      action: 'SETTING_CHANGED',
      entity: 'Setting',
      entityId: 'shipping.freeDeliveryThresholdPaise',
      severity: 'NOTICE',
      from: PRIYA.iphone,
      changes: { value: { from: rupees(30_000), to: rupees(25_000) } },
      meta: { reason: 'Winter sale: free delivery above ₹25,000 until 20 Dec' },
    },
    signedIn('adm_1', [0, 13, 50], PRIYA.iphone),
    // Sunday 6 Dec
    {
      at: [1, 1, 20],
      by: 'adm_2',
      action: 'EXPORT',
      entity: 'Order',
      entityId: null,
      severity: 'NOTICE',
      meta: { report: 'SALES_SUMMARY', period: '1–30 Nov 2026', rows: 412, format: 'CSV' },
    },
    {
      at: [1, 2, 45],
      by: 'cus_20',
      action: 'PASSWORD_RESET',
      entity: 'Customer',
      entityId: 'cus_20',
      severity: 'NOTICE',
      meta: { method: 'OTP to the registered mobile number', sessionsEnded: 2 },
    },
    {
      at: [1, 4, 5],
      by: 'cus_5',
      action: 'TOKEN_REUSE_DETECTED',
      entity: 'Customer',
      entityId: 'cus_5',
      severity: 'CRITICAL',
      meta: {
        firstUsedFrom: '49.204.66.13',
        reusedFrom: '103.152.220.9',
        action: 'Every session of this customer was signed out',
      },
    },
    // Saturday 5 Dec
    {
      at: [1, 19, 30],
      by: 'adm_1',
      action: 'UPDATE',
      entity: 'Enquiry',
      entityId: 'enq_4',
      severity: 'INFO',
      from: PRIYA.storeCounter,
      changes: { status: { from: 'NEW', to: 'CONTACTED' } },
    },
    signedIn('adm_1', [1, 21, 10], PRIYA.storeCounter),
    {
      at: [2, 0, 15],
      by: 'adm_2',
      action: 'LOGOUT',
      entity: 'AdminUser',
      entityId: 'adm_2',
      severity: 'INFO',
    },
    // Friday 4 Dec
    {
      at: [2, 21, 20],
      by: 'adm_5',
      action: 'PUBLISH',
      entity: 'Page',
      entityId: 'pg_3',
      severity: 'INFO',
      changes: { status: { from: 'DRAFT', to: 'PUBLISHED' } },
    },
    signedIn('adm_5', [2, 22, 15]),
    {
      at: [3, 0, 40],
      by: 'adm_1',
      action: 'PASSWORD_RESET',
      entity: 'AdminUser',
      entityId: 'adm_8',
      severity: 'CRITICAL',
      changes: { mustChangePassword: { from: false, to: true } },
      meta: {
        reason: 'Locked out after five failed sign-ins; temporary password given over the phone',
        sessionsEnded: 1,
      },
    },
    {
      at: [3, 1, 10],
      by: 'adm_8',
      action: 'LOGIN_FAILED',
      entity: 'AdminUser',
      entityId: 'adm_8',
      severity: 'WARNING',
      meta: {
        reason: 'INVALID_CREDENTIALS',
        failedAttempts: 5,
        lockedUntil: after([3, 1, 10], 15),
      },
    },
    {
      at: [3, 1, 45],
      by: 'adm_3',
      action: 'DELETE',
      entity: 'Media',
      entityId: 'med_blurry',
      severity: 'NOTICE',
      meta: { originalName: `${tvUnit.slug}-front-blurry.jpg`, movedToTrash: true },
    },
    // Thursday 3 Dec
    {
      at: [3, 15, 20],
      by: 'adm_1',
      action: 'LOGOUT',
      entity: 'AdminUser',
      entityId: 'adm_1',
      severity: 'INFO',
      from: PRIYA.macbook,
    },
    {
      at: [3, 20, 30],
      by: 'adm_1',
      action: 'UPDATE',
      entity: 'Role',
      entityId: 'role_7',
      severity: 'CRITICAL',
      from: PRIYA.macbook,
      changes: { permissions: { added: ['order.order.update'], removed: [] } },
      meta: { code: 'WAREHOUSE_LEAD', permissionCount: { from: 6, to: 7 } },
    },
    signedIn('adm_1', [3, 23, 5], PRIYA.macbook),
    {
      at: [4, 2, 0],
      by: 'adm_2',
      action: 'SETTING_CHANGED',
      entity: 'Setting',
      entityId: 'catalog.newArrivalDays',
      severity: 'NOTICE',
      changes: { value: { from: 30, to: 45 } },
    },
    // Wednesday 2 Dec
    {
      at: [4, 22, 40],
      by: 'adm_3',
      action: 'UPDATE',
      entity: 'Product',
      entityId: upcoming.id,
      severity: 'INFO',
      changes: { publishAt: { from: null, to: ahead(3, 0.5) } },
      meta: { sku: upcoming.sku },
    },
    {
      at: [4, 23, 10],
      by: 'adm_5',
      action: 'PERMISSION_DENIED',
      entity: 'Product',
      entityId: swing.id,
      severity: 'WARNING',
      meta: {
        required: ['catalog.product.update'],
        method: 'PATCH',
        path: `/api/v1/admin/catalog/products/${swing.id}`,
      },
    },
    {
      at: [5, 1, 0],
      by: 'adm_2',
      action: 'CREATE',
      entity: 'Coupon',
      entityId: 'cpn_winter10',
      severity: 'INFO',
      changes: {
        code: 'WINTER10',
        percentOffBp: 1000,
        minOrderPaise: rupees(25_000),
        maxDiscountPaise: rupees(5_000),
        endsAt: ahead(13),
      },
    },
    signedIn('adm_1', [5, 2, 0], PRIYA.apiClient),
    // Tuesday 1 Dec
    {
      at: [5, 21, 0],
      by: 'adm_3',
      action: 'UNPUBLISH',
      entity: 'Product',
      entityId: withdrawn.id,
      severity: 'INFO',
      changes: { status: { from: 'ACTIVE', to: 'DRAFT' } },
      meta: { sku: withdrawn.sku, reason: 'The supplier discontinued this finish' },
    },
    {
      at: [5, 23, 30],
      by: 'adm_3',
      action: 'RESTORE',
      entity: 'Product',
      entityId: restored.id,
      severity: 'NOTICE',
      meta: { sku: restored.sku },
    },
    signedIn('adm_1', [6, 1, 40], PRIYA.android),
    {
      at: [6, 10, 30],
      by: null,
      action: 'UPDATE',
      entity: 'Collection',
      entityId: 'col_3',
      severity: 'INFO',
      meta: { job: 'evaluate-automatic-collections', matched: 18, added: 2, removed: 1 },
    },
    // Monday 30 Nov: the winter sale banner (live 1 to 20 Dec)
    {
      at: [7, 0, 30],
      by: 'adm_3',
      action: 'UPDATE',
      entity: 'Category',
      entityId: 'cat_bar',
      severity: 'NOTICE',
      changes: { isActive: { from: true, to: false } },
      meta: { name: 'Bar cabinets', reason: 'No stock until the new range arrives' },
    },
    {
      at: [7, 1, 0],
      by: 'adm_3',
      action: 'DELETE',
      entity: 'Product',
      entityId: restored.id,
      severity: 'NOTICE',
      meta: { sku: restored.sku, movedToTrash: true },
    },
    {
      at: [7, 1, 40],
      by: 'adm_5',
      action: 'CREATE',
      entity: 'Banner',
      entityId: 'bnr_winter_hero',
      severity: 'INFO',
      changes: {
        title: 'Winter sale 2026',
        placement: 'HOME_HERO',
        startsAt: ago(6),
        endsAt: ahead(13),
      },
    },
    {
      at: [7, 1, 55],
      by: 'adm_5',
      action: 'UPDATE',
      entity: 'Media',
      entityId: 'med_bn_winter_desktop',
      severity: 'INFO',
      changes: {
        altText: {
          from: null,
          to: 'Teak sofa with wool throws by a window: winter sale, up to 25% off',
        },
      },
    },
    {
      at: [7, 2, 5],
      by: 'adm_5',
      action: 'CREATE',
      entity: 'Media',
      entityId: 'med_bn_winter_desktop',
      severity: 'INFO',
      meta: {
        originalName: 'winter-sale-2026-hero-desktop.jpg',
        folder: 'banners/winter-sale-2026',
      },
    },
    // Late November
    {
      at: [8, 1, 20],
      by: 'adm_3',
      action: 'UPDATE',
      entity: 'Product',
      entityId: archived.id,
      severity: 'NOTICE',
      changes: { status: { from: 'ACTIVE', to: 'ARCHIVED' } },
      meta: { sku: archived.sku, reason: 'Hydraulic lift recalled by the supplier' },
    },
    signedIn('adm_1', [8, 3, 10], PRIYA.homeLaptop),
    {
      at: [9, 0, 5],
      by: 'adm_8',
      action: 'PERMISSION_DENIED',
      entity: 'Product',
      entityId: null,
      severity: 'WARNING',
      meta: {
        required: ['catalog.product.export'],
        method: 'GET',
        path: '/api/v1/admin/catalog/export/products',
      },
    },
    signedIn('adm_8', [9, 0, 15]),
    {
      at: [10, 22, 5],
      by: 'adm_1',
      action: 'UPDATE',
      entity: 'AdminUser',
      entityId: 'adm_6',
      severity: 'CRITICAL',
      changes: { status: { from: 'ACTIVE', to: 'SUSPENDED' } },
      meta: {
        reason:
          'Refresh token reused from an unknown network. Suspended until Sunil confirms his devices.',
        sessionsEnded: 0,
      },
    },
    {
      at: [10, 22, 39],
      by: null,
      action: 'SESSION_REVOKED',
      entity: 'AdminUser',
      entityId: 'adm_6',
      severity: 'CRITICAL',
      meta: { reason: 'TOKEN_REUSE', sessionsEnded: 2 },
    },
    {
      at: [10, 22, 40],
      by: 'adm_6',
      action: 'TOKEN_REUSE_DETECTED',
      entity: 'AdminUser',
      entityId: 'adm_6',
      severity: 'CRITICAL',
      from: { ip: '45.112.3.77', userAgent: 'python-requests/2.32.3' },
      meta: { firstUsedFrom: '59.95.12.201', reusedFrom: '45.112.3.77' },
    },
    signedIn('adm_6', [11, 0, 0]),
    {
      at: [12, 1, 0],
      by: 'adm_5',
      action: 'DELETE',
      entity: 'Media',
      entityId: 'med_old_logo',
      severity: 'NOTICE',
      meta: { originalName: 'clearwood-logo-2025.png', movedToTrash: true },
    },
    {
      at: [13, 1, 30],
      by: 'adm_4',
      action: 'PASSWORD_CHANGE',
      entity: 'AdminUser',
      entityId: 'adm_4',
      severity: 'NOTICE',
      meta: { otherSessionsEnded: 1 },
    },
    {
      at: [14, 1, 55],
      by: 'adm_1',
      action: 'ROLE_ASSIGNED',
      entity: 'AdminUser',
      entityId: 'adm_4',
      severity: 'CRITICAL',
      changes: {
        roles: { from: ['ORDER_MANAGER'], to: ['ORDER_MANAGER', 'WAREHOUSE_LEAD'] },
      },
    },
    {
      at: [14, 2, 0],
      by: 'adm_1',
      action: 'CREATE',
      entity: 'Role',
      entityId: 'role_7',
      severity: 'CRITICAL',
      changes: {
        code: 'WAREHOUSE_LEAD',
        name: 'Warehouse lead',
        permissions: WAREHOUSE_LEAD_FIRST,
      },
    },
    // The Diwali sale (23 Oct to 11 Nov)
    {
      at: [25, 22, 30],
      by: 'adm_2',
      action: 'UPDATE',
      entity: 'Coupon',
      entityId: 'cpn_diwali15',
      severity: 'NOTICE',
      changes: { isActive: { from: true, to: false } },
      meta: { code: 'DIWALI15', redemptions: 312 },
    },
    {
      at: [25, 23, 0],
      by: 'adm_1',
      action: 'UPDATE',
      entity: 'Role',
      entityId: 'role_8',
      severity: 'CRITICAL',
      changes: { isActive: { from: true, to: false } },
      meta: { code: 'FESTIVE_SALE_EDITOR', reason: 'The Diwali sale ended on 11 Nov' },
    },
    {
      at: [25, 23, 10],
      by: 'adm_1',
      action: 'ROLE_REVOKED',
      entity: 'AdminUser',
      entityId: 'adm_5',
      severity: 'CRITICAL',
      changes: {
        roles: { from: ['CONTENT_MANAGER', 'FESTIVE_SALE_EDITOR'], to: ['CONTENT_MANAGER'] },
      },
    },
    {
      at: [26, 0, 0],
      by: null,
      action: 'UNPUBLISH',
      entity: 'Banner',
      entityId: 'bnr_diwali_hero',
      severity: 'INFO',
      meta: { job: 'banner-schedule', reason: 'The banner reached its end date' },
    },
    {
      at: [25, 2, 5],
      by: 'adm_3',
      action: 'CREATE',
      entity: 'Brand',
      entityId: 'brd_channapatna',
      severity: 'INFO',
      changes: { name: 'Channapatna Crafts', slug: 'channapatna-crafts' },
    },
    {
      at: [30, 1, 50],
      by: 'adm_3',
      action: 'CREATE',
      entity: 'Attribute',
      entityId: 'att_finish',
      severity: 'INFO',
      changes: {
        code: 'WOOD_FINISH',
        name: 'Wood finish',
        values: ['Honey oak', 'Walnut matte', 'Natural teak', 'Espresso', 'Provincial teak'],
      },
    },
    {
      at: [45, 0, 30],
      by: 'adm_5',
      action: 'PUBLISH',
      entity: 'Banner',
      entityId: 'bnr_diwali_hero',
      severity: 'INFO',
      changes: { status: { from: 'DRAFT', to: 'PUBLISHED' } },
      meta: { placement: 'HOME_HERO' },
    },
    {
      at: [37, 0, 0],
      by: 'adm_2',
      action: 'UPDATE',
      entity: 'AdminUser',
      entityId: 'adm_7',
      severity: 'CRITICAL',
      changes: { status: { from: 'ACTIVE', to: 'DISABLED' } },
      meta: { reason: 'Left ClearWood on 31 Oct', sessionsEnded: 1 },
    },
    {
      at: [41, 0, 30],
      by: 'adm_7',
      action: 'EXPORT',
      entity: 'Product',
      entityId: null,
      severity: 'NOTICE',
      meta: { entity: 'products', rows: 58, format: 'CSV' },
    },
    signedIn('adm_7', [41, 1, 0]),
    {
      at: [49, 1, 0],
      by: 'adm_1',
      action: 'CREATE',
      entity: 'Role',
      entityId: 'role_6',
      severity: 'CRITICAL',
      changes: {
        code: 'AUDITOR',
        name: 'Auditor',
        permissions: PERMISSION_CODES.filter((code) => code.endsWith('.read')),
      },
    },
    {
      at: [58, 1, 48],
      by: 'adm_1',
      action: 'ROLE_ASSIGNED',
      entity: 'AdminUser',
      entityId: 'adm_5',
      severity: 'CRITICAL',
      changes: {
        roles: { from: ['CONTENT_MANAGER'], to: ['CONTENT_MANAGER', 'FESTIVE_SALE_EDITOR'] },
      },
    },
    {
      at: [58, 1, 50],
      by: 'adm_1',
      action: 'ROLE_ASSIGNED',
      entity: 'AdminUser',
      entityId: 'adm_3',
      severity: 'CRITICAL',
      changes: {
        roles: { from: ['CATALOG_MANAGER'], to: ['CATALOG_MANAGER', 'FESTIVE_SALE_EDITOR'] },
      },
    },
    {
      at: [58, 2, 0],
      by: 'adm_1',
      action: 'CREATE',
      entity: 'Role',
      entityId: 'role_8',
      severity: 'CRITICAL',
      changes: {
        code: 'FESTIVE_SALE_EDITOR',
        name: 'Festive-sale editor',
        permissions: FESTIVE_SALE_EDITOR,
      },
    },
    {
      at: [97, 0, 40],
      by: null,
      action: 'IMPORT',
      entity: 'Media',
      entityId: null,
      severity: 'INFO',
      meta: {
        source: 'seed',
        files: ['og-default-clearwood.jpg', 'clearwood-studio-logo.svg', 'clearwood-logo-2025.png'],
      },
    },
  ];
}

/**
 * A change as the API records it (backend audit.service `diff`): the changed keys' values before
 * and after, `{ before: { status: 'DRAFT' }, after: { status: 'ACTIVE' } }`. The specs above write
 * each key as `{ from, to }`, and a create as its new values.
 */
function beforeAfter(changes: unknown): unknown {
  if (!changes || typeof changes !== 'object' || 'before' in changes) return changes ?? null;
  const entries = Object.entries(changes as Record<string, unknown>);
  const pairs = entries.filter(
    (entry): entry is [string, { from: unknown; to: unknown }] =>
      typeof entry[1] === 'object' && entry[1] !== null && 'from' in entry[1] && 'to' in entry[1],
  );
  // A create's values: nothing before them (the API's diff of {} and the new record).
  if (pairs.length === 0) {
    return {
      before: Object.fromEntries(entries.map(([key]) => [key, null])),
      after: Object.fromEntries(entries),
    };
  }
  if (pairs.length !== entries.length) return changes;
  return {
    before: Object.fromEntries(pairs.map(([key, pair]) => [key, pair.from])),
    after: Object.fromEntries(pairs.map(([key, pair]) => [key, pair.to])),
  };
}

/** ec539b9 (H): what an audit row names its record by; null when the fake cannot say. */
function entityLabelOf(entity: string, id: string, staff: readonly AdminUserDto[]): string | null {
  switch (entity) {
    case 'Product':
      return productById(id)?.name ?? null;
    case 'Category':
      return categoryById(id)?.name ?? null;
    case 'Customer':
      return customerById(id)?.name ?? null;
    case 'AdminUser':
      return staff.find((user) => user.id === id)?.name ?? null;
    default:
      return null;
  }
}

function auditTrail(staff: readonly AdminUserDto[]): AuditLogDto[] {
  return [...staffHistory(), ...auditEvents()]
    .sort((a, b) => minutesBefore(b.at) - minutesBefore(a.at))
    .map((spec, index): AuditLogDto => {
      const admin = staff.find((user) => user.id === spec.by);
      const customer = spec.by ? customerById(spec.by) : undefined;
      const actorType: PrincipalType = customer
        ? 'CUSTOMER'
        : admin || spec.email
          ? 'ADMIN_USER'
          : 'SYSTEM';
      const realm: AuthRealm | null =
        actorType === 'SYSTEM' ? null : actorType === 'CUSTOMER' ? 'CUSTOMER' : 'ADMIN';
      const device = spec.from ?? (spec.by ? DEVICE[spec.by] : undefined);
      return {
        id: `aud_${index + 1}`,
        actorType,
        actorId: admin?.id ?? customer?.id ?? null,
        actorName: admin?.name ?? customer?.name ?? null,
        actorEmail: admin?.email ?? customer?.email ?? spec.email ?? null,
        realm,
        action: spec.action,
        entity: spec.entity,
        entityId: spec.entityId,
        // ec539b9: the record's name, when the trail can name it.
        entityLabel: spec.entityId ? entityLabelOf(spec.entity, spec.entityId, staff) : null,
        severity: spec.severity,
        requestId:
          actorType === 'SYSTEM'
            ? null
            : uuidOf(spec.request ?? `${minutesBefore(spec.at)} ${spec.action} ${spec.entityId}`),
        ip: device?.ip ?? null,
        userAgent: device?.userAgent ?? null,
        meta: spec.meta ?? null,
        changes: beforeAfter(spec.changes),
        createdAt: at(spec.at),
      };
    })
    .reverse();
}

const AUDIT_FILTERS: Readonly<Record<string, (row: AuditLogDto, value: string) => boolean>> = {
  action: (row, value) => row.action === value,
  severity: (row, value) => row.severity === value,
  entity: (row, value) => row.entity === value,
  entityId: (row, value) => row.entityId === value,
  actorId: (row, value) => row.actorId === value,
  actorType: (row, value) => row.actorType === value,
  realm: (row, value) => row.realm === value,
  // Instants as the admin sends them (ISO, UTC), so they compare as text.
  from: (row, value) => row.createdAt >= value,
  to: (row, value) => row.createdAt <= value,
};

/* -------------------------------------------------------------------- media */

const SYSTEM_FOLDER_NAMES: Readonly<Record<(typeof SYSTEM_MEDIA_FOLDERS)[number], string>> = {
  products: 'Products',
  categories: 'Categories',
  collections: 'Collections',
  brands: 'Brands',
  swatches: 'Swatches',
  cms: 'CMS',
  banners: 'Banners',
  avatars: 'Avatars',
  seed: 'Seed',
  uploads: 'Uploads',
};

const SUBFOLDERS: readonly (readonly [id: string, name: string, parentId: string])[] = [
  ['fld_living', 'Living room', 'fld_products'],
  ['fld_sofa_shoot', 'Sofa studio shoot – Nov 2026', 'fld_living'],
  ['fld_bedroom', 'Bedroom', 'fld_products'],
  ['fld_dining', 'Dining', 'fld_products'],
  ['fld_study_outdoor', 'Study and outdoor', 'fld_products'],
  ['fld_stores', 'Store photos', 'fld_cms'],
  ['fld_diwali', 'Diwali 2026', 'fld_banners'],
  ['fld_winter', 'Winter sale 2026', 'fld_banners'],
  ['fld_suppliers', 'Supplier catalogues', 'fld_uploads'],
];

function mediaFolders(): MediaFolderDto[] {
  const folders: MediaFolderDto[] = SYSTEM_MEDIA_FOLDERS.map((slug, position) => ({
    id: `fld_${slug}`,
    name: SYSTEM_FOLDER_NAMES[slug],
    slug,
    path: slug,
    depth: 0,
    position,
    parentId: null,
    isSystem: true,
  }));
  for (const [id, name, parentId] of SUBFOLDERS) {
    const parent = folders.find((folder) => folder.id === parentId);
    if (!parent) throw new Error(`Unknown media folder ${parentId}`);
    const slug = slugify(name);
    folders.push({
      id,
      name,
      slug,
      path: `${parent.path}/${slug}`,
      depth: parent.depth + 1,
      position: folders.filter((folder) => folder.parentId === parentId).length,
      parentId,
      isSystem: false,
    });
  }
  return folders;
}

type UsageSpec = readonly [type: MediaUsageType, entityId: string, field: string | null];

interface AssetSpec {
  id: string;
  name: string;
  folder: string | null;
  at: When;
  w?: number;
  h?: number;
  /** Bytes; estimated from the pixels when not given. */
  size?: number;
  status?: MediaStatus;
  source?: MediaSource;
  alt?: string | null;
  title?: string | null;
  tags?: readonly string[];
  error?: string;
  focal?: FocalPoint;
  /** The artwork seed for mediaUrl (the id when not given). */
  art?: string;
  edited?: When;
  deleted?: When;
  /** The storage check finds no file for it. */
  missingFile?: boolean;
  usage?: readonly UsageSpec[];
}

type Shot = 'front' | 'angle' | 'lifestyle' | 'detail' | 'dimensions' | 'open';

const SHOTS: Readonly<
  Record<
    Shot,
    { w: number; h: number; ext: 'jpg' | 'png'; role: string; alt: (name: string) => string }
  >
> = {
  front: {
    w: 2000,
    h: 2000,
    ext: 'jpg',
    role: 'PRIMARY',
    alt: (name) => `${name}, front view on a white background`,
  },
  angle: {
    w: 2400,
    h: 1600,
    ext: 'jpg',
    role: 'GALLERY',
    alt: (name) => `${name}, three-quarter view`,
  },
  lifestyle: {
    w: 3000,
    h: 2000,
    ext: 'jpg',
    role: 'LIFESTYLE',
    alt: (name) => `${name} styled in a sunlit Indian home`,
  },
  detail: {
    w: 1600,
    h: 1600,
    ext: 'jpg',
    role: 'GALLERY',
    alt: (name) => `Close-up of the grain and joinery of the ${name}`,
  },
  dimensions: {
    w: 1800,
    h: 1200,
    ext: 'png',
    role: 'DIMENSION_SHEET',
    alt: (name) => `Dimension drawing of the ${name}, in centimetres`,
  },
  open: {
    w: 2000,
    h: 2400,
    ext: 'jpg',
    role: 'GALLERY',
    alt: (name) => `${name} with its doors open, showing the shelves and hanging space`,
  },
};

interface Shoot {
  product: string;
  shots: readonly Shot[];
  at: When;
  folder?: string;
  source?: MediaSource;
  /** Shots uploaded without alt text. */
  noAlt?: readonly Shot[];
}

/** Product photography, shot by shot (the front shot is the product's own artwork). */
const SHOOTS: readonly Shoot[] = [
  {
    product: 'prd_1',
    shots: ['front', 'angle', 'lifestyle'],
    at: [24, 22, 10],
    folder: 'fld_sofa_shoot',
  },
  { product: 'prd_2', shots: ['front', 'lifestyle'], at: [24, 21, 40], folder: 'fld_sofa_shoot' },
  {
    product: 'prd_17',
    shots: ['front'],
    at: [24, 21, 5],
    folder: 'fld_sofa_shoot',
    noAlt: ['front'],
  },
  { product: 'prd_3', shots: ['front'], at: [52, 1, 0], source: 'IMPORT' },
  { product: 'prd_4', shots: ['front', 'detail'], at: [9, 1, 30] },
  { product: 'prd_6', shots: ['front', 'dimensions'], at: [60, 0, 15], source: 'IMPORT' },
  { product: 'prd_7', shots: ['front'], at: [33, 22, 0] },
  { product: 'prd_8', shots: ['front', 'open'], at: [18, 0, 50] },
  { product: 'prd_10', shots: ['front', 'lifestyle'], at: [4, 1, 20] },
  { product: 'prd_12', shots: ['front'], at: [66, 1, 0], source: 'IMPORT' },
  { product: 'prd_14', shots: ['front', 'lifestyle'], at: [12, 0, 10], noAlt: ['lifestyle'] },
  { product: 'prd_22', shots: ['front', 'angle'], at: [2, 23, 40], noAlt: ['angle'] },
  { product: 'prd_26', shots: ['front'], at: [0, 0, 30] },
  { product: 'prd_64', shots: ['front', 'lifestyle', 'detail'], at: [44, 0, 0] },
];

const ROOM_FOLDERS: Partial<Record<string, string>> = {
  cat_sofas: 'fld_living',
  cat_coffee: 'fld_living',
  cat_tv: 'fld_living',
  cat_accent: 'fld_living',
  cat_beds: 'fld_bedroom',
  cat_wardrobes: 'fld_bedroom',
  cat_bedside: 'fld_bedroom',
  cat_dining_tables: 'fld_dining',
  cat_dining_chairs: 'fld_dining',
  cat_bar: 'fld_dining',
};

const WOOD_NAMES = ['sheesham', 'teak', 'mango wood', 'acacia', 'rosewood'] as const;

/** Product photos that are also used somewhere else in the catalog (col_1's tile). */
const EXTRA_USAGE: Partial<Record<string, readonly UsageSpec[]>> = {
  med_p1_lifestyle: [['COLLECTION_IMAGE', 'col_1', 'imageMediaId']],
};

/** The CMS pages whose blocks show a library file (the content world refers to these ids). */
const PAGE_USAGE: Partial<Record<string, readonly string[]>> = {
  med_bn_diwali_desktop: ['pg_9'],
  med_bn_diwali_mobile: ['pg_9'],
  med_bn_republic: ['pg_14'],
  med_bn_winter_desktop: ['pg_1', 'pg_3'],
  med_bn_winter_mobile: ['pg_1', 'pg_3'],
  med_cat_bedroom_banner: ['pg_1', 'pg_16'],
  med_cat_dining_banner: ['pg_23'],
  med_cat_living_banner: ['pg_22'],
  med_cat_living_mobile: ['pg_22'],
  med_col_festive: ['pg_9'],
  med_p1_angle: ['pg_20'],
  med_p1_lifestyle: ['pg_1', 'pg_20', 'pg_21'],
  med_p2_lifestyle: ['pg_1', 'pg_20'],
  med_p4_detail: ['pg_19'],
  med_p8_open: ['pg_16', 'pg_28'],
  med_p10_lifestyle: ['pg_1', 'pg_16', 'pg_20', 'pg_36'],
  med_p12_front: ['pg_10'],
  med_p14_lifestyle: ['pg_1', 'pg_17'],
  med_p17_front: ['pg_27'],
  med_p22_angle: ['pg_1'],
  med_p22_front: ['pg_20'],
  med_p26_front: ['pg_15'],
  med_p64_detail: ['pg_1', 'pg_4', 'pg_8'],
  med_p64_front: ['pg_9', 'pg_18'],
  med_p64_lifestyle: ['pg_1', 'pg_16', 'pg_23'],
  med_store_indiranagar: ['pg_6'],
  med_up_whatsapp: ['pg_1'],
  med_workshop: ['pg_1', 'pg_4', 'pg_30'],
};

function shootAssets(): AssetSpec[] {
  return SHOOTS.flatMap((shoot) => {
    const product = productRef(shoot.product);
    const category = categoryById(product.categoryId);
    const wood = WOOD_NAMES.find((name) => product.name.toLowerCase().includes(name));
    const short = product.id.replace('prd_', 'p');
    return shoot.shots.map((shot, index): AssetSpec => {
      const spec = SHOTS[shot];
      const id = `med_${short}_${shot}`;
      return {
        id,
        name: `${product.slug}-${shot}.${spec.ext}`,
        folder: shoot.folder ?? ROOM_FOLDERS[product.categoryId] ?? 'fld_study_outdoor',
        at: [shoot.at[0], shoot.at[1], shoot.at[2] - index * 2],
        w: spec.w,
        h: spec.h,
        source: shoot.source,
        alt: shoot.noAlt?.includes(shot) ? null : spec.alt(product.name),
        tags: [wood, category?.name.toLowerCase()].filter((tag): tag is string => Boolean(tag)),
        art: shot === 'front' ? product.image : `${product.image}-${shot}`,
        focal: shot === 'lifestyle' ? { x: 5200, y: 6100 } : undefined,
        usage: [['PRODUCT', product.id, spec.role], ...(EXTRA_USAGE[id] ?? [])],
      };
    });
  });
}

/** Everything in the library that is not a product photo, including files not ready or in trash. */
function libraryAssets(): AssetSpec[] {
  const sofa = productRef('prd_1');
  const tvUnit = productRef('prd_4');
  const wardrobe = productRef('prd_8');
  const diningTable = productRef('prd_10');
  const swing = productRef('prd_14');
  return [
    // Category art
    {
      id: 'med_cat_living_banner',
      name: 'living-room-banner-desktop.jpg',
      folder: 'fld_categories',
      at: [55, 1, 20],
      w: 2880,
      h: 960,
      alt: 'A sheesham sofa and a teak coffee table in a bright living room',
      title: 'Living room – desktop banner',
      tags: ['banner', 'living room'],
      focal: { x: 6200, y: 5400 },
      usage: [['CATEGORY_BANNER', 'cat_living', 'bannerMediaId']],
    },
    {
      id: 'med_cat_living_mobile',
      name: 'living-room-banner-mobile.jpg',
      folder: 'fld_categories',
      at: [55, 1, 14],
      w: 1080,
      h: 1350,
      alt: 'A sheesham sofa in a bright living room',
      title: 'Living room – mobile banner',
      tags: ['banner', 'living room', 'mobile'],
      usage: [['CATEGORY_MOBILE_BANNER', 'cat_living', 'mobileBannerMediaId']],
    },
    {
      id: 'med_cat_bedroom_banner',
      name: 'bedroom-banner-desktop.jpg',
      folder: 'fld_categories',
      at: [55, 0, 50],
      w: 2880,
      h: 960,
      alt: 'A king bed with hydraulic storage and matching bedside tables',
      title: 'Bedroom – desktop banner',
      tags: ['banner', 'bedroom'],
      usage: [['CATEGORY_BANNER', 'cat_bedroom', 'bannerMediaId']],
    },
    {
      id: 'med_cat_dining_banner',
      name: 'dining-banner-desktop.jpg',
      folder: 'fld_categories',
      at: [54, 22, 5],
      w: 2880,
      h: 960,
      alt: 'A six-seater mango wood dining table laid for dinner',
      title: 'Dining – desktop banner',
      tags: ['banner', 'dining'],
      usage: [['CATEGORY_BANNER', 'cat_dining', 'bannerMediaId']],
    },
    {
      id: 'med_icon_sofas',
      name: 'icon-sofas.png',
      folder: 'fld_categories',
      at: [56, 0, 40],
      w: 512,
      h: 512,
      alt: 'Sofa',
      tags: ['icon'],
      usage: [['CATEGORY_ICON', 'cat_sofas', 'iconMediaId']],
    },
    {
      id: 'med_icon_beds',
      name: 'icon-beds.png',
      folder: 'fld_categories',
      at: [56, 0, 36],
      w: 512,
      h: 512,
      alt: 'Bed',
      tags: ['icon'],
      usage: [['CATEGORY_ICON', 'cat_beds', 'iconMediaId']],
    },
    {
      id: 'med_icon_swings',
      name: 'icon-swing-chairs.png',
      folder: 'fld_categories',
      at: [56, 0, 31],
      w: 512,
      h: 512,
      tags: ['icon'],
      usage: [['CATEGORY_ICON', 'cat_swings', 'iconMediaId']],
    },
    // Collections
    {
      id: 'med_col_festive',
      name: 'festive-edit-2026-banner.jpg',
      folder: 'fld_collections',
      at: [46, 1, 0],
      w: 2400,
      h: 900,
      alt: 'Diyas and marigolds around a carved sheesham console',
      title: 'The Festive Edit 2026',
      tags: ['diwali', 'collection'],
      usage: [['COLLECTION_BANNER', 'col_1', 'bannerMediaId']],
    },
    {
      id: 'med_col_winter',
      name: 'winter-warmth-collection.jpg',
      folder: 'fld_collections',
      at: [6, 21, 45],
      w: 1600,
      h: 1600,
      alt: 'A teak armchair with a wool throw beside a floor lamp',
      title: 'Winter warmth',
      tags: ['winter', 'collection'],
      usage: [['COLLECTION_IMAGE', 'col_2', 'imageMediaId']],
    },
    // Brands
    {
      id: 'med_brand_clearwood',
      name: 'clearwood-studio-logo.svg',
      folder: 'fld_brands',
      at: [97, 0, 42],
      w: 600,
      h: 200,
      size: 8_412,
      source: 'SEED',
      alt: 'ClearWood Studio',
      usage: [['BRAND_LOGO', 'brd_clearwood', 'logoMediaId']],
    },
    {
      id: 'med_brand_jodhpur',
      name: 'jodhpur-heritage-works-logo.png',
      folder: 'fld_brands',
      at: [80, 1, 0],
      w: 800,
      h: 320,
      alt: 'Jodhpur Heritage Works',
      usage: [['BRAND_LOGO', 'brd_jodhpur', 'logoMediaId']],
    },
    {
      id: 'med_brand_kerala',
      name: 'kerala-rosewood-co-logo.png',
      folder: 'fld_brands',
      at: [80, 0, 52],
      w: 800,
      h: 320,
      alt: 'Kerala Rosewood Co.',
      usage: [['BRAND_LOGO', 'brd_kerala', 'logoMediaId']],
    },
    {
      id: 'med_brand_channapatna',
      name: 'channapatna-crafts-logo.png',
      folder: 'fld_brands',
      at: [25, 1, 55],
      w: 640,
      h: 640,
      alt: 'Channapatna Crafts',
      usage: [['BRAND_LOGO', 'brd_channapatna', 'logoMediaId']],
    },
    // Swatches
    {
      id: 'med_sw_honey_oak',
      name: 'swatch-honey-oak.jpg',
      folder: 'fld_swatches',
      at: [30, 1, 40],
      w: 240,
      h: 240,
      alt: 'Honey oak finish',
      tags: ['swatch', 'finish'],
      usage: [['ATTRIBUTE_SWATCH', 'atv_finish_honey_oak', 'swatchMediaId']],
    },
    {
      id: 'med_sw_walnut',
      name: 'swatch-walnut-matte.jpg',
      folder: 'fld_swatches',
      at: [30, 1, 37],
      w: 240,
      h: 240,
      alt: 'Walnut matte finish',
      tags: ['swatch', 'finish'],
      usage: [['ATTRIBUTE_SWATCH', 'atv_finish_walnut_matte', 'swatchMediaId']],
    },
    {
      id: 'med_sw_teak',
      name: 'swatch-natural-teak.jpg',
      folder: 'fld_swatches',
      at: [30, 1, 34],
      w: 240,
      h: 240,
      alt: 'Natural teak finish',
      tags: ['swatch', 'finish'],
      usage: [['ATTRIBUTE_SWATCH', 'atv_finish_natural_teak', 'swatchMediaId']],
    },
    {
      id: 'med_sw_indigo',
      name: 'swatch-indigo-cotton.jpg',
      folder: 'fld_swatches',
      at: [28, 22, 0],
      w: 240,
      h: 240,
      alt: 'Indigo cotton upholstery',
      tags: ['swatch', 'fabric'],
      usage: [['ATTRIBUTE_SWATCH', 'atv_colour_indigo', 'swatchMediaId']],
    },
    // Pages, stores, documents and video (the content world's pages use several; see PAGE_USAGE)
    {
      id: 'med_store_indiranagar',
      name: 'store-indiranagar-showroom.jpg',
      folder: 'fld_stores',
      at: [47, 1, 0],
      w: 2400,
      h: 1600,
      alt: 'The ClearWood showroom on 100 Feet Road, Indiranagar, Bengaluru',
      title: 'Indiranagar showroom',
      tags: ['store', 'bengaluru'],
    },
    {
      id: 'med_store_bandra',
      name: 'store-bandra-west-showroom.jpg',
      folder: 'fld_stores',
      at: [47, 0, 40],
      w: 2400,
      h: 1600,
      alt: 'The former ClearWood showroom on Hill Road, Bandra West, Mumbai',
      title: 'Bandra West showroom (closed)',
      tags: ['store', 'mumbai'],
    },
    {
      id: 'med_workshop',
      name: 'jodhpur-workshop-artisans.jpg',
      folder: 'fld_cms',
      at: [62, 1, 0],
      w: 3000,
      h: 2000,
      alt: 'Artisans hand-carving sheesham panels in the Jodhpur workshop',
      title: 'Our workshop',
      tags: ['workshop', 'about us'],
      focal: { x: 4100, y: 3800 },
    },
    // Linked from pages by address, which the library does not count as a use.
    {
      id: 'med_doc_care',
      name: 'sheesham-care-guide.pdf',
      folder: 'fld_cms',
      at: [59, 0, 30],
      size: 1_842_118,
      title: 'Sheesham care guide',
      tags: ['care', 'guide'],
    },
    {
      id: 'med_doc_warranty',
      name: 'clearwood-warranty-terms-2026.pdf',
      folder: 'fld_cms',
      at: [59, 0, 20],
      size: 486_730,
      title: 'Warranty terms 2026',
      tags: ['warranty'],
    },
    // A video or a PDF is stored exactly as uploaded (A-024, 0272fea): READY at once, no sizes,
    // no duration, no renditions.
    {
      id: 'med_video_diwali',
      name: 'diwali-2026-film-30s.mp4',
      folder: 'fld_cms',
      at: [46, 22, 0],
      size: 18_402_331,
      title: 'Diwali 2026 film (30 s)',
      tags: ['diwali', 'video'],
    },
    {
      id: 'med_video_workshop',
      name: 'workshop-tour-jodhpur.mp4',
      folder: 'fld_cms',
      at: [0, 0, 6],
      size: 24_118_904,
      title: 'Workshop tour',
      tags: ['workshop', 'video'],
    },
    // Banners: the Diwali sale (23 Oct to 11 Nov), the winter sale (1 to 20 Dec), Republic Day
    {
      id: 'med_bn_diwali_desktop',
      name: 'diwali-2026-hero-desktop.jpg',
      folder: 'fld_diwali',
      at: [46, 0, 40],
      w: 2880,
      h: 1080,
      alt: 'A living room lit with diyas: up to 30% off sheesham furniture',
      title: 'Diwali 2026 hero – desktop',
      tags: ['diwali', 'hero'],
    },
    {
      id: 'med_bn_diwali_mobile',
      name: 'diwali-2026-hero-mobile.jpg',
      folder: 'fld_diwali',
      at: [46, 0, 35],
      w: 1080,
      h: 1350,
      alt: 'Diyas on a sheesham console: up to 30% off',
      title: 'Diwali 2026 hero – mobile',
      tags: ['diwali', 'hero', 'mobile'],
    },
    {
      id: 'med_bn_winter_desktop',
      name: 'winter-sale-2026-hero-desktop.jpg',
      folder: 'fld_winter',
      at: [7, 2, 5],
      edited: [7, 1, 55],
      w: 2880,
      h: 1080,
      alt: 'Teak sofa with wool throws by a window: winter sale, up to 25% off',
      title: 'Winter sale 2026 hero – desktop',
      tags: ['winter sale', 'hero'],
    },
    {
      id: 'med_bn_winter_mobile',
      name: 'winter-sale-2026-hero-mobile.jpg',
      folder: 'fld_winter',
      at: [7, 2, 3],
      w: 1080,
      h: 1350,
      title: 'Winter sale 2026 hero – mobile',
      tags: ['winter sale', 'hero', 'mobile'],
    },
    {
      id: 'med_bn_republic',
      name: 'republic-day-2027-teaser.jpg',
      folder: 'fld_banners',
      at: [0, 1, 50],
      w: 2880,
      h: 1080,
    },
    // People and seed data
    {
      id: 'med_avatar_rahul',
      name: 'rahul-khanna.jpg',
      folder: 'fld_avatars',
      at: [90, 23, 0],
      w: 400,
      h: 400,
      alt: 'Rahul Khanna',
      usage: [['ADMIN_AVATAR', 'adm_2', 'avatarMediaId']],
    },
    {
      id: 'med_seed_placeholder',
      name: 'placeholder-product.png',
      folder: 'fld_seed',
      at: [97, 0, 44],
      w: 1200,
      h: 1200,
      source: 'SYSTEM',
      alt: 'ClearWood placeholder',
      title: 'Product placeholder',
    },
    {
      id: 'med_seed_og',
      name: 'og-default-clearwood.jpg',
      folder: 'fld_seed',
      at: [97, 0, 43],
      w: 1200,
      h: 630,
      source: 'SEED',
      alt: 'ClearWood Furnitures: 100% in-house manufacturing',
      usage: [['OTHER', 'site.seo', 'defaultOgImageMediaId']],
    },
    // Uploads
    {
      id: 'med_up_whatsapp',
      name: 'IMG-20261203-WA0014.jpg',
      folder: 'fld_uploads',
      at: [3, 22, 50],
      w: 1280,
      h: 960,
    },
    {
      id: 'med_up_catalogue',
      name: 'saharanpur-carvers-catalogue-2026.pdf',
      folder: 'fld_suppliers',
      at: [5, 0, 20],
      status: 'QUARANTINED',
      size: 7_340_012,
      error:
        'The safety scan found executable content in this PDF (embedded JavaScript that starts a program). It cannot be used or downloaded.',
    },
    {
      id: 'med_up_pricelist',
      name: 'jodhpur-heritage-price-list-dec-2026.pdf',
      folder: 'fld_suppliers',
      at: [4, 0, 15],
      size: 912_486,
      title: 'Jodhpur Heritage price list, Dec 2026',
      tags: ['supplier', 'price list'],
    },
    // Not ready yet, or never will be
    {
      id: 'med_uploading',
      name: `${swing.slug}-balcony.jpg`,
      folder: 'fld_study_outdoor',
      at: [0, 0, 1],
      status: 'UPLOADING',
      size: 3_480_221,
    },
    {
      id: 'med_processing',
      name: `${diningTable.slug}-top.jpg`,
      folder: 'fld_dining',
      at: [0, 0, 2],
      status: 'PROCESSING',
      w: 3000,
      h: 2000,
      usage: [['PRODUCT', diningTable.id, 'GALLERY']],
    },
    {
      id: 'med_failed_wardrobe',
      name: `${wardrobe.slug}-detail.jpg`,
      folder: 'fld_bedroom',
      at: [0, 1, 30],
      status: 'FAILED',
      size: 1_048_576,
      missingFile: true,
      error:
        'The image could not be read: the JPEG data ends early, so the file is incomplete. Upload it again from the original.',
    },
    {
      id: 'med_failed_gif',
      name: `${sofa.slug}-360.gif`,
      folder: 'fld_sofa_shoot',
      at: [21, 0, 0],
      status: 'FAILED',
      w: 1200,
      h: 1200,
      size: 23_904_442,
      error:
        'Sizes could not be made: this animated GIF has 412 frames and the limit is 300. Export a shorter loop or an MP4.',
    },
    // In trash
    {
      id: 'med_old_logo',
      name: 'clearwood-logo-2025.png',
      folder: 'fld_brands',
      at: [97, 0, 41],
      deleted: [12, 1, 0],
      w: 800,
      h: 320,
      source: 'SEED',
      alt: 'ClearWood',
    },
    // In trash, but the product's gallery still points at it until someone detaches or restores it.
    {
      id: 'med_blurry',
      name: `${tvUnit.slug}-front-blurry.jpg`,
      folder: 'fld_living',
      at: [9, 1, 40],
      deleted: [3, 1, 45],
      w: 2000,
      h: 2000,
      art: artOf(`${tvUnit.image}-blurry`),
      usage: [['PRODUCT', tvUnit.id, 'GALLERY']],
    },
  ];
}

const MIME_BY_EXTENSION: Partial<Record<string, string>> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  svg: 'image/svg+xml',
  mp4: 'video/mp4',
  pdf: 'application/pdf',
};

const FORMAT_BY_MIME: Partial<Record<string, ImageFormat>> = {
  'image/jpeg': 'JPEG',
  'image/png': 'PNG',
  'image/webp': 'WEBP',
  'image/gif': 'GIF',
  'image/svg+xml': 'SVG',
};

/** Rough bytes per pixel of a stored file in each format. */
const BYTES_PER_PIXEL: Readonly<Record<ImageFormat, number>> = {
  JPEG: 0.19,
  PNG: 0.42,
  WEBP: 0.11,
  AVIF: 0.08,
  SVG: 0.02,
  GIF: 0.5,
};

const WOOD_TONES = [
  '#7a4a2a',
  '#b07a4f',
  '#8f5e3b',
  '#5b3a24',
  '#d2a679',
  '#9c6b43',
  '#c48b5e',
  '#6f4a32',
  '#4e5d4a',
  '#a0522d',
] as const;

const BLURHASHES = [
  'LKO2?U%2Tw=w]~RBVZRi};RPxuwH',
  'LEHV6nWB2yk8pyo0adR*.7kCMdnj',
  'LGF5?xYk^6#M@-5c,1J5@[or[Q6.',
  'L6PZfSi_.AyE_3t7t7R**0o#DgR4',
  'LKN]Rv%2Tw=w]~RBVZRi};RPxuwH',
  'L9AB*A%LPqys8_H=yDR5nMMeVXR5',
] as const;

const kindOf = (mimeType: string): MediaKind =>
  mimeType.startsWith('image/') ? 'IMAGE' : mimeType.startsWith('video/') ? 'VIDEO' : 'DOCUMENT';

/**
 * An artwork seed that draws a piece of furniture. kit.ts's fakeMediaSvg chooses the drawing with
 * a signed shift, so a seed whose hash has the top bit set draws nothing; these seeds draw the same
 * with that code and with the shift fixed. Product photos keep the plain seeds the catalog world's
 * galleries draw (`product-<n>`, `product-<n>-<view>`), so both show the same picture.
 */
function artOf(base: string): string {
  let seed = base;
  for (let attempt = 1; hashOf(seed) >= 2 ** 31; attempt += 1) seed = `${base}-${attempt}`;
  return seed;
}

/** The rendition ladder the server makes for a raster image (`fit: inside` never upscales). */
function renditions(
  id: string,
  art: string,
  width: number,
  height: number,
  source: ImageFormat,
): MediaVariantDto[] {
  return RENDITION_PRESETS.flatMap((preset) => {
    const label = RENDITION_LABELS.find((value) => value === preset.label) ?? 'ORIGINAL';
    const [w, h]: [number, number] =
      preset.fit === 'cover' && preset.height
        ? [Math.min(preset.width, width, height), Math.min(preset.height, width, height)]
        : width <= preset.width
          ? [width, height]
          : [preset.width, Math.round((height * preset.width) / width)];
    const formats: ImageFormat[] = source === 'WEBP' ? ['WEBP'] : ['WEBP', source];
    return formats.map((format): MediaVariantDto => ({
      id: `${id}_${label.toLowerCase()}_${format.toLowerCase()}`,
      label,
      format,
      url: mediaUrl(art, w, h),
      width: w,
      height: h,
      sizeBytes: Math.round(w * h * BYTES_PER_PIXEL[format]) + 412,
      isDefault: label === 'MEDIUM' && format === 'WEBP',
      deviceTarget: preset.deviceTarget,
    }));
  });
}

function placeholderOf(tone: string, width: number, height: number): string {
  const h = Math.max(1, Math.round((8 * height) / width));
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 ${h}"><rect width="8" height="${h}" fill="${tone}"/></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

function buildAsset(spec: AssetSpec, folders: readonly MediaFolderDto[]): MediaDetailDto {
  const extension = spec.name.split('.').pop()?.toLowerCase() ?? '';
  const mimeType = MIME_BY_EXTENSION[extension] ?? 'application/octet-stream';
  const kind = kindOf(mimeType);
  const status = spec.status ?? 'READY';
  const ready = status === 'READY';
  const format = FORMAT_BY_MIME[mimeType];
  const raster = kind === 'IMAGE' && format !== undefined && format !== 'SVG';
  const received = status !== 'UPLOADING';
  // A video or a document has no sizes (backend media.service `original.width || null`).
  const width = received && kind === 'IMAGE' ? (spec.w ?? null) : null;
  const height = received && kind === 'IMAGE' ? (spec.h ?? null) : null;
  const folder = folders.find((candidate) => candidate.id === spec.folder) ?? null;
  const art = spec.art ?? artOf(spec.id);
  const createdAt = at(spec.at);
  const tone = pick(WOOD_TONES, hashOf(spec.id));
  const finished = ready && raster && width !== null && height !== null;
  const usageSpecs: UsageSpec[] = [
    ...(spec.usage ?? []),
    ...(PAGE_USAGE[spec.id] ?? []).map((page): UsageSpec => ['CMS_PAGE', page, null]),
  ];
  const usage: MediaUsageDto[] = usageSpecs.map(([usageType, entityId, field], index) => ({
    id: `${spec.id}_use${index + 1}`,
    usageType,
    entityId,
    field,
    createdAt: after(spec.at, 6 + index * 3),
  }));
  return {
    id: spec.id,
    kind,
    status,
    source: spec.source ?? 'ADMIN_UPLOAD',
    disk: 'local',
    path: `${folder?.path ?? 'uploads'}/${createdAt.slice(0, 4)}/${createdAt.slice(5, 7)}/${hexOf(spec.id, 8)}-${spec.name}`,
    url: mediaUrl(art, spec.w ?? 1200, spec.h ?? spec.w ?? 1200),
    mimeType,
    originalName: spec.name,
    sizeBytes:
      spec.size ??
      Math.round((spec.w ?? 1200) * (spec.h ?? 1200) * BYTES_PER_PIXEL[format ?? 'JPEG'] * 1.6) +
        (hashOf(spec.name) % 40_000),
    width,
    height,
    // The API never measures a video: stored as uploaded, without a duration (A-024).
    durationSec: null,
    altText: spec.alt ?? null,
    title: spec.title ?? null,
    tags: [...(spec.tags ?? [])],
    folderId: folder?.id ?? null,
    folderPath: folder?.path ?? null,
    checksumSha256: received ? hexOf(`sha256 ${spec.id}`, 64) : null,
    dominantColorHex: finished ? tone : null,
    blurhash: finished ? pick(BLURHASHES, hashOf(spec.name)) : null,
    lqipDataUri: finished ? placeholderOf(tone, width, height) : null,
    focalPoint: spec.focal ?? null,
    isOptimized: finished,
    processingError: spec.error ?? null,
    usageCount: usage.length,
    createdAt,
    updatedAt: spec.edited ? at(spec.edited) : ready ? after(spec.at, 1) : createdAt,
    deletedAt: spec.deleted ? at(spec.deleted) : null,
    variants: finished && format ? renditions(spec.id, art, width, height, format) : [],
    usage,
  };
}

const withoutUsage = ({ usage: _usage, ...asset }: MediaDetailDto): MediaAssetDto => asset;

const MEDIA_SORTS: Readonly<Record<string, (asset: MediaAssetDto) => SortValue>> = {
  createdAt: (asset) => asset.createdAt,
  updatedAt: (asset) => asset.updatedAt,
  originalName: (asset) => asset.originalName,
  sizeBytes: (asset) => asset.sizeBytes,
  usageCount: (asset) => asset.usageCount,
};

const MEDIA_CONFIG: MediaConfigDto = {
  maxUploadSizeMb: 25,
  maxUploadFiles: 20,
  maxImageDimension: 6000,
  minProductImageDimension: 1000,
  allowedImageMime: [
    'image/jpeg',
    'image/png',
    'image/webp',
    'image/avif',
    'image/gif',
    'image/svg+xml',
  ],
  allowedVideoMime: ['video/mp4', 'video/webm'],
  allowedDocMime: ['application/pdf'],
  renditions: RENDITION_PRESETS.map((preset) => ({
    label: preset.label,
    width: preset.width,
    ...(preset.height ? { height: preset.height } : {}),
    fit: preset.fit,
    quality: preset.quality,
    formats: [...preset.formats],
    deviceTarget: preset.deviceTarget,
    // D9 (d84323c): the backend's config answer carries both, as the presets have them.
    ...(preset.minWidth ? { minWidth: preset.minWidth } : {}),
    ...(preset.formatsOnly ? { formatsOnly: preset.formatsOnly } : {}),
  })),
  avifEnabled: false,
  driver: 'local',
  presignSupported: false,
};

/** Files on the disk that no library entry points at (left by interrupted uploads). */
const ORPHANED_FILES = [
  'uploads/2026/10/3b7d0c91-IMG-20261019-WA0007.jpg',
  'banners/diwali-2026/2026/10/5e2a8f40-diwali-2026-hero-desktop-v1.jpg',
  'products/bedroom/2026/12/9f1c2e7a-upload.part',
];

function listMedia(world: World, call: ServeCall): FakeReply {
  const includeDeleted = isTrue(call.url.searchParams.get('includeDeleted'));
  const rows = world.media
    .filter((asset) => includeDeleted || asset.deletedAt === null)
    .map(withoutUsage);
  return paginate(sorted(rows, call.url, MEDIA_SORTS, { sort: 'createdAt', order: 'desc' }), call, {
    filters: {
      search: (asset, value) =>
        mentions([asset.originalName, asset.title, asset.altText, ...asset.tags], value),
      folderId: (asset, value) => asset.folderId === value,
      folderPath: (asset, value) => asset.folderPath?.startsWith(value) ?? false,
      kind: (asset, value) => asset.kind === value,
      status: (asset, value) => asset.status === value,
      tag: (asset, value) => asset.tags.includes(value),
      unusedOnly: (asset, value) => !isTrue(value) || asset.usageCount === 0,
      from: (asset, value) => asset.createdAt >= value,
      to: (asset, value) => asset.createdAt <= value,
    },
  });
}

/** `GET /admin/media-folders`: the tree, each folder with the files directly in it. */
function folderTree(world: World): MediaFolderDto[] {
  const counts = new Map<string, number>();
  for (const asset of world.media) {
    if (asset.folderId && !asset.deletedAt)
      counts.set(asset.folderId, (counts.get(asset.folderId) ?? 0) + 1);
  }
  const childrenOf = (parentId: string | null) =>
    world.folders
      .filter((folder) => folder.parentId === parentId)
      .sort((a, b) => a.position - b.position);
  function node(folder: MediaFolderDto): MediaFolderDto {
    return {
      ...folder,
      mediaCount: counts.get(folder.id) ?? 0,
      children: childrenOf(folder.id).map(node),
    };
  }
  return childrenOf(null).map(node);
}

/** `GET /admin/media/gc`: what a read-only storage check finds. */
function storageReport(world: World): MediaGarbageReportDto {
  const stored = world.media.filter((asset) => asset.status !== 'UPLOADING');
  const missing = new Set(
    libraryAssets()
      .filter((spec) => spec.missingFile)
      .map((spec) => spec.id),
  );
  return {
    dryRun: true,
    orphanedFiles: ORPHANED_FILES,
    missingFiles: stored
      .filter((asset) => missing.has(asset.id))
      .map((asset) => ({ mediaId: asset.id, path: asset.path })),
    scannedFiles:
      stored
        .filter((asset) => !missing.has(asset.id))
        .reduce((files, asset) => files + 1 + asset.variants.length, 0) + ORPHANED_FILES.length,
    scannedRows: world.media.length,
  };
}

/* ------------------------------------------------------------------- search */

const NUMBER_WORDS: Partial<Record<string, string>> = {
  '1': 'one',
  '2': 'two',
  '3': 'three',
  '4': 'four',
  '5': 'five',
  '6': 'six',
  '7': 'seven',
  '8': 'eight',
  '10': 'ten',
  '12': 'twelve',
};

/** Lower case, words only, numbers spelt out: how the search driver normalises a query. */
function normalise(text: string): string {
  return text
    .toLowerCase()
    .replace(/&/g, ' and ')
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .map((word) => NUMBER_WORDS[word] ?? word)
    .join(' ');
}

const stem = (word: string) =>
  word.length > 3 && word.endsWith('s') && !word.endsWith('ss') ? word.slice(0, -1) : word;

/**
 * How well a phrase matches some words: the share of its words found. Up to three words must all
 * be found; longer phrases need three in four.
 */
function relevance(words: readonly string[], phrase: string): number {
  const tokens = [...new Set(phrase.split(' ').filter(Boolean))];
  if (tokens.length === 0) return 0;
  const hits = tokens.filter((token) =>
    words.some(
      (word) => stem(word) === stem(token) || (token.length >= 4 && word.startsWith(token)),
    ),
  ).length;
  const needed = tokens.length <= 3 ? tokens.length : Math.ceil(tokens.length * 0.75);
  return hits >= needed ? hits / tokens.length : 0;
}

/** The query rewritten by every active synonym set it contains (the set's longest phrase wins). */
function alternativesFor(query: string, synonyms: readonly SynonymRow[]): string[] {
  const found = new Set<string>();
  for (const set of synonyms) {
    if (!set.isActive) continue;
    const term = normalise(set.term);
    const others = set.synonyms.map(normalise);
    const phrases = set.isTwoWay ? [term, ...others] : [term];
    const phrase = phrases
      .filter((candidate) => ` ${query} `.includes(` ${candidate} `))
      .sort((a, b) => b.length - a.length)[0];
    if (!phrase) continue;
    for (const replacement of [term, ...others].filter((candidate) => candidate !== phrase))
      found.add(` ${query} `.replace(` ${phrase} `, ` ${replacement} `).trim());
  }
  found.delete(query);
  return [...found];
}

const productWords = (product: ProductRef): string[] => {
  const category = categoryById(product.categoryId);
  const parent = category?.parentId ? categoryById(category.parentId) : undefined;
  const brand = BRANDS.find((candidate) => candidate.id === product.brandId);
  return normalise(
    [product.name, category?.name, parent?.name, brand?.name].filter(Boolean).join(' '),
  ).split(' ');
};

/** The live products (stages 0–2) a storefront search finds, best first. */
function findProducts(query: string, synonyms: readonly SynonymRow[]) {
  const normalized = normalise(query);
  const alternatives = alternativesFor(normalized, synonyms);
  const phrases = [normalized, ...alternatives];
  const products = PRODUCTS.filter((product) => product.stage <= 2)
    .map((product) => {
      const words = productWords(product);
      return { product, score: Math.max(...phrases.map((phrase) => relevance(words, phrase))) };
    })
    .filter((match) => match.score > 0)
    .sort((a, b) => b.score - a.score || a.product.name.localeCompare(b.product.name));
  return { normalized, alternatives, phrases, products };
}

const SORT_LABELS: Readonly<Record<ProductSort, string>> = {
  RELEVANCE: 'Most relevant',
  PRICE_ASC: 'Price: low to high',
  PRICE_DESC: 'Price: high to low',
  NEWEST: 'Newest',
  POPULARITY: 'Popular',
  BEST_SELLING: 'Best selling',
  RATING: 'Customer rating',
  NAME_ASC: 'Name: A to Z',
  CURATED: 'Recommended',
};

const SORT_OPTIONS: SortOptionDto[] = PRODUCT_SORTS.map((value) => ({
  value,
  label: SORT_LABELS[value],
  available: value !== 'CURATED',
}));

const CARD_SIZES = [
  ['SMALL', 320],
  ['MEDIUM', 640],
  ['SQUARE', 800],
] as const;

function cardImage(product: ProductRef): ProductImageDto {
  return {
    mediaId: `med_${product.id.replace('prd_', 'p')}_front`,
    url: mediaUrl(product.image, 2000, 2000),
    alt: product.name,
    width: 2000,
    height: 2000,
    blurhash: null,
    lqip: null,
    dominantColorHex: null,
    focalPoint: null,
    sources: CARD_SIZES.map(([label, size]) => ({
      label,
      format: 'WEBP',
      url: mediaUrl(product.image, size, size),
      width: size,
      height: size,
    })),
  };
}

function productCard(product: ProductRef, score: number): ProductCardDto {
  const category = categoryById(product.categoryId);
  const brand = BRANDS.find((candidate) => candidate.id === product.brandId);
  const savings = product.mrpPaise ? product.mrpPaise - product.pricePaise : 0;
  const seed = hashOf(product.id);
  return {
    id: product.id,
    slug: product.slug,
    sku: product.sku,
    name: product.name,
    subtitle: null,
    shortDescription: null,
    brandId: product.brandId,
    brandName: brand?.name ?? null,
    primaryCategorySlug: category?.slug ?? null,
    primaryCategoryName: category?.name ?? null,
    image: cardImage(product),
    hoverImage: null,
    currency: 'INR',
    pricePaise: product.pricePaise,
    indexedMinPricePaise: product.pricePaise,
    indexedMaxPricePaise: product.pricePaise,
    compareAtPricePaise: product.mrpPaise,
    savingsPaise: savings,
    savingsPercentBp: product.mrpPaise ? Math.round((savings * 10_000) / product.mrpPaise) : 0,
    priceNote: null,
    inStock: product.stock > 0,
    stockStatus:
      product.stock === 0 ? 'OUT_OF_STOCK' : product.stock <= 2 ? 'LOW_STOCK' : 'IN_STOCK',
    isMadeToOrder: false,
    leadTimeDays: null,
    allowCustomization: false,
    manufacturedInHouse: product.brandId === 'brd_clearwood',
    ratingAvgBp: 38_000 + (seed % 110) * 100,
    ratingCount: seed % 140,
    soldCount: (seed >> 8) % 260,
    isNewArrival: false,
    isFeatured: false,
    isBestSeller: false,
    badges: savings > 0 ? [{ code: 'SALE', label: 'Sale', color: null }] : [],
    variantCount: 1,
    swatches: [],
    relevanceScore: Math.round(score * 100),
  };
}

/** `GET /search`: the storefront search the Synonyms screen's "Try a search" runs. */
function storefrontSearch(world: World, call: ServeCall): FakeReply {
  const query = call.url.searchParams.get('q') ?? '';
  const limit = clamp(Number(call.url.searchParams.get('limit')) || 24, 1, 48);
  const { normalized, alternatives, phrases, products } = findProducts(query, world.synonyms);
  if (!normalized) {
    return {
      status: 422,
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Request validation failed',
        details: [{ location: 'query', path: 'q', message: 'Enter something to search for' }],
      },
    };
  }
  const empty = call.variant === 'empty';
  const found = empty ? [] : products;
  const categories = empty
    ? []
    : CATEGORIES.filter(
        (category) =>
          category.isActive &&
          phrases.some((phrase) => relevance(normalise(category.name).split(' '), phrase) > 0),
      );
  const brands = empty
    ? []
    : BRANDS.filter((brand) =>
        phrases.some((phrase) => relevance(normalise(brand.name).split(' '), phrase) > 0),
      );
  const prices = found.map(({ product }) => product.pricePaise);
  const response: SearchResponseDto = {
    query,
    normalizedQuery: normalized,
    expandedTerms: alternatives.length > 0 ? phrases : [],
    queryLogId: `sql_${hexOf(`${normalized} ${hashOf(query)}`, 12)}`,
    products: {
      items: found.slice(0, limit).map(({ product, score }) => productCard(product, score)),
      facets: [],
      appliedFilters: [],
      availableSorts: SORT_OPTIONS,
      sort: 'RELEVANCE',
      pricingBasis: 'DEFAULT_GROUP',
      priceBounds: {
        minPaise: prices.length > 0 ? Math.min(...prices) : 0,
        maxPaise: prices.length > 0 ? Math.max(...prices) : 0,
      },
      nextCursor: null,
      query: normalized,
      totalCount: found.length,
    },
    categories:
      categories.length > 0
        ? [
            {
              type: 'CATEGORY',
              total: categories.length,
              items: categories.map((category) => {
                const parent = category.parentId ? categoryById(category.parentId) : undefined;
                return {
                  id: category.id,
                  slug: category.slug,
                  name: category.name,
                  path: parent ? `${parent.slug}/${category.slug}` : category.slug,
                };
              }),
            },
          ]
        : [],
    collections: [],
    brands:
      brands.length > 0
        ? [
            {
              type: 'BRAND',
              total: brands.length,
              items: brands.map(({ id, slug, name }) => ({ id, slug, name })),
            },
          ]
        : [],
    tookMs: 8 + (hashOf(normalized) % 27),
  };
  return { data: response };
}

/** What search indexed for a product, and what it would index now (`search-document`). */
function searchDocument(product: ProductRef, pricePaise: number): Record<string, unknown> {
  const category = categoryById(product.categoryId);
  const parent = category?.parentId ? categoryById(category.parentId) : undefined;
  const brand = BRANDS.find((candidate) => candidate.id === product.brandId);
  return {
    entityType: 'PRODUCT',
    entityId: product.id,
    slug: product.slug,
    title: product.name,
    sku: product.sku,
    brand: brand?.name ?? null,
    categoryPath: [parent?.name, category?.name].filter(Boolean).join(' › '),
    keywords: [...new Set(productWords(product))].join(' '),
    pricePaise,
    compareAtPricePaise: product.mrpPaise,
    inStock: product.stock > 0,
    popularity: (hashOf(product.id) % 900) / 10,
  };
}

/** Searches over the last 30 days (top searches): monthly count and click-through. */
const TOP_SEARCHES: readonly (readonly [query: string, monthly: number, clickThroughBp: number])[] =
  [
    ['sofa', 412, 4630],
    ['3 seater sofa', 286, 5210],
    ['sheesham bed', 241, 2870],
    ['dining table 6 seater', 198, 5530],
    ['wardrobe', 176, 4410],
    ['king size bed with storage', 164, 5960],
    ['tv unit', 151, 3870],
    ['almirah', 133, 4120],
    ['coffee table', 127, 3950],
    ['study table', 109, 3480],
    ['jhoola', 96, 5740],
    ['teak dining set', 81, 4390],
    ['bookshelf', 74, 3310],
    ['l shape sofa', 69, 5020],
    ['bedside table', 63, 3650],
    ['swing chair', 57, 4810],
    ['sheesham sofa set', 52, 4470],
    ['wall mirror', 46, 2890],
    ['floor lamp', 39, 2540],
    ['center table', 31, 3920],
    ['rosewood', 28, 3310],
    ['maharaja dining set', 24, 7080],
  ];

/**
 * Searches that found nothing: monthly count and when last seen. "sheesham bed" stopped finding
 * anything when the only live sheesham bed was archived on 29 Nov; "diwan" has a synonym, but no
 * daybed is on sale yet.
 */
const ZERO_RESULT_SEARCHES: readonly (readonly [query: string, monthly: number, lastSeen: When])[] =
  [
    ['sheesham bed', 64, [0, 1, 5]],
    ['bean bag', 34, [0, 1, 40]],
    ['recliner', 29, [0, 3, 5]],
    ['diwan', 23, [0, 2, 20]],
    ['mandir', 22, [0, 18, 20]],
    ['sofa cum bed', 19, [1, 2, 0]],
    ['jhula', 17, [0, 5, 50]],
    ['office chair', 15, [0, 6, 30]],
    ['pooja unit', 14, [2, 3, 15]],
    ['bunk bed', 12, [3, 1, 0]],
    ['dressing table', 11, [1, 6, 10]],
    ['palang', 9, [4, 2, 30]],
    ['dewan', 8, [1, 22, 0]],
    ['kids bed', 8, [2, 4, 0]],
    ['chesterfield sofa', 7, [3, 3, 0]],
    ['charpai', 6, [9, 0, 0]],
    ['shoe rack', 6, [6, 2, 0]],
    ['massage chair', 5, [12, 4, 0]],
    ['takht', 4, [16, 1, 0]],
    ['rocking chair', 3, [21, 3, 0]],
  ];

interface TopSearch {
  query: string;
  monthly: number;
  avgResults: number;
  clickThroughBp: number;
}

/** One day of storefront searches: weekends, Diwali (8 Nov) and the winter sale (from 1 Dec). */
function searchDay(daysAgo: number) {
  const date = ago(daysAgo).slice(0, 10);
  const weekday = (((1 - daysAgo) % 7) + 7) % 7; // NOW is a Monday; 0 is Sunday
  const weekend = weekday === 0 || weekday === 6 ? 64 : 0;
  const diwali = Math.round(230 * Math.exp(-((daysAgo - 29) ** 2) / 60));
  const winterSale = daysAgo <= 6 ? 42 : 0;
  const full =
    116 +
    Math.round(Math.max(0, 96 - daysAgo) * 0.9) +
    weekend +
    diwali +
    winterSale +
    (hashOf(`searches ${date}`) % 41);
  const searches = daysAgo === 0 ? Math.round(full * 0.42) : full; // today, until 10:30
  return {
    date,
    searches,
    zeroResults: Math.round((searches * (48 + (hashOf(`zero ${date}`) % 31))) / 1000),
    clicks: Math.round((searches * (338 + (hashOf(`clicks ${date}`) % 64))) / 1000),
  };
}

const EMPTY_ANALYTICS: SearchAnalyticsDto = {
  topQueries: [],
  zeroResultQueries: [],
  totals: { searches: 0, clicks: 0, zeroResults: 0, clickThroughBp: 0 },
  trend: [],
};

/** `GET /admin/search/analytics?days&limit`, oldest day first in the trend. */
function searchAnalytics(world: World, days: number, limit: number): SearchAnalyticsDto {
  const trend = Array.from({ length: days }, (_, index) => searchDay(days - 1 - index));
  const month = Array.from({ length: 30 }, (_, index) => searchDay(index));
  const searches = trend.reduce((sum, day) => sum + day.searches, 0);
  const clicks = trend.reduce((sum, day) => sum + day.clicks, 0);
  const scale = searches / month.reduce((sum, day) => sum + day.searches, 0);
  return {
    topQueries: world.topSearches
      .map(({ query, monthly, avgResults, clickThroughBp }) => ({
        query,
        count: Math.max(1, Math.round(monthly * scale)),
        avgResults,
        clickThroughBp,
      }))
      .sort((a, b) => b.count - a.count)
      .slice(0, limit),
    zeroResultQueries: ZERO_RESULT_SEARCHES.filter(
      ([, , lastSeen]) => minutesBefore(lastSeen) < days * 1440,
    )
      .map(([query, monthly, lastSeen]) => ({
        query,
        count: Math.max(1, Math.round(monthly * scale)),
        lastSeenAt: at(lastSeen),
      }))
      .sort((a, b) => b.count - a.count)
      .slice(0, limit),
    totals: {
      searches,
      clicks,
      zeroResults: trend.reduce((sum, day) => sum + day.zeroResults, 0),
      clickThroughBp: searches > 0 ? Math.round((clicks * 10_000) / searches) : 0,
    },
    trend: trend.map(({ date, searches: count, zeroResults }) => ({
      date,
      searches: count,
      zeroResults,
    })),
  };
}

/** Synonym sets: term, what it also finds, both ways, active, note, last changed. */
const SYNONYM_SETS: readonly (readonly [
  term: string,
  synonyms: readonly string[],
  isTwoWay: boolean,
  isActive: boolean,
  note: string | null,
  updated: When,
])[] = [
  [
    'almirah',
    ['wardrobe', 'cupboard'],
    true,
    true,
    'Most customers in the north say almirah.',
    [61, 2, 0],
  ],
  [
    'diwan',
    ['daybed', 'divan'],
    true,
    true,
    'The Saanjh daybed range arrives in January; until then this finds nothing.',
    [9, 23, 20],
  ],
  ['jhoola', ['swing', 'swing chair'], true, true, null, [61, 1, 50]],
  [
    'sheesham',
    ['indian rosewood', 'shisham'],
    true,
    true,
    'Sheesham is Indian rosewood (Dalbergia sissoo).',
    [61, 1, 40],
  ],
  ['couch', ['sofa'], false, true, null, [60, 1, 0]],
  ['settee', ['sofa', 'loveseat'], false, true, null, [60, 0, 55]],
  ['center table', ['coffee table'], true, true, null, [44, 2, 0]],
  [
    'centre table',
    ['coffee table'],
    true,
    true,
    'British spelling, as on our price tags.',
    [44, 1, 58],
  ],
  ['tv cabinet', ['tv unit', 'entertainment unit'], true, true, null, [44, 1, 30]],
  ['study table', ['study desk', 'writing desk'], true, true, null, [30, 2, 0]],
  ['chest of drawers', ['dresser', 'drawer chest'], true, true, null, [30, 1, 40]],
  ['bookcase', ['bookshelf', 'book rack'], true, true, null, [30, 1, 20]],
  ['sofa set', ['3 seater sofa', 'sectional sofa'], false, true, null, [27, 1, 0]],
  ['teak', ['sagwan'], true, true, 'Sagwan is the Hindi name for teak.', [27, 0, 30]],
  ['mango wood', ['aam wood'], true, true, null, [27, 0, 10]],
  ['side table', ['bedside table', 'end table', 'nightstand'], true, true, null, [22, 1, 0]],
  ['king bed', ['king size bed'], true, true, null, [22, 0, 40]],
  ['queen bed', ['queen size bed', 'double bed'], false, true, null, [22, 0, 35]],
  ['dining set', ['dining table', 'six seater dining'], false, true, null, [18, 2, 0]],
  ['armchair', ['accent chair', 'lounge chair'], true, true, null, [18, 1, 30]],
  ['l shape sofa', ['sectional sofa', 'corner sofa'], true, true, null, [12, 2, 0]],
  ['cot', ['bed'], false, true, null, [12, 1, 45]],
  [
    'crockery unit',
    ['bar cabinet', 'sideboard'],
    true,
    true,
    'Bar cabinets are inactive until the new range arrives.',
    [7, 0, 35],
  ],
  [
    'mandir',
    ['pooja unit', 'puja unit', 'temple'],
    true,
    false,
    'Off until the pooja unit range launches in January.',
    [4, 23, 10],
  ],
  [
    'recliner',
    ['lounge chair'],
    false,
    false,
    'Off: customers expect motorised recliners, which we do not make.',
    [4, 22, 55],
  ],
  ['walnut finish', ['dark finish', 'espresso'], false, false, null, [3, 22, 0]],
  ['bed side table', ['bedside table'], false, true, 'A common misspelling.', [0, 23, 40]],
];

/** What each kind of search entry counts in this world (a rebuild writes this many). */
export const SEARCH_COUNTS: Readonly<Record<SearchEntityType, number>> = {
  PRODUCT: PRODUCTS.length,
  CATEGORY: CATEGORIES.length,
  COLLECTION: 9,
  BRAND: BRANDS.length,
  PAGE: 12,
  HELP_ARTICLE: 18,
};

/**
 * G3 (c8ce192): a rebuild's result counts its entries, with the same counts per type
 * (`entities`); a full rebuild's are counted under the products.
 */
function reindexResult(
  entityType: string | null,
  counts: {
    total: number;
    processed: number;
    written: number;
    deleted: number;
    failed: number;
    errors: string[];
  },
) {
  const { errors, ...each } = counts;
  return { ...each, errors, entities: { [entityType ?? 'PRODUCT']: each } };
}

/**
 * Rebuilds of the search index, newest first (one of each status). As the API counts them
 * (G3, c8ce192): `total` and `processed` count the search entries of every type it covers.
 */
function searchJobs(): SearchIndexJobDto[] {
  const job = (
    id: string,
    status: SearchIndexJobStatus,
    entityType: SearchEntityType | null,
    isFull: boolean,
    counts: { total: number; processed: number; failed?: number; written?: number },
    started: When | null,
    minutes: number | null,
    errors: string[] = [],
    queued: When | null = started,
  ): SearchIndexJobDto => ({
    id,
    status,
    entityType,
    isFull,
    total: counts.total,
    processed: counts.processed,
    failed: counts.failed ?? 0,
    startedAt: started ? at(started) : null,
    finishedAt: started && minutes !== null ? after(started, minutes) : null,
    errors,
    // A-132: the job form's fields, the same job as GET /admin/jobs/{id} (backend toJobDto).
    kind: 'search.reindex',
    queuedAt: queued ? at(queued) : at([0, 0, 0]),
    progress:
      status === 'PENDING' || counts.total === 0
        ? null
        : { processed: counts.processed, total: counts.total },
    result:
      status === 'COMPLETED' || status === 'FAILED'
        ? reindexResult(entityType, {
            total: counts.total,
            processed: counts.processed,
            written: counts.written ?? counts.processed - (counts.failed ?? 0),
            deleted: 0,
            failed: counts.failed ?? 0,
            errors,
          })
        : null,
    error:
      status === 'FAILED'
        ? {
            code: 'REINDEX_INCOMPLETE',
            message: `${counts.failed ?? 0} of ${counts.total} products could not be indexed; the result names them.`,
          }
        : null,
  });
  const everything = Object.values(SEARCH_COUNTS).reduce((sum, count) => sum + count, 0);
  return [
    job(
      'sij_8q2k6m',
      'PENDING',
      'COLLECTION',
      false,
      { total: 0, processed: 0 },
      null,
      null,
      [],
      [0, 0, 1],
    ),
    job(
      'sij_8q2k5d',
      'RUNNING',
      'PRODUCT',
      false,
      { total: PRODUCTS.length, processed: 41 },
      [0, 0, 3],
      null,
    ),
    job(
      'sij_7j7r2c',
      'COMPLETED',
      null,
      true,
      { total: everything, processed: everything, written: everything },
      [2, 20, 12],
      4,
    ),
    job(
      'sij_6g1p9x',
      'FAILED',
      'PRODUCT',
      true,
      { total: PRODUCTS.length, processed: 23, failed: PRODUCTS.length - 23 },
      [5, 21, 40],
      2,
      [
        'Lost the connection to the database after 23 of 64 products (ETIMEDOUT)',
        'The rebuild stopped; the other products keep their previous search entries',
      ],
    ),
    job(
      'sij_5d4t7w',
      'COMPLETED',
      'BRAND',
      false,
      { total: SEARCH_COUNTS.BRAND, processed: SEARCH_COUNTS.BRAND },
      [8, 23, 5],
      1,
    ),
    job(
      'sij_4b8n3m',
      'COMPLETED',
      'PAGE',
      false,
      { total: SEARCH_COUNTS.PAGE, processed: SEARCH_COUNTS.PAGE },
      [12, 23, 20],
      1,
    ),
    job(
      'sij_3q2v5a',
      'COMPLETED',
      'CATEGORY',
      false,
      // Nothing had changed since the categories were last indexed: no entry rewritten.
      { total: SEARCH_COUNTS.CATEGORY, processed: SEARCH_COUNTS.CATEGORY, written: 0 },
      [19, 23, 0],
      1,
    ),
    job(
      'sij_2h9z1b',
      'COMPLETED',
      'HELP_ARTICLE',
      false,
      { total: SEARCH_COUNTS.HELP_ARTICLE, processed: SEARCH_COUNTS.HELP_ARTICLE },
      [25, 22, 0],
      1,
    ),
  ];
}

/* -------------------------------------------------------------------- world */

interface World {
  roles: RoleDto[];
  users: AdminUserDto[];
  sessions: SessionDto[];
  audit: AuditLogDto[];
  folders: MediaFolderDto[];
  media: MediaDetailDto[];
  synonyms: SynonymRow[];
  jobs: SearchIndexJobDto[];
  topSearches: TopSearch[];
}

function createWorld(): World {
  const roles = seedRoles();
  const users = STAFF.map((seed) => staffUser(seed, roles));
  const folders = mediaFolders();
  const synonyms: SynonymRow[] = SYNONYM_SETS.map(
    ([term, words, isTwoWay, isActive, note, updated]) => ({
      term,
      synonyms: [...words],
      isTwoWay,
      isActive,
      note,
      updatedAt: at(updated),
    }),
  );
  return {
    roles,
    users,
    sessions: adminSessions(),
    audit: auditTrail(users),
    folders,
    media: [...shootAssets(), ...libraryAssets()].map((spec) => buildAsset(spec, folders)),
    synonyms,
    jobs: searchJobs(),
    topSearches: TOP_SEARCHES.map(([query, monthly, clickThroughBp]) => {
      // An average over the month: what the search finds now, give or take catalog changes.
      const found = findProducts(query, synonyms).products.length;
      const avgResults =
        query === 'sheesham bed'
          ? 0.7
          : Math.max(0, Math.round((found + ((hashOf(query) % 9) - 4) / 10) * 10) / 10);
      return { query, monthly, avgResults, clickThroughBp };
    }),
  };
}

const USER_SORTS: Readonly<Record<string, (user: AdminUserDto) => SortValue>> = {
  name: (user) => user.name,
  email: (user) => user.email,
  status: (user) => user.status,
  lastLoginAt: (user) => user.lastLoginAt,
  createdAt: (user) => user.createdAt,
};

const AUDIT_SORTS: Readonly<Record<string, (row: AuditLogDto) => SortValue>> = {
  createdAt: (row) => row.createdAt,
  action: (row) => row.action,
  severity: (row) => row.severity,
  entity: (row) => row.entity,
};

/** The fixture world for the users, roles, audit, media, search, maintenance and auth (sessions) modules. */
export function registerSystem(api: FakeApi): {
  rebuilds: SearchIndexJobDto[];
  searchCounts: Readonly<Record<SearchEntityType, number>>;
} {
  const world = createWorld();

  /* /account */
  api.serve(endpoints.auth.sessions, (call) => {
    const includeExpired = isTrue(call.url.searchParams.get('includeExpired'));
    const now = ago(0);
    return all(
      world.sessions.filter((session) => includeExpired || session.expiresAt > now),
      call,
    );
  });

  /* /system/users */
  api.serve(endpoints.users.list, (call) =>
    paginate(
      sorted(world.users, call.url, USER_SORTS, { sort: 'createdAt', order: 'desc' }),
      call,
      {
        search: (user) => [user.name, user.email],
        filters: {
          search: (user, value) => mentions([user.name, user.email], value),
          status: (user, value) => user.status === value,
        },
      },
    ),
  );

  /* /system/roles, and the users screen's role picker and permissions tab */
  // Each role with the number of admins holding it, as the API counts them (U6).
  const counted = (role: RoleDto): RoleDto => ({
    ...role,
    adminCount: world.users.filter((user) => user.roles.some((held) => held.id === role.id)).length,
  });
  api.serve(endpoints.roles.list, (call) =>
    all(
      world.roles.map((role) => counted(withoutGrants(role))),
      call,
    ),
  );
  api.serve(endpoints.roles.get, ({ params }) => {
    const role = world.roles.find((candidate) => candidate.id === params.id);
    return role ? { data: counted(role) } : notFound('Role');
  });
  api.serve(endpoints.roles.permissions, ({ variant }) => ({
    data: variant === 'empty' ? {} : permissionRegistry(),
  }));

  /* /system/audit-log, the dashboard's recent activity and every History tab */
  api.serve(endpoints.audit.list, (call) =>
    paginate(
      sorted(world.audit, call.url, AUDIT_SORTS, { sort: 'createdAt', order: 'desc' }),
      call,
      {
        filters: AUDIT_FILTERS,
      },
    ),
  );

  /* /media, and every image field */
  api.serve(endpoints.media.list, (call) => listMedia(world, call));
  api.serve(endpoints.media.config, () => ({ data: MEDIA_CONFIG }));
  api.serve(endpoints.media.get, ({ params }) => {
    const asset = world.media.find((candidate) => candidate.id === params.id);
    return asset ? { data: asset } : notFound('Media');
  });
  api.serve(endpoints.media.folders, (call) => all(folderTree(world), call));

  /* /system/status: the storage check (on demand) */
  api.serve(endpoints.maintenance.storageReport, () => ({ data: storageReport(world) }));

  /* /search/insights, /search/synonyms, /search/index and the product editor's search entry */
  api.serve(endpoints.search.analytics, (call) => {
    const days = clamp(Number(call.url.searchParams.get('days')) || 30, 1, 365);
    const limit = clamp(Number(call.url.searchParams.get('limit')) || 20, 1, 100);
    return {
      data: call.variant === 'empty' ? EMPTY_ANALYTICS : searchAnalytics(world, days, limit),
    };
  });
  api.serve(endpoints.search.synonyms, (call) =>
    paginate(
      sorted(
        world.synonyms,
        call.url,
        { term: (row) => row.term, updatedAt: (row) => row.updatedAt },
        { sort: 'term', order: 'asc' },
      ),
      call,
      { search: (row) => [row.term, ...row.synonyms] },
    ),
  );
  api.serve(endpoints.search.jobs, (call) => all(world.jobs, call));
  api.serve(endpoints.search.job, ({ params }) => {
    const job = world.jobs.find((candidate) => candidate.id === params.id);
    return job ? { data: job } : notFound('Search index job');
  });
  api.serve(endpoints.search.productDocument, ({ params }) => {
    const product = productById(params.id);
    if (!product) return notFound('Product');
    // Only live products are searchable; this morning's price change is not indexed yet.
    const view: SearchDocumentView =
      product.stage <= 2
        ? {
            stored: searchDocument(
              product,
              product.id === 'prd_7' ? product.pricePaise + PRICE_CUT : product.pricePaise,
            ),
            rebuilt: searchDocument(product, product.pricePaise),
          }
        : { stored: null, rebuilt: null };
    return { data: view };
  });
  api.serve(endpoints.search.storefrontSearch, (call) => storefrontSearch(world, call));
  // A-020 (77be6e0): an admin's sign-in blocks. No admin of this world is cooling down.
  api.serve(endpoints.users.signInThrottles, (call) =>
    world.users.some((u) => u.id === call.params.id)
      ? paginate([], call, { defaultLimit: 25 })
      : notFound('Admin user'),
  );
  api.serve(endpoints.users.clearSignInThrottles, (call) => {
    if (call.account.roleCode !== 'SUPER_ADMIN') {
      return {
        status: 403,
        error: { code: 'FORBIDDEN', message: 'Only a super admin can do this' },
      };
    }
    return world.users.some((u) => u.id === call.params.id)
      ? { data: { cleared: 0 } }
      : notFound('Admin user');
  });
  return { rebuilds: world.jobs, searchCounts: SEARCH_COUNTS };
}
