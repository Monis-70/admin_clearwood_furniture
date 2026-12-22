import {
  isAttributeDataType,
  isAttributeInput,
  isDeleteStrategy,
  type CategoryKind,
  type DeleteStrategy,
  type ImageFormat,
  type ImportEntity,
  type ImportStatus,
  type InventoryReason,
  type MediaRole,
  type MediaSource,
  type MediaStatus,
  type ProductRelationType,
  type ProductType,
  type PublicationState,
  type RenditionLabel,
  type StockStatus,
  type Visibility,
} from '../../src/contracts/shared/enums';
import {
  collectionCreateSchema,
  collectionProductsSchema,
  collectionRulesSchema,
  collectionUpdateSchema,
  productAttributeValuesSchema,
  productCategoriesSchema,
  productCreateSchema,
  productPublishSchema,
  productUpdateSchema,
  reorderSchema,
  variantCreateSchema,
  variantUpdateSchema,
  type CollectionRules,
} from '../../src/contracts/shared/schemas/catalogAdmin';
import {
  productMediaAttachSchema,
  productMediaReorderSchema,
  productMediaUpdateSchema,
} from '../../src/contracts/shared/schemas/media';
import type { ResolvedCategoryAttributeDto } from '../../src/contracts/shared/types/catalog';
import type {
  AdminCatalogSettingsDto,
  AdminCategoryDto,
  AdminCategoryProductDto,
  AdminCollectionProductDto,
  AdminProductDetailDto,
  AdminProductSummaryDto,
  AdminVariantDto,
  CategoryDeleteImpactDto,
  CompletenessFactorDto,
  ImportJobDto,
  ImportRowErrorDto,
  InventoryLedgerEntryDto,
  InventorySnapshotDto,
  LowStockItemDto,
  ProductRelationDto,
  PublishBlockerDto,
  SlugRedirectDto,
} from '../../src/contracts/shared/types/catalogAdmin';
import type {
  GalleryItemDto,
  MediaAssetDto,
  MediaUploadResultDto,
  MediaVariantDto,
  ProductGalleryDto,
  ProductMediaItemDto,
} from '../../src/contracts/shared/types/media';
import type { ResolveResultDto } from '../../src/contracts/shared/types/storefront';
import type { CollectionDetail, RulePreview } from '../../src/features/catalog/collections/api';
import type {
  AttributeGroupRow,
  AttributeRow,
  BrandRow,
} from '../../src/features/catalog/taxonomy/api';
import { endpoints } from '../../src/lib/api/endpoints';
import type { FakeApi, FakeReply, ServeCall } from '../fake-api';

import {
  ago,
  ahead,
  all,
  mediaUrl,
  narrow,
  notFound,
  paginate,
  pick,
  recorded,
  rupees,
} from './kit';
import { priceAdjustmentIdsFor } from './pricing';
import {
  ADMINS,
  BRANDS,
  CATEGORIES,
  PRODUCTS,
  type CategoryRef,
  type ProductRef,
} from './reference';

/**
 * The fixture world for the catalog, products, variants, inventory, categories, attributes,
 * brands, collections and importExport registry modules, plus the product media reads of the
 * `media` module (a product's gallery is product data). Built fresh for every test.
 *
 * Ids other worlds can rely on: products, categories and brands are reference.ts's. A product's
 * default variant is `var_<n>` for `prd_<n>`, its other variants `var_<n>_<k>`. Media ids are the
 * media library's (system world): product photos `med_p<n>_<view>`, category, collection, brand
 * and swatch art by the library's own ids. Products point at the tax classes `tax_gst18` and
 * `tax_gst12`, which the pricing world serves. Collections col_1 to col_4 are the ones the content
 * world links to (Living room, Winter sale, New arrivals, Diwali deals 2026).
 *
 * Detail screens: `prd_1` is the rich product (live, five variants, nine images, specifications,
 * SEO, relations, old addresses) and `prd_34` the sparse one (a draft without images, variants or
 * specifications); `col_1` is the rich manual collection (eight members) and `col_7` a rule-based
 * collection that nothing matches.
 *
 * Writes: the two workflows are served with the backend's validation and refusals (shared Zod
 * schemas → 422 VALIDATION_ERROR; a stale `version` → 409 STALE_RESOURCE), and every change lands
 * in the world, so later reads show it. A product goes from "New product" to published (create,
 * PATCH, categories, specifications, variants, upload + gallery, publish/unpublish, the gate
 * recomputed from its real state); a manual collection is created and curated (PUT products,
 * reorder). New ids: products `prd_65`…, their variants `var_<n>`, `var_<n>_2`…, uploads
 * `med_up_1`…, gallery items `pm_<n>_101`…, collections `col_30`….
 */

/* ------------------------------------------------------------------- helpers */

type SortValue = string | number;
type Rule = CollectionRules['groups'][number]['rules'][number];
type Spec = readonly [key: string, value: string | readonly string[] | number | boolean];
type AttributeEntry = AdminProductDetailDto['attributeValues'][number];

const TAX_GST18 = 'tax_gst18';
const TAX_GST12 = 'tax_gst12';
const RICH_PRODUCT = 'prd_1';
const SPARSE_PRODUCT = 'prd_34';
const CATALOG_MANAGER =
  ADMINS.find((admin) => admin.roleCode === 'CATALOG_MANAGER' && admin.status === 'ACTIVE')?.id ??
  'adm_1';

const attributeIdOf = (key: string) => `att_${key}`;
const valueIdOf = (key: string, code: string) => `atv_${key}_${code.toLowerCase()}`;
const flag = (value: string) => value === 'true';
const findById = <T extends { id: string }>(rows: readonly T[], id: string): T | undefined =>
  rows.find((row) => row.id === id);
const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0);

function compareValues(a: SortValue, b: SortValue): number {
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return String(a).localeCompare(String(b), 'en-IN');
}

/** Rows in the order a request asks for: `sort` among `keys` (else `fallback`), then `order`. */
function inOrder<T>(
  rows: readonly T[],
  call: ServeCall,
  keys: Record<string, (row: T) => SortValue>,
  fallback: string,
  tie: (row: T) => SortValue,
): T[] {
  const params = call.url.searchParams;
  const key = keys[params.get('sort') ?? ''] ?? keys[fallback];
  const direction = params.get('order') === 'desc' ? -1 : 1;
  return [...rows].sort(
    (a, b) =>
      (key ? direction * compareValues(key(a), key(b)) : 0) || compareValues(tie(a), tie(b)),
  );
}

const rule = (field: Rule['field'], operator: Rule['operator'], value: Rule['value']): Rule => ({
  field,
  operator,
  value,
});
const every = (...rules: Rule[]): CollectionRules => ({
  match: 'ALL',
  groups: [{ match: 'ALL', rules }],
});

/* --------------------------------------------------------------- attributes */

const GROUPS: readonly AttributeGroupRow[] = [
  {
    id: 'atg_materials',
    name: 'Materials and finish',
    code: 'MATERIALS',
    position: 0,
    isActive: true,
  },
  { id: 'atg_dimensions', name: 'Dimensions', code: 'DIMENSIONS', position: 1, isActive: true },
  { id: 'atg_comfort', name: 'Comfort and seating', code: 'COMFORT', position: 2, isActive: true },
  { id: 'atg_storage', name: 'Storage', code: 'STORAGE', position: 3, isActive: true },
  { id: 'atg_style', name: 'Style and room', code: 'STYLE', position: 4, isActive: true },
  {
    id: 'atg_construction',
    name: 'Construction',
    code: 'CONSTRUCTION',
    position: 5,
    isActive: true,
  },
  { id: 'atg_care', name: 'Care', code: 'CARE', position: 6, isActive: true },
  {
    id: 'atg_legacy',
    name: 'Legacy import (2024)',
    code: 'LEGACY_2024',
    position: 7,
    isActive: false,
  },
];

/** `[code, label, colour hex | swatch seed | number, description]` */
type ValueSpec = readonly [
  code: string,
  label: string,
  extra?: string | number,
  about?: string,
  swatch?: string,
];

interface AttributeSpec {
  key: string;
  code: string;
  name: string;
  group: string;
  input: AttributeRow['inputType'];
  data: AttributeRow['dataType'];
  unit?: string;
  help?: string;
  variant?: boolean;
  filter?: boolean;
  search?: boolean;
  required?: boolean;
  compare?: boolean;
  swatch?: boolean;
  active?: boolean;
  values?: readonly ValueSpec[];
}

const INACTIVE_VALUES = new Set(['atv_polish_lacquer', 'atv_material_cane']);

const ATTRIBUTE_SPECS: readonly AttributeSpec[] = [
  {
    key: 'material',
    code: 'PRIMARY_MATERIAL',
    name: 'Primary material',
    group: 'atg_materials',
    input: 'SELECT',
    data: 'STRING',
    required: true,
    filter: true,
    search: true,
    compare: true,
    help: 'The wood or material customers see and touch most.',
    values: [
      [
        'SHEESHAM',
        'Solid sheesham',
        undefined,
        'North Indian rosewood, kiln-dried to 10–12% moisture.',
      ],
      ['TEAK', 'Solid teak', undefined, 'Plantation teak from Nilambur, oiled before finishing.'],
      ['MANGO', 'Mango wood'],
      ['ACACIA', 'Acacia'],
      ['ROSEWOOD', 'Rosewood', undefined, 'Dalbergia latifolia from certified Kerala estates.'],
      ['ENGINEERED', 'Engineered wood (BWP plywood)'],
      ['STEEL', 'Powder-coated steel'],
      ['CANE', 'Natural cane'],
    ],
  },
  {
    key: 'finish',
    code: 'WOOD_FINISH',
    name: 'Wood finish',
    group: 'atg_materials',
    input: 'SWATCH_COLOR',
    data: 'STRING',
    variant: true,
    filter: true,
    swatch: true,
    values: [
      ['HONEY_OAK', 'Honey oak', '#C68E3F', undefined, 'med_sw_honey_oak'],
      ['WALNUT_MATTE', 'Walnut matte', '#5C4033', undefined, 'med_sw_walnut'],
      ['NATURAL_TEAK', 'Natural teak', '#B5835A', undefined, 'med_sw_teak'],
      ['ESPRESSO', 'Espresso', '#3B2A20'],
      ['PROVINCIAL', 'Provincial teak', '#8B5A2B'],
      ['WHITEWASH', 'Whitewash', '#EDE6DA'],
    ],
  },
  {
    key: 'fabric',
    code: 'UPHOLSTERY_FABRIC',
    name: 'Upholstery fabric',
    group: 'atg_materials',
    input: 'SELECT',
    data: 'STRING',
    filter: true,
    values: [
      ['LINEN', 'Linen blend'],
      ['VELVET', 'Velvet'],
      ['CANVAS', 'Cotton canvas'],
      ['LEATHERETTE', 'Leatherette'],
      ['LEATHER', 'Top-grain leather'],
      ['CHENILLE', 'Chenille'],
    ],
  },
  {
    key: 'colour',
    code: 'UPHOLSTERY_COLOUR',
    name: 'Upholstery colour',
    group: 'atg_materials',
    input: 'SWATCH_COLOR',
    data: 'STRING',
    variant: true,
    filter: true,
    swatch: true,
    values: [
      ['IVORY', 'Ivory', '#EFE8DA'],
      ['TEAL', 'Peacock teal', '#1F6F78'],
      ['MUSTARD', 'Mustard', '#D4A017'],
      ['CHARCOAL', 'Charcoal', '#36454F'],
      ['TERRACOTTA', 'Terracotta', '#C0603E'],
      ['SAGE', 'Sage', '#9CAF88'],
      ['INDIGO', 'Indigo', '#3F4A8A', undefined, 'med_sw_indigo'],
    ],
  },
  {
    key: 'seats',
    code: 'SEATING_CAPACITY',
    name: 'Seating capacity',
    group: 'atg_comfort',
    input: 'NUMBER',
    data: 'NUMBER',
    unit: 'seats',
    filter: true,
    compare: true,
  },
  {
    key: 'seat_depth',
    code: 'SEAT_DEPTH',
    name: 'Seat depth',
    group: 'atg_dimensions',
    input: 'NUMBER',
    data: 'NUMBER',
    unit: 'mm',
    compare: true,
    help: 'From the front edge of the seat to the backrest cushion.',
  },
  {
    key: 'seat_height',
    code: 'SEAT_HEIGHT',
    name: 'Seat height',
    group: 'atg_dimensions',
    input: 'NUMBER',
    data: 'NUMBER',
    unit: 'mm',
    compare: true,
  },
  {
    key: 'cushion',
    code: 'CUSHION_FILLING',
    name: 'Cushion filling',
    group: 'atg_comfort',
    input: 'SELECT',
    data: 'STRING',
    filter: true,
    values: [
      [
        'HR_FOAM',
        'High-resilience foam (40 density)',
        undefined,
        'Keeps its shape for 8+ years of daily use.',
      ],
      ['POCKET', 'Pocket springs'],
      ['FIBRE', 'Fibre fill'],
      ['FEATHER', 'Feather and foam blend'],
    ],
  },
  {
    key: 'config',
    code: 'SOFA_CONFIGURATION',
    name: 'Sofa configuration',
    group: 'atg_comfort',
    input: 'SELECT',
    data: 'STRING',
    variant: true,
    values: [
      ['THREE', '3-seater'],
      ['THREE_ONE_ONE', '3 + 1 + 1 set'],
      ['L_LEFT', 'L-shape, lounger on the left'],
      ['L_RIGHT', 'L-shape, lounger on the right'],
    ],
  },
  {
    key: 'bed_size',
    code: 'BED_SIZE',
    name: 'Bed size',
    group: 'atg_dimensions',
    input: 'SELECT',
    data: 'STRING',
    variant: true,
    filter: true,
    required: true,
    values: [
      ['SINGLE', 'Single (36 × 75 in)', 36],
      ['DOUBLE', 'Double (48 × 75 in)', 48],
      ['QUEEN', 'Queen (60 × 78 in)', 60],
      ['KING', 'King (72 × 78 in)', 72],
    ],
  },
  {
    key: 'storage',
    code: 'STORAGE_TYPE',
    name: 'Storage type',
    group: 'atg_storage',
    input: 'SELECT',
    data: 'STRING',
    filter: true,
    values: [
      ['HYDRAULIC', 'Hydraulic lift-up'],
      ['BOX', 'Box storage'],
      ['DRAWERS', 'Side drawers'],
      ['NONE', 'No storage'],
    ],
  },
  {
    key: 'drawers',
    code: 'DRAWER_COUNT',
    name: 'Number of drawers',
    group: 'atg_storage',
    input: 'NUMBER',
    data: 'NUMBER',
  },
  {
    key: 'shelves',
    code: 'SHELF_COUNT',
    name: 'Number of shelves',
    group: 'atg_storage',
    input: 'NUMBER',
    data: 'NUMBER',
  },
  {
    key: 'doors',
    code: 'DOOR_COUNT',
    name: 'Number of doors',
    group: 'atg_storage',
    input: 'NUMBER',
    data: 'NUMBER',
    filter: true,
  },
  {
    key: 'top',
    code: 'TABLE_TOP',
    name: 'Table top',
    group: 'atg_materials',
    input: 'SELECT',
    data: 'STRING',
    variant: true,
    filter: true,
    values: [
      ['WOOD', 'Solid wood'],
      ['GLASS', 'Tempered glass (8 mm)'],
      ['MARBLE', 'Makrana marble'],
      ['GRANITE', 'Black granite'],
    ],
  },
  {
    key: 'shape',
    code: 'TABLE_SHAPE',
    name: 'Table shape',
    group: 'atg_style',
    input: 'SELECT',
    data: 'STRING',
    filter: true,
    values: [
      ['RECT', 'Rectangular'],
      ['ROUND', 'Round'],
      ['OVAL', 'Oval'],
      ['SQUARE', 'Square'],
    ],
  },
  {
    key: 'style',
    code: 'STYLE',
    name: 'Style',
    group: 'atg_style',
    input: 'MULTISELECT',
    data: 'STRING',
    filter: true,
    search: true,
    values: [
      ['CONTEMPORARY', 'Contemporary'],
      ['MID_CENTURY', 'Mid-century modern'],
      ['TRADITIONAL', 'Traditional Indian'],
      ['RUSTIC', 'Rustic'],
      ['COLONIAL', 'Colonial'],
      ['MINIMAL', 'Minimalist'],
    ],
  },
  {
    key: 'room',
    code: 'ROOM',
    name: 'Room',
    group: 'atg_style',
    input: 'MULTISELECT',
    data: 'STRING',
    filter: true,
    values: [
      ['LIVING', 'Living room'],
      ['BEDROOM', 'Bedroom'],
      ['DINING', 'Dining room'],
      ['STUDY', 'Study'],
      ['BALCONY', 'Balcony and garden'],
      ['KIDS', 'Kids room'],
    ],
  },
  {
    key: 'assembly',
    code: 'ASSEMBLY_REQUIRED',
    name: 'Assembly required',
    group: 'atg_construction',
    input: 'BOOLEAN',
    data: 'BOOLEAN',
    help: 'Our team assembles it free of charge in serviceable pincodes.',
  },
  {
    key: 'joinery',
    code: 'JOINERY',
    name: 'Joinery',
    group: 'atg_construction',
    input: 'SELECT',
    data: 'STRING',
    values: [
      ['MORTISE', 'Mortise and tenon'],
      ['DOVETAIL', 'Dovetail'],
      ['DOWEL', 'Dowel and glue'],
      ['KNOCKDOWN', 'Knock-down fittings'],
    ],
  },
  {
    key: 'termite',
    code: 'TERMITE_TREATED',
    name: 'Termite and borer treated',
    group: 'atg_construction',
    input: 'BOOLEAN',
    data: 'BOOLEAN',
  },
  {
    key: 'care',
    code: 'CARE_NOTES',
    name: 'Care notes',
    group: 'atg_care',
    input: 'TEXTAREA',
    data: 'STRING',
  },
  {
    key: 'polish',
    code: 'POLISH',
    name: 'Polish',
    group: 'atg_materials',
    input: 'SELECT',
    data: 'STRING',
    values: [
      ['PU', 'PU matte'],
      ['MELAMINE', 'Melamine'],
      ['WAX', 'Natural wax'],
      ['LACQUER', 'Lacquer gloss'],
    ],
  },
  {
    key: 'capacity',
    code: 'WEIGHT_CAPACITY',
    name: 'Weight capacity',
    group: 'atg_comfort',
    input: 'NUMBER',
    data: 'NUMBER',
    unit: 'kg',
    compare: true,
  },
  {
    key: 'mirror_shape',
    code: 'MIRROR_SHAPE',
    name: 'Mirror shape',
    group: 'atg_style',
    input: 'SELECT',
    data: 'STRING',
    filter: true,
    values: [
      ['ROUND', 'Round'],
      ['ARCH', 'Arch'],
      ['RECT', 'Rectangular'],
      ['SUNBURST', 'Sunburst'],
    ],
  },
  {
    key: 'bulb',
    code: 'BULB_FITTING',
    name: 'Bulb fitting',
    group: 'atg_construction',
    input: 'SELECT',
    data: 'STRING',
    values: [
      ['E27', 'E27 (LED bulb included)'],
      ['E14', 'E14 (bulb not included)'],
      ['INTEGRATED', 'Integrated LED'],
    ],
  },
  {
    key: 'craft',
    code: 'CRAFT_TECHNIQUE',
    name: 'Craft technique',
    group: 'atg_style',
    input: 'SELECT',
    data: 'STRING',
    search: true,
    filter: true,
    values: [
      ['CARVED', 'Hand-carved'],
      ['BRASS', 'Brass inlay'],
      ['BONE', 'Bone inlay'],
      ['CANE', 'Cane weave'],
      ['BLOCK', 'Block-printed upholstery'],
    ],
  },
  {
    key: 'weather',
    code: 'WEATHER_RESISTANT',
    name: 'Weather resistant',
    group: 'atg_construction',
    input: 'BOOLEAN',
    data: 'BOOLEAN',
  },
  {
    key: 'mattress',
    code: 'MATTRESS_INCLUDED',
    name: 'Mattress included',
    group: 'atg_comfort',
    input: 'BOOLEAN',
    data: 'BOOLEAN',
  },
  {
    key: 'headboard',
    code: 'HEADBOARD',
    name: 'Headboard',
    group: 'atg_style',
    input: 'SELECT',
    data: 'STRING',
    filter: true,
    values: [
      ['UPHOLSTERED', 'Upholstered'],
      ['PANEL', 'Wooden panel'],
      ['CANE', 'Cane'],
      ['CARVED', 'Hand-carved'],
    ],
  },
  {
    key: 'origin',
    code: 'MADE_IN',
    name: 'Made in',
    group: 'atg_style',
    input: 'TEXT',
    data: 'STRING',
    search: true,
    help: 'Town and state of the workshop, as printed on the certificate of origin.',
  },
  {
    key: 'legacy_code',
    code: 'LEGACY_COLOUR_CODE',
    name: 'Legacy colour code',
    group: 'atg_legacy',
    input: 'TEXT',
    data: 'STRING',
    active: false,
    help: 'From the 2024 spreadsheet import. Kept for reference; never shown to customers.',
  },
];

function buildAttributes(): AttributeRow[] {
  return ATTRIBUTE_SPECS.map((spec, position) => ({
    id: attributeIdOf(spec.key),
    code: spec.code,
    name: spec.name,
    groupId: spec.group,
    inputType: spec.input,
    dataType: spec.data,
    unit: spec.unit ?? null,
    isVariantDefining: spec.variant ?? false,
    isFilterable: spec.filter ?? false,
    isSearchable: spec.search ?? false,
    isRequired: spec.required ?? false,
    isComparable: spec.compare ?? false,
    showInSwatch: spec.swatch ?? false,
    position,
    helpText: spec.help ?? null,
    isActive: spec.active ?? true,
    version: 1 + (position % 4),
    values: (spec.values ?? []).map(([code, label, extra, about, swatch], index) => {
      const id = valueIdOf(spec.key, code);
      return {
        id,
        attributeId: attributeIdOf(spec.key),
        code,
        label,
        description: about ?? null,
        position: index,
        colorHex: typeof extra === 'string' && extra.startsWith('#') ? extra : null,
        swatchMediaId: swatch ?? null,
        numericValue: typeof extra === 'number' ? extra : null,
        isActive: !INACTIVE_VALUES.has(id),
        version: INACTIVE_VALUES.has(id) ? 2 : 1,
      };
    }),
  }));
}

const labelOf = (attributes: readonly AttributeRow[], key: string, code: string): string =>
  findById(attributes, attributeIdOf(key))?.values.find((value) => value.code === code)?.label ??
  code;

interface Link {
  attributeId: string;
  isRequired: boolean;
  isVariantDefining: boolean;
  isFilterable: boolean;
  position: number;
}

/** `[attribute key, flags]`: R required, V variant option, F storefront filter. */
type LinkSpec = readonly [key: string, flags: string];

const ROOT_LINKS: readonly LinkSpec[] = [
  ['material', 'RF'],
  ['finish', 'VF'],
  ['style', 'F'],
  ['room', 'F'],
  ['craft', 'F'],
  ['assembly', ''],
  ['joinery', ''],
  ['polish', ''],
  ['termite', ''],
  ['origin', ''],
  ['care', ''],
];

const CATEGORY_LINKS: Record<string, readonly LinkSpec[]> = {
  cat_living: ROOT_LINKS,
  cat_bedroom: ROOT_LINKS,
  cat_dining: ROOT_LINKS,
  cat_study: ROOT_LINKS,
  cat_outdoor: ROOT_LINKS,
  cat_decor: ROOT_LINKS,
  cat_care: [['care', '']],
  cat_sofas: [
    ['fabric', 'RF'],
    ['colour', 'VF'],
    ['config', 'V'],
    ['seats', 'RF'],
    ['seat_depth', ''],
    ['seat_height', ''],
    ['cushion', 'F'],
    ['capacity', ''],
  ],
  cat_recliners: [
    ['fabric', 'F'],
    ['seats', 'F'],
  ],
  cat_make_your_own: [
    ['fabric', 'RF'],
    ['colour', 'VF'],
    ['config', 'V'],
  ],
  cat_coffee: [
    ['top', 'F'],
    ['shape', 'F'],
    ['drawers', ''],
  ],
  cat_tv: [
    ['drawers', ''],
    ['shelves', ''],
    ['doors', ''],
  ],
  cat_accent: [
    ['fabric', 'F'],
    ['colour', 'VF'],
    ['seat_height', ''],
    ['cushion', ''],
    ['capacity', ''],
  ],
  cat_beds: [
    ['bed_size', 'RVF'],
    ['storage', 'F'],
    ['headboard', 'F'],
    ['mattress', ''],
    ['capacity', ''],
  ],
  cat_wardrobes: [
    ['doors', 'RF'],
    ['drawers', ''],
    ['shelves', ''],
  ],
  cat_bedside: [['drawers', '']],
  cat_dining_tables: [
    ['seats', 'RF'],
    ['top', 'VF'],
    ['shape', 'F'],
  ],
  cat_dining_chairs: [
    ['fabric', ''],
    ['colour', 'VF'],
    ['seat_height', ''],
    ['capacity', ''],
  ],
  cat_bar: [
    ['shelves', ''],
    ['doors', ''],
  ],
  cat_desks: [
    ['drawers', ''],
    ['shelves', ''],
  ],
  cat_bookshelves: [
    ['shelves', 'RF'],
    ['capacity', ''],
  ],
  cat_swings: [
    ['weather', 'RF'],
    ['capacity', 'R'],
  ],
  cat_mirrors: [['mirror_shape', 'F']],
  cat_lamps: [['bulb', 'R']],
};

function buildLinks(): Map<string, Link[]> {
  return new Map(
    Object.entries(CATEGORY_LINKS).map(([categoryId, specs]) => [
      categoryId,
      specs.map(([key, flags], position) => ({
        attributeId: attributeIdOf(key),
        isRequired: flags.includes('R'),
        isVariantDefining: flags.includes('V'),
        isFilterable: flags.includes('F'),
        position,
      })),
    ]),
  );
}

/* --------------------------------------------------------------- categories */

interface CategorySeed extends CategoryRef {
  kind?: CategoryKind;
  showInMenu?: boolean;
  isFeatured?: boolean;
  leadFormKey?: string;
  deletedAt?: string;
}

/** Categories of this world only: every special kind, a third level and two in the trash. */
const EXTRA_CATEGORIES: readonly CategorySeed[] = [
  {
    id: 'cat_recliners',
    name: 'Recliners',
    slug: 'recliners',
    parentId: 'cat_sofas',
    isActive: true,
  },
  {
    id: 'cat_sofa_cum_beds',
    name: 'Sofa cum beds',
    slug: 'sofa-cum-beds',
    parentId: 'cat_sofas',
    isActive: true,
    showInMenu: false,
  },
  {
    id: 'cat_make_your_own',
    name: 'Make your own sofa',
    slug: 'make-your-own-sofa',
    parentId: 'cat_living',
    isActive: true,
    kind: 'MAKE_YOUR_OWN',
  },
  {
    id: 'cat_bean_bags',
    name: 'Bean bags',
    slug: 'bean-bags',
    parentId: 'cat_living',
    isActive: false,
    deletedAt: ago(12, 5),
  },
  {
    id: 'cat_office_chairs',
    name: 'Office chairs',
    slug: 'office-chairs',
    parentId: 'cat_study',
    isActive: false,
    deletedAt: ago(45, 2),
  },
  {
    id: 'cat_new_arrivals',
    name: 'New arrivals',
    slug: 'new-arrivals',
    parentId: null,
    isActive: true,
    kind: 'NEW_ARRIVALS',
    isFeatured: true,
  },
  {
    id: 'cat_heritage',
    name: 'Heritage collection',
    slug: 'heritage-collection',
    parentId: null,
    isActive: true,
    kind: 'SPECIAL_COLLECTION',
  },
  {
    id: 'cat_interiors',
    name: 'Modular interiors',
    slug: 'modular-interiors',
    parentId: null,
    isActive: true,
    kind: 'INTERIOR_SOLUTION',
    leadFormKey: 'interior-consultation',
  },
  {
    id: 'cat_contract',
    name: 'Contract and hospitality furniture',
    slug: 'contract-and-hospitality-furniture',
    parentId: null,
    isActive: true,
    kind: 'SERVICE',
    leadFormKey: 'contract-work',
  },
  {
    id: 'cat_all',
    name: 'All furniture',
    slug: 'all-furniture',
    parentId: null,
    isActive: true,
    kind: 'ALL',
    showInMenu: false,
  },
];

const CATEGORY_COPY: Record<string, string> = {
  cat_living:
    'Sofas, coffee tables, TV units and accent chairs in solid sheesham, teak and mango wood.',
  cat_sofas: 'Three-seaters, sectionals and sofa sets with solid wood frames and zip-off covers.',
  cat_coffee: 'Coffee and centre tables with drawers, shelves and wooden or glass tops.',
  cat_tv: 'TV units and entertainment stands for screens up to 75 inches.',
  cat_accent: 'Armchairs and lounge chairs for a reading corner or an extra seat.',
  cat_bedroom: 'Beds with storage, wardrobes and bedside tables, made to last decades.',
  cat_beds: 'King and queen beds with hydraulic or box storage and carved headboards.',
  cat_wardrobes: 'Two-, three- and four-door wardrobes with mirrors and locking drawers.',
  cat_bedside: 'Bedside tables and night stands with soft-close drawers.',
  cat_dining: 'Dining tables, chairs and bar cabinets for four to twelve people.',
  cat_dining_tables: 'Four-, six- and twelve-seater dining tables in solid wood, glass and marble.',
  cat_dining_chairs: 'Dining chairs and benches, sold in pairs.',
  cat_bar: 'Bar cabinets and wine racks. Paused while the range is redesigned.',
  cat_study: 'Study desks, bookshelves and storage for a home office.',
  cat_desks: 'Writing and computer desks with drawers and cable trays.',
  cat_bookshelves: 'Open and closed bookshelves, from three to seven shelves.',
  cat_outdoor: 'Swings, loungers and balcony furniture treated for sun and rain.',
  cat_swings: 'Hanging swing chairs on stands, for balconies and gardens.',
  cat_decor: 'Mirrors, lamps and accents in carved wood, brass and cane.',
  cat_mirrors: 'Wall and floor mirrors in hand-carved solid-wood frames.',
  cat_lamps: 'Floor and table lamps with linen and cane shades.',
  cat_care: 'Polishes, waxes and cloths that keep solid wood looking new.',
  cat_recliners: 'Manual and motorised recliners in leatherette and fabric.',
  cat_sofa_cum_beds: 'Sofas that open into a double bed in under a minute.',
  cat_make_your_own: 'Pick the frame, fabric and size; we build it in four weeks.',
  cat_new_arrivals: 'Everything published in the last 30 days, plus pieces flagged as new.',
  cat_heritage: 'Hand-carved and inlaid pieces from Jodhpur, Saharanpur and Channapatna.',
  cat_interiors: 'Modular kitchens, wardrobes and whole-home interiors, designed with you.',
  cat_contract: 'Furniture for hotels, offices and restaurants, built to your drawings.',
  cat_all: 'Every product we sell, in one listing.',
  cat_bean_bags: 'Bean bags and floor cushions.',
  cat_office_chairs: 'Ergonomic office chairs with lumbar support.',
};

/** Categories without an SEO description, so the editor's "No SEO description" shows. */
const CATEGORIES_WITHOUT_SEO = new Set(['cat_tv', 'cat_bedside', 'cat_swings', 'cat_recliners']);

/** Category art, by the media library's ids (system world). */
const CATEGORY_ART: Record<string, { icon?: string; banner?: string; mobile?: string }> = {
  cat_living: { banner: 'med_cat_living_banner', mobile: 'med_cat_living_mobile' },
  cat_bedroom: { banner: 'med_cat_bedroom_banner' },
  cat_dining: { banner: 'med_cat_dining_banner' },
  cat_sofas: { icon: 'med_icon_sofas' },
  cat_beds: { icon: 'med_icon_beds' },
  cat_swings: { icon: 'med_icon_swings' },
};

function buildCategories(): AdminCategoryDto[] {
  const seeds: CategorySeed[] = [...CATEGORIES, ...EXTRA_CATEGORIES];
  const byId = new Map(seeds.map((seed) => [seed.id, seed]));
  const pathOf = (seed: CategorySeed): string[] => {
    const parent = seed.parentId ? byId.get(seed.parentId) : undefined;
    return parent ? [...pathOf(parent), seed.slug] : [seed.slug];
  };
  const taken = new Map<string | null, number>();
  return seeds.map((seed, index) => {
    const position = taken.get(seed.parentId) ?? 0;
    taken.set(seed.parentId, position + 1);
    const path = pathOf(seed);
    const root = path.length === 1;
    const copy = CATEGORY_COPY[seed.id] ?? null;
    const seo = !CATEGORIES_WITHOUT_SEO.has(seed.id);
    const art = CATEGORY_ART[seed.id];
    return {
      id: seed.id,
      name: seed.name,
      slug: seed.slug,
      parentId: seed.parentId,
      path: path.join('/'),
      depth: path.length - 1,
      position,
      kind: seed.kind ?? 'STANDARD',
      isActive: seed.isActive,
      showInMenu: seed.showInMenu ?? seed.id !== 'cat_care',
      menuColumn: root && position < 6 ? position + 1 : null,
      isFeatured: seed.isFeatured ?? (seed.id === 'cat_living' || seed.id === 'cat_bedroom'),
      leadFormKey: seed.leadFormKey ?? null,
      shortDescription: copy,
      description: copy
        ? `${copy} Every piece is delivered and installed free in more than 40 cities, with a warranty of up to five years.`
        : null,
      iconMediaId: art?.icon ?? null,
      bannerMediaId: art?.banner ?? null,
      mobileBannerMediaId: art?.mobile ?? null,
      seoTitle: seo ? `${seed.name} | Solid wood furniture online | ClearWood` : null,
      seoDescription: seo
        ? `Shop ${seed.name.toLowerCase()} at ClearWood: solid wood, free delivery and installation, easy EMI.`
        : null,
      seoKeywords: seo ? `${seed.name.toLowerCase()}, wooden ${seed.name.toLowerCase()}` : null,
      deleteStrategyNote: seed.deletedAt
        ? 'Deleted this category only; its products had been moved to Accent chairs first.'
        : null,
      productCountCache: 0,
      childCount: 0,
      version: 1 + (index % 6),
      createdAt: ago(520 - index * 7, 10),
      updatedAt: seed.deletedAt ?? ago((index * 11) % 90, (index * 5) % 24, (index * 7) % 60),
      deletedAt: seed.deletedAt ?? null,
    };
  });
}

function ancestorsOf(categories: readonly AdminCategoryDto[], id: string): AdminCategoryDto[] {
  const chain: AdminCategoryDto[] = [];
  let current = findById(categories, id);
  while (current && chain.length < 12) {
    chain.unshift(current);
    current = current.parentId ? findById(categories, current.parentId) : undefined;
  }
  return chain;
}

function descendantsOf(categories: readonly AdminCategoryDto[], id: string): Set<string> {
  const out = new Set([id]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const category of categories) {
      if (category.parentId && out.has(category.parentId) && !out.has(category.id)) {
        out.add(category.id);
        grew = true;
      }
    }
  }
  return out;
}

const CATEGORY_REDIRECTS: readonly (readonly [string, string, number, number])[] = [
  ['cat_sofas', 'living-room/sofa-sets', 2_318, 410],
  ['cat_coffee', 'living-room/centre-tables', 644, 260],
  ['cat_beds', 'bedroom/double-beds', 1_902, 380],
];

/* ------------------------------------------------------------------- brands */

const BRAND_COPY: Record<string, string> = {
  brd_clearwood: 'Our own label: designed in Bengaluru, built in our Jodhpur workshop.',
  brd_jodhpur: 'Sheesham and mango wood furniture from third-generation carpenters in Jodhpur.',
  brd_saharanpur: 'Hand-carved woodwork from Saharanpur, known for its jaali and floral relief.',
  brd_kerala: 'Rosewood and teak pieces from Thrissur, finished with natural oils.',
  brd_channapatna: 'Lacquered turned wood and cane from the Channapatna toy-makers.',
  brd_urban: 'Contemporary knock-down furniture designed for apartments.',
};

/** More labels than the reference six, so the brands list pages (25 a page). */
const EXTRA_BRANDS: readonly (readonly [
  slug: string,
  name: string,
  about: string,
  active: boolean,
])[] = [
  [
    'bastar-dhokra-collective',
    'Bastar Dhokra Collective',
    'Lost-wax brass accents from Kondagaon.',
    true,
  ],
  ['moradabad-brassworks', 'Moradabad Brassworks', 'Brass handles, inlays and lamp bases.', true],
  [
    'kutch-mirror-and-lacquer',
    'Kutch Mirror and Lacquer',
    'Lacquered legs and mirror-work panels.',
    true,
  ],
  [
    'shekhawati-haveli-doors',
    'Shekhawati Haveli Doors',
    'Reclaimed haveli doors made into tables.',
    true,
  ],
  ['kashmir-walnut-carvers', 'Kashmir Walnut Carvers', 'Walnut wood carving from Srinagar.', true],
  [
    'coimbatore-cane-and-rattan',
    'Coimbatore Cane and Rattan',
    'Cane weaving for chairs and headboards.',
    true,
  ],
  ['assam-bamboo-studio', 'Assam Bamboo Studio', 'Bamboo and cane furniture from Barpeta.', true],
  ['hoshiarpur-inlay-house', 'Hoshiarpur Inlay House', 'Bone and brass inlay on sheesham.', true],
  ['bidar-bidri-works', 'Bidar Bidri Works', 'Bidri silver inlay on blackened alloy.', false],
  ['kondapalli-woodcraft', 'Kondapalli Woodcraft', 'Light tella poniki wood toys and decor.', true],
  [
    'pondicherry-colonial-furniture',
    'Pondicherry Colonial Furniture',
    'Teak and cane in the French colonial style.',
    true,
  ],
  [
    'goa-portuguese-revival',
    'Goa Portuguese Revival',
    'Carved rosewood in the Indo-Portuguese tradition.',
    true,
  ],
  [
    'malabar-teak-traders',
    'Malabar Teak Traders',
    'Plantation teak, seasoned for two monsoons.',
    true,
  ],
  [
    'sankheda-lacquer-furniture',
    'Sankheda Lacquer Furniture',
    'Hand-painted lacquered teak from Gujarat.',
    true,
  ],
  ['bhadohi-weaves', 'Bhadohi Weaves', 'Hand-knotted rugs and upholstery fabric.', true],
  [
    'pochampally-ikat-upholstery',
    'Pochampally Ikat Upholstery',
    'Ikat cotton for cushions and covers.',
    true,
  ],
  [
    'kolhapur-leather-works',
    'Kolhapur Leather Works',
    'Vegetable-tanned leather for seats and straps.',
    true,
  ],
  ['mysore-rosewood-inlay', 'Mysore Rosewood Inlay', 'Rosewood marquetry from Mysuru.', true],
  ['etikoppaka-lacquerware', 'Etikoppaka Lacquerware', 'Natural-dye lacquer turnery.', false],
  [
    'nirmal-painted-furniture',
    'Nirmal Painted Furniture',
    'Painted panels in the Nirmal style.',
    true,
  ],
  [
    'thanjavur-art-plates',
    'Thanjavur Art Plates',
    'Repousse brass plates for cabinet doors.',
    false,
  ],
  ['khurja-pottery-house', 'Khurja Pottery House', 'Glazed ceramic lamp bases and knobs.', false],
];

/** Brand logos, by the media library's ids (system world). */
const BRAND_LOGOS: Record<string, string> = {
  brd_clearwood: 'med_brand_clearwood',
  brd_jodhpur: 'med_brand_jodhpur',
  brd_kerala: 'med_brand_kerala',
  brd_channapatna: 'med_brand_channapatna',
};

function buildBrands(): BrandRow[] {
  const reference = BRANDS.map((brand, position) => ({
    id: brand.id,
    name: brand.name,
    slug: brand.slug,
    logoMediaId: BRAND_LOGOS[brand.id] ?? null,
    description: BRAND_COPY[brand.id] ?? null,
    isActive: true,
    position,
    version: 2 + position,
    updatedAt: ago(position * 9 + 4, position * 3),
  }));
  const extra = EXTRA_BRANDS.map(([slug, name, about, active], index) => ({
    id: `brd_${slug.split('-')[0]}`,
    name,
    slug,
    logoMediaId: null,
    description: about,
    isActive: active,
    position: BRANDS.length + index,
    version: 1 + (index % 3),
    updatedAt: ago(60 + index * 13, index % 24),
  }));
  return [...reference, ...extra];
}

/* ------------------------------------------------------------ product kinds */

type OptionKey = 'colour' | 'finish' | 'config' | 'top';

interface Kind {
  noun: string;
  type: ProductType;
  options: OptionKey | null;
  variants: number;
  threshold: number;
  backorder: boolean;
  warranty: number | null;
  dims: readonly [length: number, width: number, height: number];
  weightKg: number;
  seatHeight: number | null;
  assembly: boolean;
  subtitle: string;
  blurb: string;
  detail: string;
  specs: (n: number) => Spec[];
}

/** By the type code in the SKU (`CW-SOF-…`). */
const KINDS: Record<string, Kind> = {
  SOF: {
    noun: 'sofa',
    type: 'VARIABLE',
    options: 'colour',
    variants: 4,
    threshold: 3,
    backorder: true,
    warranty: 36,
    dims: [2100, 880, 840],
    weightKg: 58,
    seatHeight: 430,
    assembly: false,
    subtitle: 'Solid wood frame · Zip-off cushion covers',
    blurb: 'A deep-seated three-seater with high-resilience foam cushions on a solid wood frame.',
    detail: 'The covers zip off for dry cleaning and the legs unscrew for narrow doorways.',
    specs: (n) => [
      ['fabric', n % 2 ? 'VELVET' : 'LINEN'],
      ['seats', 3],
      ['seat_depth', 560],
      ['seat_height', 430],
      ['cushion', 'HR_FOAM'],
      ['capacity', 330],
    ],
  },
  SEC: {
    noun: 'sectional sofa',
    type: 'CONFIGURABLE',
    options: 'config',
    variants: 2,
    threshold: 3,
    backorder: true,
    warranty: 36,
    dims: [2950, 1650, 820],
    weightKg: 96,
    seatHeight: 420,
    assembly: true,
    subtitle: 'Seats five · Lounger on the side you choose',
    blurb: 'An L-shaped sectional that seats five, with a lounger on the side you choose.',
    detail: 'It arrives in three modules that bolt together in ten minutes.',
    specs: () => [
      ['fabric', 'CHENILLE'],
      ['seats', 5],
      ['seat_depth', 600],
      ['seat_height', 420],
      ['cushion', 'POCKET'],
      ['capacity', 500],
    ],
  },
  COF: {
    noun: 'coffee table',
    type: 'SIMPLE',
    options: null,
    variants: 1,
    threshold: 5,
    backorder: false,
    warranty: 24,
    dims: [1100, 600, 420],
    weightKg: 28,
    seatHeight: null,
    assembly: false,
    subtitle: 'Two drawers · Open shelf below',
    blurb: 'A low coffee table with two drawers and an open shelf below.',
    detail: 'The top is sealed against tea rings and the drawers run on wooden guides.',
    specs: (n) => [
      ['top', 'WOOD'],
      ['shape', n % 3 === 0 ? 'ROUND' : 'RECT'],
      ['drawers', 2],
    ],
  },
  TVU: {
    noun: 'TV unit',
    type: 'VARIABLE',
    options: 'finish',
    variants: 2,
    threshold: 5,
    backorder: false,
    warranty: 24,
    dims: [1800, 450, 550],
    weightKg: 42,
    seatHeight: null,
    assembly: true,
    subtitle: 'For screens up to 65 inches · Cable cut-outs',
    blurb: 'A TV unit for screens up to 65 inches, with three drawers and cable cut-outs.',
    detail: 'The back panel lifts out so a set-top box and router stay ventilated.',
    specs: () => [
      ['drawers', 3],
      ['shelves', 2],
    ],
  },
  ARM: {
    noun: 'armchair',
    type: 'VARIABLE',
    options: 'colour',
    variants: 2,
    threshold: 4,
    backorder: true,
    warranty: 24,
    dims: [760, 800, 900],
    weightKg: 19,
    seatHeight: 420,
    assembly: false,
    subtitle: 'Sloping back · Firm upright seat',
    blurb: 'An accent armchair with a sloping back and a firm, upright seat.',
    detail: 'The seat cushion is reversible and the frame is braced at every corner.',
    specs: () => [
      ['fabric', 'VELVET'],
      ['seat_height', 420],
      ['cushion', 'FIBRE'],
      ['capacity', 120],
    ],
  },
  KBD: {
    noun: 'king bed',
    type: 'VARIABLE',
    options: 'finish',
    variants: 2,
    threshold: 3,
    backorder: false,
    warranty: 60,
    dims: [2150, 1900, 1050],
    weightKg: 135,
    seatHeight: null,
    assembly: true,
    subtitle: 'King size · Hydraulic storage under the whole mattress',
    blurb: 'A king-size bed with a gas-lift storage box under the whole mattress.',
    detail: 'Two gas pistons rated for 80 kg each lift the mattress with one hand.',
    specs: () => [
      ['bed_size', 'KING'],
      ['storage', 'HYDRAULIC'],
      ['headboard', 'PANEL'],
      ['mattress', false],
      ['capacity', 400],
    ],
  },
  QBD: {
    noun: 'queen bed',
    type: 'VARIABLE',
    options: 'finish',
    variants: 2,
    threshold: 3,
    backorder: false,
    warranty: 60,
    dims: [2150, 1650, 1000],
    weightKg: 98,
    seatHeight: null,
    assembly: true,
    subtitle: 'Queen size · Box storage at the foot',
    blurb: 'A queen-size bed with a tall headboard and box storage at the foot.',
    detail: 'The slatted base lets the mattress breathe through the monsoon.',
    specs: (n) => [
      ['bed_size', 'QUEEN'],
      ['storage', 'BOX'],
      ['headboard', n % 2 ? 'CARVED' : 'UPHOLSTERED'],
      ['mattress', false],
      ['capacity', 350],
    ],
  },
  WRD: {
    noun: 'wardrobe',
    type: 'VARIABLE',
    options: 'finish',
    variants: 2,
    threshold: 3,
    backorder: false,
    warranty: 60,
    dims: [1500, 600, 2100],
    weightKg: 120,
    seatHeight: null,
    assembly: true,
    subtitle: 'Three doors · Full-length mirror · Locking drawers',
    blurb:
      'A three-door wardrobe with a full-length mirror, hanging space and two locking drawers.',
    detail: 'Shelves adjust in 32 mm steps and the hanging rail is steel.',
    specs: () => [
      ['doors', 3],
      ['drawers', 2],
      ['shelves', 4],
    ],
  },
  BST: {
    noun: 'bedside table',
    type: 'SIMPLE',
    options: null,
    variants: 1,
    threshold: 5,
    backorder: false,
    warranty: 24,
    dims: [450, 400, 550],
    weightKg: 11,
    seatHeight: null,
    assembly: false,
    subtitle: 'Two soft-close drawers',
    blurb: 'A bedside table with two soft-close drawers.',
    detail: 'A cut-out at the back takes a phone charger cable.',
    specs: () => [['drawers', 2]],
  },
  DIN: {
    noun: 'dining table',
    type: 'VARIABLE',
    options: 'top',
    variants: 2,
    threshold: 3,
    backorder: false,
    warranty: 36,
    dims: [1800, 900, 760],
    weightKg: 70,
    seatHeight: null,
    assembly: true,
    subtitle: 'Seats six · Solid wood or tempered glass top',
    blurb: 'A six-seater dining table with a thick top and tapered legs.',
    detail: 'The legs bolt on from below, so it fits through any doorway.',
    specs: () => [
      ['seats', 6],
      ['shape', 'RECT'],
    ],
  },
  DCH: {
    noun: 'dining chair',
    type: 'VARIABLE',
    options: 'colour',
    variants: 3,
    threshold: 5,
    backorder: false,
    warranty: 24,
    dims: [460, 520, 920],
    weightKg: 14,
    seatHeight: 450,
    assembly: false,
    subtitle: 'Sold as a pair · Cushioned seats',
    blurb: 'A pair of dining chairs with cushioned seats and curved backs.',
    detail: 'The seat pads are stapled on a removable plywood base, easy to re-cover.',
    specs: () => [
      ['fabric', 'CANVAS'],
      ['seat_height', 450],
      ['capacity', 120],
    ],
  },
  DSK: {
    noun: 'study desk',
    type: 'SIMPLE',
    options: null,
    variants: 1,
    threshold: 5,
    backorder: false,
    warranty: 24,
    dims: [1200, 600, 760],
    weightKg: 32,
    seatHeight: null,
    assembly: true,
    subtitle: 'Cable tray · Two drawers',
    blurb: 'A study desk with a cable tray, two drawers and room for a monitor riser.',
    detail: 'The drawers lock, and the cable tray hides a six-socket extension.',
    specs: () => [
      ['drawers', 2],
      ['shelves', 1],
    ],
  },
  BKS: {
    noun: 'bookshelf',
    type: 'SIMPLE',
    options: null,
    variants: 1,
    threshold: 5,
    backorder: false,
    warranty: 24,
    dims: [900, 350, 1800],
    weightKg: 38,
    seatHeight: null,
    assembly: true,
    subtitle: 'Five shelves · 25 kg each',
    blurb: 'A five-shelf bookshelf; each shelf holds 25 kg.',
    detail: 'It ships with a wall anchor, which we fit on installation.',
    specs: () => [
      ['shelves', 5],
      ['capacity', 125],
    ],
  },
  SWG: {
    noun: 'swing chair',
    type: 'SIMPLE',
    options: null,
    variants: 1,
    threshold: 3,
    backorder: false,
    warranty: 12,
    dims: [1100, 1000, 1950],
    weightKg: 45,
    seatHeight: null,
    assembly: true,
    subtitle: 'Powder-coated stand · Weatherproof cushion',
    blurb: 'A hanging swing chair on a powder-coated stand, with a weatherproof cushion.',
    detail: 'The stand needs a floor area of 1.1 × 1 m and no drilling.',
    specs: () => [
      ['weather', true],
      ['capacity', 120],
    ],
  },
  MIR: {
    noun: 'wall mirror',
    type: 'SIMPLE',
    options: null,
    variants: 1,
    threshold: 5,
    backorder: false,
    warranty: 12,
    dims: [600, 40, 900],
    weightKg: 9,
    seatHeight: null,
    assembly: false,
    subtitle: 'Hand-carved frame · Ready to hang',
    blurb: 'A wall mirror in a carved solid-wood frame, ready to hang.',
    detail: 'The 5 mm mirror is backed with a safety film.',
    specs: (n) => [['mirror_shape', n % 2 ? 'ARCH' : 'ROUND']],
  },
  LMP: {
    noun: 'floor lamp',
    type: 'SIMPLE',
    options: null,
    variants: 1,
    threshold: 6,
    backorder: false,
    warranty: 12,
    dims: [450, 450, 1600],
    weightKg: 7,
    seatHeight: null,
    assembly: true,
    subtitle: 'Linen shade · In-line switch',
    blurb: 'A floor lamp with a hand-stitched linen shade and an in-line switch.',
    detail: 'It takes an E27 bulb; a warm 9 W LED bulb is in the box.',
    specs: () => [['bulb', 'E27']],
  },
  BAR: {
    noun: 'bar cabinet',
    type: 'SIMPLE',
    options: null,
    variants: 1,
    threshold: 2,
    backorder: false,
    warranty: 24,
    dims: [1000, 450, 1400],
    weightKg: 48,
    seatHeight: null,
    assembly: false,
    subtitle: 'Wine rack for twelve · Fold-down serving flap',
    blurb: 'A bar cabinet with a fold-down serving flap and a wine rack for twelve bottles.',
    detail: 'Glasses hang upside down from a rail under the top shelf.',
    specs: () => [
      ['shelves', 3],
      ['doors', 2],
    ],
  },
  CARE: {
    noun: 'wood care kit',
    type: 'SIMPLE',
    options: null,
    variants: 1,
    threshold: 25,
    backorder: false,
    warranty: null,
    dims: [80, 80, 160],
    weightKg: 0.35,
    seatHeight: null,
    assembly: false,
    subtitle: 'Beeswax and orange oil · Two lint-free cloths',
    blurb: 'A beeswax and orange-oil polish with two lint-free cloths: a year of care in one tin.',
    detail: 'Safe on sheesham, teak, mango wood and rosewood finishes.',
    specs: () => [
      [
        'care',
        'Shake well. Put a little on the cloth, never on the wood, and buff along the grain after ten minutes.',
      ],
    ],
  },
};

const BUNDLE_KIND: Kind = {
  ...KINDS.DIN!,
  noun: 'dining set',
  type: 'BUNDLE',
  options: null,
  variants: 1,
  threshold: 1,
  warranty: 60,
  dims: [3600, 1200, 780],
  weightKg: 310,
  subtitle: 'Twelve-seater table and twelve upholstered chairs',
  blurb:
    'A twelve-seater dining set: a carved sheesham table with a bevelled glass top and twelve upholstered chairs.',
  detail:
    'Each set is numbered and signed by the master carver; we deliver it with a team of four.',
  specs: () => [
    ['seats', 12],
    ['shape', 'RECT'],
    ['craft', 'CARVED'],
  ],
};

const OPTION_CYCLE: Record<OptionKey, readonly string[]> = {
  colour: ['IVORY', 'TEAL', 'MUSTARD', 'CHARCOAL', 'TERRACOTTA', 'SAGE'],
  finish: ['HONEY_OAK', 'WALNUT_MATTE', 'NATURAL_TEAK', 'ESPRESSO', 'PROVINCIAL', 'WHITEWASH'],
  config: ['L_LEFT', 'L_RIGHT'],
  top: ['WOOD', 'GLASS'],
};

const SKU_SUFFIX: Record<string, string> = {
  IVORY: 'IVR',
  TEAL: 'TEL',
  MUSTARD: 'MUS',
  CHARCOAL: 'CHR',
  TERRACOTTA: 'TRC',
  SAGE: 'SAG',
  HONEY_OAK: 'HNY',
  WALNUT_MATTE: 'WLN',
  NATURAL_TEAK: 'NAT',
  ESPRESSO: 'ESP',
  PROVINCIAL: 'PRV',
  WHITEWASH: 'WHT',
  L_LEFT: 'LHS',
  L_RIGHT: 'RHS',
  WOOD: 'WD',
  GLASS: 'GL',
};

/** What an option costs over the base price, in paise. */
const PRICE_DELTA: Record<string, number> = {
  TEAL: rupees(3_000),
  WALNUT_MATTE: rupees(1_500),
  ESPRESSO: rupees(1_500),
  GLASS: rupees(6_500),
};

const WOODS: readonly (readonly [label: string, code: string])[] = [
  ['Sheesham', 'SHEESHAM'],
  ['Teak', 'TEAK'],
  ['Mango Wood', 'MANGO'],
  ['Acacia', 'ACACIA'],
  ['Rosewood', 'ROSEWOOD'],
  ['Cane', 'CANE'],
];

const ROOM_OF_ROOT: Record<string, string> = {
  cat_living: 'LIVING',
  cat_bedroom: 'BEDROOM',
  cat_dining: 'DINING',
  cat_study: 'STUDY',
  cat_outdoor: 'BALCONY',
  cat_decor: 'LIVING',
};

const ORIGIN: Record<string, string> = {
  brd_clearwood: 'Jodhpur, Rajasthan',
  brd_jodhpur: 'Jodhpur, Rajasthan',
  brd_saharanpur: 'Saharanpur, Uttar Pradesh',
  brd_kerala: 'Thrissur, Kerala',
  brd_channapatna: 'Channapatna, Karnataka',
  brd_urban: 'Bengaluru, Karnataka',
};

const CARE_TEXT =
  'Dust with a dry cotton cloth; wipe spills at once and dry along the grain. Keep 30 cm from AC vents and out of direct afternoon sun. Polish with a wax-based polish every six months.';

const STAGES: readonly { status: string; publication: PublicationState }[] = [
  { status: 'ACTIVE', publication: 'LIVE' },
  { status: 'ACTIVE', publication: 'LIVE' },
  { status: 'ACTIVE', publication: 'LIVE' },
  { status: 'DRAFT', publication: 'DRAFT' },
  { status: 'ACTIVE', publication: 'SCHEDULED' },
  { status: 'ARCHIVED', publication: 'ARCHIVED' },
];

const MADE_TO_ORDER = new Set(['prd_24', 'prd_44']);
/** Drafts started from the "New product" form: no images, little else. */
const STARTED_DRAFTS = new Set(['prd_16', 'prd_28', 'prd_34', 'prd_40', 'prd_52']);
/** The pricing world mirrors this set (its tax screens count these as unassigned). */
const WITHOUT_TAX = new Set(['prd_4', 'prd_10', 'prd_46']);
/** A draft whose publish was refused: an image processing, one in the trash, a stray spec. */
const BLOCKED_DRAFT = 'prd_10';
/** A draft whose only variant is switched off. */
const INACTIVE_DRAFT = 'prd_28';
const FEATURED = new Set([
  'prd_1',
  'prd_21',
  'prd_26',
  'prd_31',
  'prd_51',
  'prd_56',
  'prd_61',
  'prd_64',
]);
const NEW_ARRIVALS = new Set([
  'prd_2',
  'prd_13',
  'prd_19',
  'prd_33',
  'prd_43',
  'prd_55',
  'prd_62',
  'prd_17',
  'prd_23',
]);
const SPECIAL = new Set([
  'prd_1',
  'prd_7',
  'prd_14',
  'prd_29',
  'prd_50',
  'prd_51',
  'prd_62',
  'prd_64',
]);
const BEST_SELLERS = new Set([
  'prd_1',
  'prd_3',
  'prd_9',
  'prd_15',
  'prd_25',
  'prd_37',
  'prd_43',
  'prd_49',
  'prd_57',
  'prd_63',
]);
const CUSTOMISABLE = new Set(['SOF', 'SEC', 'ARM', 'KBD', 'QBD']);

/** Two products only in the trash (the products list's "Include deleted" filter). */
const TRASHED: readonly (readonly [ProductRef, string])[] = [
  [
    {
      id: 'prd_del_1',
      sku: 'CW-BAR-ISH-SHS-901',
      name: 'Ishaan Sheesham Bar Cabinet with Wine Rack',
      slug: 'ishaan-sheesham-bar-cabinet-with-wine-rack',
      categoryId: 'cat_bar',
      brandId: 'brd_urban',
      pricePaise: rupees(38_999),
      mrpPaise: null,
      stage: 5,
      stock: 3,
      image: 'product-del-1',
    },
    ago(20, 4),
  ],
  [
    {
      id: 'prd_del_2',
      sku: 'CW-SWG-KAV-CANE-902',
      name: 'Kaveri Cane Hanging Chair (Indoor)',
      slug: 'kaveri-cane-hanging-chair-indoor',
      categoryId: 'cat_swings',
      brandId: 'brd_channapatna',
      pricePaise: rupees(14_999),
      mrpPaise: rupees(17_999),
      stage: 3,
      stock: 0,
      image: 'product-del-2',
    },
    ago(3, 6),
  ],
];

const PRODUCT_REDIRECTS: Record<
  string,
  readonly (readonly [from: string, hits: number, days: number])[]
> = {
  prd_1: [
    ['kaveri-sheesham-sofa-3-seater', 1_284, 190],
    ['kaveri-3-seater-sofa-honey-oak', 96, 40],
  ],
  prd_2: [['trikon-l-shaped-sofa', 412, 70]],
  prd_49: [['kaveri-rosewood-sofa', 57, 22]],
};

function kindOf(ref: ProductRef): Kind {
  if (ref.id === 'prd_64') return BUNDLE_KIND;
  const kind = KINDS[ref.sku.split('-')[1] ?? ''] ?? KINDS.COF!;
  return MADE_TO_ORDER.has(ref.id) ? { ...kind, type: 'MADE_TO_ORDER' } : kind;
}

function woodOf(name: string): { label: string; code: string } | null {
  const found = WOODS.find(([label]) => name.includes(label));
  return found ? { label: found[0], code: found[1] } : null;
}

function rootOf(categoryId: string): string {
  let current = CATEGORIES.find((category) => category.id === categoryId);
  while (current?.parentId) {
    const parentId: string = current.parentId;
    current = CATEGORIES.find((category) => category.id === parentId);
  }
  return current?.id ?? categoryId;
}

function stockStatusOf(
  variant: Pick<AdminVariantDto, 'availableQty' | 'lowStockThreshold' | 'allowBackorder'>,
  madeToOrder: boolean,
): StockStatus {
  if (madeToOrder) return 'MADE_TO_ORDER';
  if (variant.availableQty <= 0) return variant.allowBackorder ? 'PREORDER' : 'OUT_OF_STOCK';
  return variant.availableQty <= variant.lowStockThreshold ? 'LOW_STOCK' : 'IN_STOCK';
}

/** A product's stock in one word, for the list's Stock filter and the collection rules. */
function productStock(product: AdminProductDetailDto): StockStatus {
  if (product.isMadeToOrder) return 'MADE_TO_ORDER';
  const active = product.variants.filter((variant) => variant.isActive);
  if (sum(active.map((variant) => Math.max(variant.availableQty, 0))) <= 0) {
    return active.some((variant) => variant.allowBackorder) ? 'PREORDER' : 'OUT_OF_STOCK';
  }
  return active.some(
    (variant) => variant.stockStatus === 'LOW_STOCK' || variant.stockStatus === 'OUT_OF_STOCK',
  )
    ? 'LOW_STOCK'
    : 'IN_STOCK';
}

/** `total` pieces over `count` variants: the first takes most, the last few are running low. */
function split(total: number, count: number): number[] {
  const out: number[] = [];
  let left = total;
  for (let index = 0; index < count; index += 1) {
    const share = index === count - 1 ? left : Math.ceil(left * 0.7);
    out.push(share);
    left -= share;
  }
  return out;
}

/* -------------------------------------------------------------------- media */

const RENDITIONS: readonly (readonly [RenditionLabel, number])[] = [
  ['THUMB', 160],
  ['SMALL', 320],
  ['MEDIUM', 640],
  ['LARGE', 1280],
];
const FORMATS: readonly ImageFormat[] = ['WEBP', 'JPEG'];
const DOMINANT = ['#7a4a2a', '#5b3a24', '#9c6b43', '#3f2a1e', '#8a5a3c', '#4e5d4a'] as const;

/** One file in a product's gallery: the media asset and how the gallery uses it. */
interface Shot {
  id: string;
  seed: string;
  role: MediaRole;
  file: string;
  alt: string | null;
  width: number;
  height: number;
  createdAt: string;
  folder: string;
  title?: string;
  mime?: string;
  focal?: { x: number; y: number };
  status?: MediaStatus;
  source?: MediaSource;
  deletedAt?: string;
  device?: 'ALL' | 'MOBILE' | 'DESKTOP';
  valueId?: string;
  variantId?: string;
  itemAlt?: string;
}

/** The system world's media folders (`fld_…`) and their paths. */
const FOLDER_PATHS: Record<string, string> = {
  fld_living: 'products/living-room',
  fld_sofa_shoot: 'products/living-room/sofa-studio-shoot-nov-2026',
  fld_bedroom: 'products/bedroom',
  fld_dining: 'products/dining',
  fld_study_outdoor: 'products/study-and-outdoor',
};

const ROOM_FOLDERS: Record<string, string> = {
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

function renditionsOf(id: string, seed: string, width: number, height: number): MediaVariantDto[] {
  return RENDITIONS.flatMap(([label, w]) =>
    FORMATS.map((format): MediaVariantDto => {
      const h = Math.round((w * height) / width);
      return {
        id: `${id}_${label.toLowerCase()}_${format.toLowerCase()}`,
        label,
        format,
        url: mediaUrl(seed, w, h),
        width: w,
        height: h,
        sizeBytes: Math.round(w * h * (format === 'WEBP' ? 0.09 : 0.14)),
        isDefault: label === 'MEDIUM' && format === 'WEBP',
        deviceTarget: 'ALL',
      };
    }),
  );
}

function assetOf(shot: Shot): MediaAssetDto {
  const status = shot.status ?? 'READY';
  const ready = status === 'READY';
  const folderPath = FOLDER_PATHS[shot.folder] ?? 'products';
  return {
    id: shot.id,
    kind: 'IMAGE',
    status,
    source: shot.source ?? 'ADMIN_UPLOAD',
    disk: 'local',
    path: `${folderPath}/${shot.createdAt.slice(0, 4)}/${shot.createdAt.slice(5, 7)}/${shot.file}`,
    url: mediaUrl(shot.seed, shot.width, shot.height),
    mimeType: shot.mime ?? 'image/jpeg',
    originalName: shot.file,
    sizeBytes: Math.round(shot.width * shot.height * 0.3),
    width: shot.width,
    height: shot.height,
    durationSec: null,
    altText: shot.alt,
    title: shot.title ?? null,
    tags: [],
    folderId: shot.folder,
    folderPath,
    checksumSha256: null,
    dominantColorHex: ready ? pick(DOMINANT, shot.seed.length) : null,
    blurhash: null,
    lqipDataUri: null,
    focalPoint: shot.focal ?? null,
    isOptimized: ready,
    processingError: null,
    usageCount: 1,
    createdAt: shot.createdAt,
    updatedAt: shot.createdAt,
    deletedAt: shot.deletedAt ?? null,
    variants: ready ? renditionsOf(shot.id, shot.seed, shot.width, shot.height) : [],
  };
}

function galleryOf(productId: string, shots: readonly Shot[]): ProductMediaItemDto[] {
  return shots.map((shot, position) => {
    const media = assetOf(shot);
    return {
      id: `pm_${productId.slice(4)}_${position + 1}`,
      mediaId: media.id,
      role: shot.role,
      position,
      altText: shot.itemAlt ?? null,
      deviceTarget: shot.device ?? 'ALL',
      attributeValueId: shot.valueId ?? null,
      variantId: shot.variantId ?? null,
      media,
    };
  });
}

type View = 'front' | 'angle' | 'lifestyle' | 'detail' | 'dimensions' | 'open';

/** Product photography as the media library (system world) names and sizes it. */
const VIEWS: Record<
  View,
  { role: MediaRole; width: number; height: number; png?: boolean; alt: (name: string) => string }
> = {
  front: {
    role: 'PRIMARY',
    width: 2000,
    height: 2000,
    alt: (name) => `${name}, front view on a white background`,
  },
  angle: {
    role: 'GALLERY',
    width: 2400,
    height: 1600,
    alt: (name) => `${name}, three-quarter view`,
  },
  lifestyle: {
    role: 'LIFESTYLE',
    width: 3000,
    height: 2000,
    alt: (name) => `${name} styled in a sunlit Indian home`,
  },
  detail: {
    role: 'GALLERY',
    width: 1600,
    height: 1600,
    alt: (name) => `Close-up of the grain and joinery of the ${name}`,
  },
  dimensions: {
    role: 'DIMENSION_SHEET',
    width: 1800,
    height: 1200,
    png: true,
    alt: (name) => `Dimension drawing of the ${name}, in centimetres`,
  },
  open: {
    role: 'GALLERY',
    width: 2000,
    height: 2400,
    alt: (name) => `${name} with its doors open, showing the shelves and hanging space`,
  },
};

/** The shoots the media library holds (system world), so its "used by" and the galleries agree. */
const LIBRARY_SHOOTS: Record<
  string,
  { views: readonly View[]; folder?: string; noAlt?: readonly View[]; source?: MediaSource }
> = {
  prd_1: { views: ['front', 'angle', 'lifestyle'], folder: 'fld_sofa_shoot' },
  prd_2: { views: ['front', 'lifestyle'], folder: 'fld_sofa_shoot' },
  prd_17: { views: ['front'], folder: 'fld_sofa_shoot', noAlt: ['front'] },
  prd_3: { views: ['front'], source: 'IMPORT' },
  prd_4: { views: ['front', 'detail'] },
  prd_6: { views: ['front', 'dimensions'], source: 'IMPORT' },
  prd_7: { views: ['front'] },
  prd_8: { views: ['front', 'open'] },
  prd_10: { views: ['front', 'lifestyle'] },
  prd_12: { views: ['front'], source: 'IMPORT' },
  prd_14: { views: ['front', 'lifestyle'], noAlt: ['lifestyle'] },
  prd_22: { views: ['front', 'angle'], noAlt: ['angle'] },
  prd_26: { views: ['front'] },
  prd_64: { views: ['front', 'lifestyle', 'detail'] },
};

/** The media library's artwork seed for an asset without one of its own (FNV-1a below 2³¹). */
function artOf(base: string): string {
  const hashOf = (text: string) => {
    let hash = 2166136261;
    for (const char of text) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
    return hash >>> 0;
  };
  let seed = base;
  for (let attempt = 1; hashOf(seed) >= 2 ** 31; attempt += 1) seed = `${base}-${attempt}`;
  return seed;
}

const assetPrefix = (ref: ProductRef) => `med_${ref.id.replace('prd_', 'p').replace(/_/g, '')}`;

function viewShot(ref: ProductRef, view: View, createdAt: string, noAlt = false): Shot {
  const spec = VIEWS[view];
  const library = LIBRARY_SHOOTS[ref.id];
  return {
    id: `${assetPrefix(ref)}_${view}`,
    seed: view === 'front' ? ref.image : `${ref.image}-${view}`,
    role: spec.role,
    file: `${ref.slug}-${view}.${spec.png ? 'png' : 'jpg'}`,
    alt: noAlt ? null : spec.alt(ref.name),
    width: spec.width,
    height: spec.height,
    createdAt,
    folder: library?.folder ?? ROOM_FOLDERS[ref.categoryId] ?? 'fld_study_outdoor',
    mime: spec.png ? 'image/png' : undefined,
    focal: view === 'lifestyle' ? { x: 5200, y: 6100 } : undefined,
    source: library?.source,
  };
}

/** prd_1: the library's three photos plus hover, detail, option, phone and dimension shots. */
function richShots(ref: ProductRef, createdAt: string): Shot[] {
  const own = (
    key: string,
    role: MediaRole,
    file: string,
    alt: string,
    size: [number, number],
  ) => ({
    ...viewShot(ref, 'angle', createdAt),
    id: `${assetPrefix(ref)}_${key}`,
    seed: `${ref.image}-${key.replace(/_/g, '-')}`,
    role,
    file,
    alt,
    width: size[0],
    height: size[1],
  });
  return [
    { ...viewShot(ref, 'front', createdAt), title: 'Kaveri sofa, front (honey oak · ivory)' },
    own(
      'hover',
      'HOVER',
      'kaveri-sofa-side-hover.jpg',
      'Kaveri sofa from the side, with its slatted armrest',
      [2000, 2000],
    ),
    viewShot(ref, 'angle', createdAt),
    {
      ...viewShot(ref, 'detail', createdAt),
      itemAlt: 'The mortise-and-tenon joint under the armrest',
    },
    {
      ...own(
        'teal',
        'GALLERY',
        'kaveri-sofa-peacock-teal.jpg',
        'Kaveri sofa with peacock teal velvet cushions',
        [2400, 1600],
      ),
      valueId: valueIdOf('colour', 'TEAL'),
    },
    {
      ...own(
        'walnut_charcoal',
        'GALLERY',
        'kaveri-sofa-walnut-charcoal.jpg',
        'Kaveri sofa in walnut matte with charcoal cushions',
        [2400, 1600],
      ),
      variantId: 'var_1_3',
    },
    { ...viewShot(ref, 'lifestyle', createdAt), device: 'DESKTOP', title: 'Lifestyle, wide crop' },
    {
      ...own(
        'lifestyle_mobile',
        'LIFESTYLE',
        'kaveri-sofa-living-room-portrait.jpg',
        'Portrait crop of the living-room photo, for phones',
        [1080, 1440],
      ),
      device: 'MOBILE',
    },
    {
      ...viewShot(ref, 'dimensions', createdAt),
      alt: 'Dimension drawing of the Kaveri sofa: 213 × 89 × 84 cm, seat height 43 cm',
    },
  ];
}

function shotsFor(
  ref: ProductRef,
  n: number,
  publication: PublicationState,
  createdAt: string,
): Shot[] {
  if (STARTED_DRAFTS.has(ref.id)) return [];
  if (ref.id === RICH_PRODUCT) return richShots(ref, createdAt);
  const library = LIBRARY_SHOOTS[ref.id];
  const views: readonly View[] =
    library?.views ??
    (publication === 'LIVE'
      ? (['front', 'angle', 'detail', 'lifestyle'] as const).slice(0, 3 + (n % 2))
      : publication === 'SCHEDULED'
        ? ['front', 'angle', 'lifestyle']
        : ['front', 'angle']);
  const shots = views.map((view) =>
    viewShot(ref, view, createdAt, library?.noAlt?.includes(view) ?? false),
  );
  if (ref.id === 'prd_4') {
    // A blurry front shot someone sent to the trash while the gallery still used it.
    shots.push({
      ...viewShot(ref, 'front', ago(9, 1, 40)),
      id: 'med_blurry',
      seed: artOf(`${ref.image}-blurry`),
      role: 'GALLERY',
      file: `${ref.slug}-front-blurry.jpg`,
      alt: null,
      deletedAt: ago(3, 1, 45),
    });
  }
  if (ref.id === BLOCKED_DRAFT) {
    shots.push({
      ...viewShot(ref, 'lifestyle', ago(0, 0, 2)),
      id: 'med_processing',
      seed: artOf('med_processing'),
      role: 'GALLERY',
      file: `${ref.slug}-top.jpg`,
      alt: null,
      status: 'PROCESSING',
    });
  }
  return shots;
}

/* ---------------------------------------------------------------- inventory */

type Move = readonly [reason: InventoryReason, delta: number, note: string | null];

/** What a variant that sells goes through: orders, deliveries, returns, the odd breakage. */
const SALES: readonly Move[] = [
  ['ORDER_FULFILLED', -1, null],
  ['PURCHASE', 6, 'Invoice 4417 from Jodhpur Timber Mart'],
  ['ORDER_FULFILLED', -1, null],
  ['RETURN', 1, null],
  ['ORDER_FULFILLED', -2, null],
  ['DAMAGE', -1, 'Corner chipped in transit to the Pune warehouse'],
  ['PRODUCTION', 4, 'Batch from the Jodhpur workshop'],
  ['CORRECTION', 1, 'Cycle count at the Whitefield warehouse'],
  ['CANCELLATION', 1, null],
  ['ORDER_FULFILLED', -1, null],
  ['MANUAL_ADJUSTMENT', -1, 'Moved to the Banjara Hills display floor'],
];

/** A variant not on sale yet: only stock coming in. */
const STOCKING: readonly Move[] = [
  ['PURCHASE', 4, 'First lot from the workshop'],
  ['CORRECTION', -1, 'Counted on arrival at the Whitefield warehouse'],
  ['PRODUCTION', 2, 'Second batch, finished early'],
];

/** What a delivery becomes when the shelf could not have held it (see ledgerFor). */
const SOLD: Move = ['ORDER_FULFILLED', -1, null];
const RECOUNTED: Move = ['CORRECTION', -1, 'Recounted after unpacking'];

const SYSTEM_REASONS = new Set<InventoryReason>(['ORDER_FULFILLED', 'CANCELLATION', 'RETURN']);

function referenceOf(
  reason: InventoryReason,
  at: string,
  serial: number,
): [string | null, string | null] {
  const day = at.slice(2, 10).replace(/-/g, '');
  const number = String(1000 + (serial % 9000));
  switch (reason) {
    case 'ORDER_FULFILLED':
    case 'CANCELLATION':
      return ['ORDER', `CW-${day}-${number}`];
    case 'RETURN':
      return ['RETURN', `CW-${day}-${number}/R01`];
    case 'PURCHASE':
      return ['PURCHASE_ORDER', `PO-${day.slice(0, 4)}-${number}`];
    case 'PRODUCTION':
      return ['PRODUCTION_BATCH', `JDH-${day.slice(0, 4)}-${number.slice(2)}`];
    default:
      return [null, null];
  }
}

/**
 * A stock history that ends exactly at the variant's stock and never goes below zero: walked
 * back from today, a delivery the shelf could not have held becomes `fallback` (a sale or a
 * recount) instead. Times fall in shop hours, 09:00 to 18:00 IST.
 */
function ledgerFor(
  variant: Pick<AdminVariantDto, 'id' | 'stockQty'>,
  seed: number,
  moves: readonly Move[],
  fallback: Move,
  count: number,
  firstDay: number,
  lastDay: number,
): InventoryLedgerEntryDto[] {
  const picked = Array.from({ length: count }, (_, index) => moves[(seed + index) % moves.length]!);
  let before = variant.stockQty;
  const history: Move[] = [];
  for (const move of [...picked].reverse()) {
    const kept = before - move[1] < 0 ? fallback : move;
    history.unshift(kept);
    before -= kept[1];
  }
  const span = Math.max(firstDay - lastDay, 1);
  const at = (step: number) => {
    const raw = lastDay + span - (span * step) / (count + 1);
    const day = Math.floor(raw);
    return ago(day, 1.5 - (1 - (raw - day)) * 9);
  };
  const entries: InventoryLedgerEntryDto[] = [];
  let balance = 0;
  const record = (
    reason: InventoryReason,
    delta: number,
    note: string | null,
    createdAt: string,
  ) => {
    balance += delta;
    const [refType, refId] = referenceOf(reason, createdAt, seed * 37 + entries.length * 11);
    const system = SYSTEM_REASONS.has(reason);
    entries.push({
      id: `led_${variant.id}_${entries.length + 1}`,
      variantId: variant.id,
      delta,
      balanceAfter: balance,
      reason,
      refType,
      refId,
      note,
      actorType: system ? 'SYSTEM' : 'ADMIN',
      actorId: system ? null : entries.length % 2 ? CATALOG_MANAGER : 'adm_2',
      createdAt,
    });
  };
  if (before > 0) {
    record(
      'INITIAL_STOCK',
      before,
      'Opening stock, counted when the catalogue moved to ClearWood',
      at(0),
    );
  }
  history.forEach(([reason, delta, note], index) => record(reason, delta, note, at(index + 1)));
  return entries;
}

/* ----------------------------------------------------------------- products */

interface Built {
  product: AdminProductDetailDto;
  gallery: ProductMediaItemDto[];
  ledgers: (readonly [string, InventoryLedgerEntryDto[]])[];
  redirects: SlugRedirectDto[];
}

const RICH_VARIANTS: readonly (readonly [
  finish: string,
  colour: string,
  stock: number,
  reserved: number,
  backorder: boolean,
  active: boolean,
  extra: number,
])[] = [
  ['HONEY_OAK', 'IVORY', 2, 0, false, true, 0],
  ['HONEY_OAK', 'TEAL', 1, 0, false, true, 3_000],
  ['WALNUT_MATTE', 'CHARCOAL', 1, 1, false, true, 1_500],
  ['WALNUT_MATTE', 'MUSTARD', 0, 0, true, true, 1_500],
  ['HONEY_OAK', 'TERRACOTTA', 0, 0, false, false, 0],
];

function richVariants(
  ref: ProductRef,
  attributes: readonly AttributeRow[],
  createdAt: string,
): AdminVariantDto[] {
  return RICH_VARIANTS.map(
    ([finish, colour, stockQty, reservedQty, allowBackorder, isActive, extra], index) => {
      const variant: AdminVariantDto = {
        id: index === 0 ? 'var_1' : `var_1_${index + 1}`,
        productId: ref.id,
        sku: index === 0 ? ref.sku : `${ref.sku}-${SKU_SUFFIX[finish]}-${SKU_SUFFIX[colour]}`,
        name: `${labelOf(attributes, 'finish', finish)} · ${labelOf(attributes, 'colour', colour)}`,
        pricePaise: extra ? ref.pricePaise + rupees(extra) : null,
        compareAtPricePaise: extra && ref.mrpPaise ? ref.mrpPaise + rupees(extra) : null,
        costPricePaise: rupees(27_400 + extra / 2),
        position: index,
        isDefault: index === 0,
        isActive,
        stockQty,
        reservedQty,
        availableQty: stockQty - reservedQty,
        stockStatus: 'IN_STOCK',
        lowStockThreshold: 1,
        allowBackorder,
        barcode: `890400100000${index + 1}`,
        weightGrams: 62_000,
        leadTimeDays: allowBackorder ? 21 : 5,
        lengthMm: 2_130,
        widthMm: 890,
        heightMm: 840,
        attributeValues: [
          { attributeId: attributeIdOf('finish'), attributeValueId: valueIdOf('finish', finish) },
          { attributeId: attributeIdOf('colour'), attributeValueId: valueIdOf('colour', colour) },
        ],
        version: 3 + index,
        createdAt,
        updatedAt: ago(index + 1, 3, 20),
      };
      return { ...variant, stockStatus: stockStatusOf(variant, false) };
    },
  );
}

function variantsFor(
  ref: ProductRef,
  kind: Kind,
  n: number,
  attributes: readonly AttributeRow[],
  dates: { createdAt: string; updatedAt: string },
): AdminVariantDto[] {
  const options = kind.options;
  const count = options ? kind.variants : 1;
  const cycle = options ? OPTION_CYCLE[options] : [];
  const start =
    options === 'colour' ? n % cycle.length : options === 'finish' ? (n * 2) % cycle.length : 0;
  const madeToOrder = MADE_TO_ORDER.has(ref.id);
  const stocks = madeToOrder ? Array.from({ length: count }, () => 0) : split(ref.stock, count);
  const base = ref.id.replace('prd_', 'var_');
  return Array.from({ length: count }, (_, index) => {
    const code = options ? (cycle[(start + index) % cycle.length] ?? null) : null;
    const stockQty = stocks[index] ?? 0;
    const reservedQty =
      stockQty >= 10 && (n + index) % 4 === 1 ? 2 : stockQty >= 3 && (n + index) % 4 === 0 ? 1 : 0;
    const allowBackorder =
      !madeToOrder && kind.backorder && count > 1 && index === count - 1 && n % 2 === 1;
    const variant: AdminVariantDto = {
      id: index === 0 ? base : `${base}_${index + 1}`,
      productId: ref.id,
      sku: code && index > 0 ? `${ref.sku}-${SKU_SUFFIX[code] ?? code}` : ref.sku,
      name: code && options ? labelOf(attributes, options, code) : null,
      pricePaise: code && PRICE_DELTA[code] ? ref.pricePaise + PRICE_DELTA[code] : null,
      compareAtPricePaise: null,
      costPricePaise: null,
      position: index,
      isDefault: index === 0,
      isActive: ref.id !== INACTIVE_DRAFT,
      stockQty,
      reservedQty,
      availableQty: stockQty - reservedQty,
      stockStatus: 'IN_STOCK',
      lowStockThreshold: kind.threshold,
      allowBackorder,
      barcode: `890${String(4_000_000_000 + n * 1_000 + index)}`,
      weightGrams: null,
      leadTimeDays: madeToOrder ? 28 : allowBackorder ? 21 : null,
      lengthMm: null,
      widthMm: null,
      heightMm: null,
      attributeValues:
        code && options
          ? [{ attributeId: attributeIdOf(options), attributeValueId: valueIdOf(options, code) }]
          : [],
      version: 1 + ((n + index) % 5),
      createdAt: dates.createdAt,
      updatedAt: dates.updatedAt,
    };
    return { ...variant, stockStatus: stockStatusOf(variant, madeToOrder) };
  });
}

function specsFor(ref: ProductRef, kind: Kind, n: number, draft: boolean): Spec[] {
  if (ref.id === SPARSE_PRODUCT) return [];
  if (ref.id === RICH_PRODUCT) {
    return [
      ['material', 'SHEESHAM'],
      ['finish', 'HONEY_OAK'],
      ['style', ['CONTEMPORARY', 'MID_CENTURY']],
      ['room', ['LIVING']],
      ['assembly', false],
      ['joinery', 'MORTISE'],
      ['polish', 'PU'],
      ['termite', true],
      ['origin', 'Jodhpur, Rajasthan'],
      [
        'care',
        'Dust weekly with a dry cotton cloth. Wipe spills at once with a damp cloth and dry along the grain. Keep it 30 cm from AC vents and out of direct afternoon sun.',
      ],
      ['fabric', 'LINEN'],
      ['seats', 3],
      ['seat_depth', 560],
      ['seat_height', 430],
      ['cushion', 'HR_FOAM'],
      ['capacity', 360],
    ];
  }
  const root = rootOf(ref.categoryId);
  if (root === 'cat_care') return kind.specs(n);
  const wood = woodOf(ref.name);
  const room = ROOM_OF_ROOT[root];
  const specs: Spec[] = [];
  if (wood) specs.push(['material', wood.code]);
  if (room) specs.push(['room', [room]]);
  if (!draft) {
    if (kind.options !== 'finish') specs.push(['finish', OPTION_CYCLE.finish[n % 6]!]);
    specs.push([
      'style',
      n % 3 === 0
        ? ['CONTEMPORARY', 'MINIMAL']
        : n % 3 === 1
          ? ['TRADITIONAL']
          : ['RUSTIC', 'COLONIAL'],
    ]);
    specs.push(['assembly', kind.assembly]);
    specs.push(['joinery', kind.assembly ? 'KNOCKDOWN' : n % 2 ? 'DOVETAIL' : 'MORTISE']);
    specs.push(['polish', n % 4 === 0 ? 'WAX' : 'PU']);
    specs.push(['termite', true]);
    if (/HANDCARVED|Hand-Carved/.test(`${ref.sku} ${ref.name}`)) specs.push(['craft', 'CARVED']);
    else if (ref.name.includes('Brass Inlay')) specs.push(['craft', 'BRASS']);
    specs.push(['origin', ORIGIN[ref.brandId] ?? 'Jodhpur, Rajasthan']);
  }
  specs.push(...kind.specs(n));
  if (ref.id === BLOCKED_DRAFT) specs.push(['legacy_code', 'MNG-HNY-07']);
  return specs;
}

function entriesOf(specs: readonly Spec[], attributes: readonly AttributeRow[]): AttributeEntry[] {
  let position = 0;
  return specs.flatMap(([key, value]): AttributeEntry[] => {
    const attribute = findById(attributes, attributeIdOf(key));
    const base = {
      attributeId: attributeIdOf(key),
      attributeValueId: null,
      valueText: null,
      valueNumber: null,
      valueBoolean: null,
    };
    if (typeof value === 'number') return [{ ...base, valueNumber: value, position: position++ }];
    if (typeof value === 'boolean') return [{ ...base, valueBoolean: value, position: position++ }];
    if (
      typeof value === 'string' &&
      (attribute?.inputType === 'TEXT' || attribute?.inputType === 'TEXTAREA')
    ) {
      return [{ ...base, valueText: value, position: position++ }];
    }
    const codes = typeof value === 'string' ? [value] : value;
    return codes.map((code) => ({
      ...base,
      attributeValueId: valueIdOf(key, code),
      position: position++,
    }));
  });
}

const RICH_RELATIONS: readonly (readonly [ProductRelationType, string])[] = [
  ['RELATED', 'prd_3'],
  ['RELATED', 'prd_21'],
  ['COMPLEMENTARY', 'prd_20'],
  ['COMPLEMENTARY', 'prd_32'],
  ['UPSELL', 'prd_2'],
  ['SIMILAR', 'prd_49'],
  ['FREQUENTLY_BOUGHT', 'prd_63'],
  ['CROSS_SELL', 'prd_31'],
];

function relationsFor(ref: ProductRef, n: number, live: boolean): ProductRelationDto[] {
  let pairs: (readonly [ProductRelationType, string])[] = [];
  if (ref.id === RICH_PRODUCT) pairs = [...RICH_RELATIONS];
  else if (live && n % 3 === 0) {
    const index = PRODUCTS.findIndex((product) => product.id === ref.id);
    const sibling = [...PRODUCTS.slice(index + 1), ...PRODUCTS.slice(0, index)].find(
      (product) => product.categoryId === ref.categoryId && product.stage <= 2,
    );
    if (sibling) pairs.push(['RELATED', sibling.id]);
    if (ref.id !== 'prd_63') pairs.push(['FREQUENTLY_BOUGHT', 'prd_63']);
  }
  return pairs.flatMap(([type, id], index): ProductRelationDto[] => {
    const related = PRODUCTS.find((product) => product.id === id);
    if (!related) return [];
    return [
      {
        id: `rel_${ref.id.slice(4)}_${index + 1}`,
        relatedProductId: related.id,
        relatedProductName: related.name,
        relatedProductSku: related.sku,
        type,
        position: pairs.slice(0, index).filter(([other]) => other === type).length,
      },
    ];
  });
}

const FACTORS: readonly (readonly [key: string, label: string, weight: number])[] = [
  ['name', 'Name', 5],
  ['description', 'Description of 120+ characters', 15],
  ['primaryCategory', 'Primary category', 10],
  ['primaryMedia', 'Primary image', 15],
  ['gallery', 'Gallery of 3+ images', 10],
  ['price', 'Price', 10],
  ['taxClass', 'Tax class', 5],
  ['variants', 'An active variant', 10],
  ['dimensions', 'Dimensions', 5],
  ['warranty', 'Warranty', 5],
  ['seo', 'SEO title and description', 5],
  ['searchKeywords', 'Search keywords', 5],
];

function completenessOf(product: AdminProductDetailDto): AdminProductDetailDto['completeness'] {
  const done: Record<string, boolean> = {
    name: product.name.length > 0,
    description: (product.description ?? '').length >= 120,
    primaryCategory: product.categories.some((category) => category.isPrimary),
    primaryMedia: product.media.some((item) => item.role === 'PRIMARY' && item.status === 'READY'),
    gallery: product.mediaCount >= 3,
    price: product.basePricePaise > 0,
    taxClass: product.taxClassId !== null,
    variants: product.variants.some((variant) => variant.isActive),
    dimensions: Boolean(product.lengthMm && product.widthMm && product.heightMm),
    warranty: product.warrantyMonths !== null,
    seo: Boolean(product.seoTitle && product.seoDescription),
    searchKeywords: Boolean(product.searchKeywords),
  };
  const factors = FACTORS.map(([key, label, weight]): CompletenessFactorDto => ({
    key,
    label,
    weight,
    satisfied: done[key] ?? false,
  }));
  return {
    score: sum(factors.filter((factor) => factor.satisfied).map((factor) => factor.weight)),
    factors,
  };
}

function buildProduct(
  ref: ProductRef,
  n: number,
  attributes: readonly AttributeRow[],
  deletedAt: string | null,
): Built {
  const code = ref.sku.split('-')[1] ?? '';
  const kind = kindOf(ref);
  const { status, publication } = STAGES[ref.stage] ?? STAGES[3]!;
  const live = publication === 'LIVE';
  const draft = publication === 'DRAFT';
  const rich = ref.id === RICH_PRODUCT;
  const started = STARTED_DRAFTS.has(ref.id);
  const madeToOrder = MADE_TO_ORDER.has(ref.id);
  const wood = woodOf(ref.name);
  const origin = ORIGIN[ref.brandId] ?? 'Jodhpur, Rajasthan';
  const fresh = NEW_ARRIVALS.has(ref.id);

  // Days ago: created, then published, then last edited.
  const created = rich
    ? 236
    : live
      ? fresh
        ? 14 + (n % 10)
        : 90 + ((n * 37) % 360)
      : draft
        ? 1 + (n % 9)
        : publication === 'SCHEDULED'
          ? 12 + (n % 20)
          : 420 + (n % 60) * 2;
  const published = rich ? 214 : fresh ? 3 + (n % 8) : created - 4 - (n % 9);
  const updated = live
    ? Math.min(n % 26, published - 1)
    : draft
      ? n % 3
      : publication === 'SCHEDULED'
        ? n % 6
        : 35 + (n % 40);
  const createdAt = ago(created, -(n % 8), (n * 7) % 60);
  const updatedAt =
    deletedAt ??
    (rich
      ? ago(0, 1, 40)
      : updated === 0
        ? ago(0, 1 + (n % 3), (n * 13) % 60)
        : ago(updated, -(n % 7), (n * 13) % 60));
  const publishedAt = live
    ? ago(published, -(n % 7), 15)
    : publication === 'SCHEDULED'
      ? ahead(1 + (n % 20), 3 + (n % 6))
      : publication === 'ARCHIVED'
        ? ago(created - 15, -(n % 5))
        : null;
  const lastPublishedAt = rich
    ? ago(12, -3)
    : live
      ? publishedAt
      : publication === 'ARCHIVED'
        ? ago(updated + 20 + (n % 30), -(n % 6))
        : null;

  const variants = rich
    ? richVariants(ref, attributes, createdAt)
    : ref.id === SPARSE_PRODUCT
      ? []
      : variantsFor(ref, kind, n, attributes, { createdAt, updatedAt });
  const gallery = galleryOf(ref.id, shotsFor(ref, n, publication, createdAt));
  const primary = gallery.find(
    (item) => item.role === 'PRIMARY' && item.media.status === 'READY' && !item.media.deletedAt,
  );
  const extraCategories =
    rich || ref.id === 'prd_64'
      ? ['cat_heritage']
      : code === 'LMP'
        ? ['cat_study']
        : code === 'BKS'
          ? ['cat_living']
          : [];
  const describe = !started && ref.id !== BLOCKED_DRAFT;
  const sizes = !started || ref.id === INACTIVE_DRAFT;
  const visibility: Visibility =
    publication === 'ARCHIVED'
      ? 'HIDDEN'
      : ref.id === 'prd_63'
        ? 'SEARCH_ONLY'
        : ref.id === 'prd_45' || ref.id === 'prd_64'
          ? 'CATALOG_ONLY'
          : 'PUBLIC';

  const product: AdminProductDetailDto = {
    id: ref.id,
    sku: ref.sku,
    slug: ref.slug,
    name: ref.name,
    status,
    productType: kind.type,
    visibility,
    brandId: ref.brandId,
    taxClassId: WITHOUT_TAX.has(ref.id) ? null : code === 'MIR' ? TAX_GST12 : TAX_GST18,
    basePricePaise: ref.pricePaise,
    completenessScore: 0,
    variantCount: variants.length,
    mediaCount: gallery.length,
    totalStock: sum(variants.map((variant) => variant.stockQty)),
    primaryCategoryId: ref.categoryId,
    publishedAt,
    lastPublishedAt,
    publication,
    isFeatured: FEATURED.has(ref.id),
    isNewArrival: fresh,
    allowCustomization: rich || ref.id === 'prd_64' || (CUSTOMISABLE.has(code) && !draft),
    thumbnailUrl: primary ? thumbnailOf(primary.media) : null,
    createdAt,
    version: rich ? 27 : ref.id === SPARSE_PRODUCT ? 1 : 1 + ((n * 3) % 17),
    updatedAt,
    deletedAt,
    subtitle: rich
      ? 'Solid sheesham frame · Honey oak finish · Zip-off linen-blend covers'
      : describe
        ? kind.subtitle
        : null,
    shortDescription: rich
      ? 'A deep-seated three-seater in solid sheesham with high-resilience foam cushions and breathable linen-blend covers.'
      : describe
        ? kind.blurb
        : null,
    description: rich
      ? 'Kaveri is built around a kiln-dried sheesham frame, joined with mortise and tenon and finished by hand in honey oak. The seat is 560 mm deep and 430 mm high, so it suits both lounging and upright conversation.\n\nThe cushions are 40-density high-resilience foam wrapped in fibre, under zip-off linen-blend covers you can dry-clean. The slatted armrests are wide enough for a cup of chai.\n\nDelivered fully assembled, with free installation in more than 40 cities. Three-year warranty on the frame, one year on the upholstery.'
      : describe
        ? `${kind.blurb} ${wood ? `Built in ${wood.label.toLowerCase()} and finished by hand. ` : ''}${kind.detail} Made in ${origin}; delivered and installed free in more than 40 cities.`
        : null,
    compareAtPricePaise: ref.mrpPaise,
    costPricePaise: started ? null : Math.round((ref.pricePaise * 0.58) / 10_000) * 10_000,
    isMadeToOrder: madeToOrder,
    leadTimeDays: madeToOrder ? 21 + (n % 3) * 7 : started ? null : 3 + (n % 5),
    manufacturedInHouse: ref.brandId === 'brd_clearwood',
    manufacturingNote:
      ref.brandId === 'brd_clearwood'
        ? 'Frame cut, joined and finished at the ClearWood workshop in Jodhpur.'
        : madeToOrder
          ? `Built to order in ${origin} after payment; progress photos are shared every week.`
          : null,
    warrantyMonths: sizes ? kind.warranty : null,
    careInstructions: started ? null : CARE_TEXT,
    assemblyRequired: kind.assembly,
    weightGrams: sizes ? Math.round(kind.weightKg * 1000) + (n % 5) * 500 : null,
    lengthMm: sizes ? (rich ? 2_130 : kind.dims[0]) : null,
    widthMm: sizes ? (rich ? 890 : kind.dims[1]) : null,
    heightMm: sizes ? kind.dims[2] : null,
    seatHeightMm: kind.seatHeight,
    featuredUntil: rich
      ? ahead(24)
      : ref.id === 'prd_26'
        ? ahead(10)
        : ref.id === 'prd_56'
          ? ago(2)
          : null,
    isSpecialCollection: SPECIAL.has(ref.id),
    isBestSeller: BEST_SELLERS.has(ref.id),
    badgeText: rich
      ? 'Winter offer'
      : ref.id === 'prd_64'
        ? 'Limited edition'
        : ref.id === 'prd_49'
          ? 'Customer favourite'
          : null,
    badgeColor: rich ? '#8B5A2B' : ref.id === 'prd_64' ? '#5B3A24' : null,
    minOrderQty: 1,
    maxOrderQty: ref.id === 'prd_63' ? 10 : code === 'DCH' ? 6 : rich ? 3 : null,
    seoTitle: rich
      ? 'Kaveri Sheesham Three-Seater Sofa | Solid Wood Sofa | ClearWood'
      : draft
        ? null
        : `${ref.name} | ClearWood`,
    seoDescription: rich
      ? 'The Kaveri three-seater in solid sheesham with a honey oak finish and linen-blend cushions. Free delivery and installation in 40+ cities, three-year warranty.'
      : draft || n % 7 === 3
        ? null
        : `Buy the ${ref.name} online. ${kind.blurb} Free delivery and installation.`,
    seoKeywords: rich
      ? 'sheesham sofa, wooden sofa, three seater sofa, solid wood sofa set'
      : draft
        ? null
        : `${wood ? wood.label.toLowerCase() : 'wooden'} ${kind.noun}, ${kind.noun} online`,
    searchKeywords: rich
      ? 'sofa set, 3 seater, sheesham sofa, wooden sofa, couch, settee, diwan'
      : draft || n % 5 === 2
        ? null
        : `${kind.noun}, wooden ${kind.noun}, ${wood ? `${wood.label.toLowerCase()} ${kind.noun}` : kind.noun}`,
    categories: [
      { categoryId: ref.categoryId, isPrimary: true, position: 0 },
      ...extraCategories.map((categoryId, index) => ({
        categoryId,
        isPrimary: false,
        position: index + 1,
      })),
    ],
    attributeValues: entriesOf(specsFor(ref, kind, n, draft), attributes),
    variants,
    media: gallery.map(mediaEntryOf),
    relations: relationsFor(ref, n, live),
    // The pricing world's rules for this product, so the editor's count matches Price rules.
    priceAdjustmentIds: priceAdjustmentIdsFor(ref.id),
    completeness: { score: 0, factors: [] },
    publishBlockers: [],
  };
  product.completeness = completenessOf(product);
  product.completenessScore = product.completeness.score;

  const ledgerStart = Math.min(created - 1, rich ? 200 : 160);
  const ledgerEnd = live ? 1 : draft || publication === 'SCHEDULED' ? 1 : updated + 3;
  const ledgers = madeToOrder
    ? []
    : variants.map((variant, index) => {
        const selling = live || publication === 'ARCHIVED';
        const count =
          variant.id === 'var_1' ? 26 : selling ? 3 + ((n + index) % 6) : 1 + ((n + index) % 3);
        return [
          variant.id,
          ledgerFor(
            variant,
            n * 7 + index,
            selling ? SALES : STOCKING,
            selling ? SOLD : RECOUNTED,
            count,
            Math.max(ledgerStart, 2),
            ledgerEnd,
          ),
        ] as const;
      });
  const redirects = (PRODUCT_REDIRECTS[ref.id] ?? []).map(
    ([fromSlug, hitCount, days], index): SlugRedirectDto => ({
      id: `red_${ref.id.slice(4)}_${index + 1}`,
      entityType: 'PRODUCT',
      fromSlug,
      toSlug: ref.slug,
      entityId: ref.id,
      statusCode: 301,
      hitCount,
      createdAt: ago(days, 15),
    }),
  );
  return { product, gallery, ledgers, redirects };
}

function summaryOf(product: AdminProductDetailDto): AdminProductSummaryDto {
  return {
    id: product.id,
    sku: product.sku,
    slug: product.slug,
    name: product.name,
    status: product.status,
    productType: product.productType,
    visibility: product.visibility,
    brandId: product.brandId,
    taxClassId: product.taxClassId,
    basePricePaise: product.basePricePaise,
    completenessScore: product.completenessScore,
    variantCount: product.variantCount,
    mediaCount: product.mediaCount,
    totalStock: product.totalStock,
    primaryCategoryId: product.primaryCategoryId,
    publishedAt: product.publishedAt,
    lastPublishedAt: product.lastPublishedAt,
    publication: product.publication,
    isFeatured: product.isFeatured,
    isNewArrival: product.isNewArrival,
    allowCustomization: product.allowCustomization,
    thumbnailUrl: product.thumbnailUrl,
    createdAt: product.createdAt,
    version: product.version,
    updatedAt: product.updatedAt,
    deletedAt: product.deletedAt,
  };
}

/* -------------------------------------------------------------- collections */

interface CollectionSeed {
  id: string;
  name: string;
  slug: string;
  about: string | null;
  active: boolean;
  updatedAt: string;
  version: number;
  startsAt?: string;
  endsAt?: string;
  /** AUTOMATIC when present (null: rule-based but no rules yet); MANUAL otherwise. */
  rules?: CollectionRules | null;
  members?: readonly string[];
  /** Media library ids (system world). */
  image?: string;
  banner?: string;
  seo?: boolean;
  deletedAt?: string;
  evaluatedAt?: string;
}

const EVALUATED = ago(0, 1, 5);

/** col_1 to col_4 are the collections the content world's blocks, menus and banners link to. */
const COLLECTION_SEEDS: readonly CollectionSeed[] = [
  {
    id: 'col_1',
    name: 'Living room',
    slug: 'living-room',
    about:
      'Sofas, coffee tables, TV units and armchairs our stylists put together for a warm, lived-in living room.',
    active: true,
    members: ['prd_1', 'prd_3', 'prd_21', 'prd_20', 'prd_49', 'prd_19', 'prd_5', 'prd_52'],
    image: 'med_p1_lifestyle',
    banner: 'med_col_festive',
    seo: true,
    updatedAt: ago(0, 3, 20),
    version: 14,
  },
  {
    id: 'col_2',
    name: 'Winter sale',
    slug: 'winter-sale',
    about: 'Everything with a struck-through price, refreshed whenever a price changes.',
    active: true,
    startsAt: ago(6, 5),
    endsAt: ahead(24, 13),
    rules: every(rule('compareAtPricePaise', 'GREATER_THAN', 0)),
    image: 'med_col_winter',
    seo: true,
    updatedAt: ago(6, 5),
    version: 6,
    evaluatedAt: EVALUATED,
  },
  {
    id: 'col_3',
    name: 'New arrivals',
    slug: 'new-arrivals',
    about: 'Every piece flagged as a new arrival.',
    active: true,
    rules: every(rule('isNewArrival', 'EQUALS', true)),
    seo: true,
    updatedAt: ago(4, 2),
    version: 5,
    evaluatedAt: EVALUATED,
  },
  {
    id: 'col_4',
    name: 'Diwali deals 2026',
    slug: 'diwali-deals-2026',
    about: 'Dining tables and chairs for a full house, at festive prices.',
    active: false,
    startsAt: ago(48),
    endsAt: ago(25),
    members: ['prd_26', 'prd_43', 'prd_27', 'prd_64', 'prd_59', 'prd_42'],
    seo: true,
    updatedAt: ago(25, 2),
    version: 11,
  },
  {
    id: 'col_5',
    name: 'Under ₹1,00,000',
    slug: 'under-1-lakh',
    about: 'Solid wood that stays on budget.',
    active: true,
    rules: every(rule('basePricePaise', 'LESS_OR_EQUAL', rupees(1_00_000))),
    seo: true,
    updatedAt: ago(9, 6),
    version: 3,
    evaluatedAt: EVALUATED,
  },
  {
    id: 'col_6',
    name: 'Work-From-Home Corners',
    slug: 'work-from-home-corners',
    about: 'Desks, shelves and lamps for a corner that works.',
    active: true,
    members: ['prd_44', 'prd_13', 'prd_61', 'prd_45', 'prd_32'],
    updatedAt: ago(15, 8),
    version: 4,
  },
  {
    id: 'col_7',
    name: 'Outdoor Teak Under ₹15,000',
    slug: 'outdoor-teak-under-15000',
    about: null,
    active: true,
    rules: every(
      rule('categoryId', 'EQUALS', 'cat_swings'),
      rule('basePricePaise', 'LESS_OR_EQUAL', rupees(15_000)),
    ),
    updatedAt: ago(0, 5, 10),
    version: 2,
    evaluatedAt: ago(0, 4, 30),
  },
  {
    id: 'col_8',
    name: 'Handcrafted Heritage',
    slug: 'handcrafted-heritage',
    about: 'Carving and inlay from the craft clusters we work with.',
    active: true,
    rules: {
      match: 'ANY',
      groups: [
        { match: 'ALL', rules: [rule('isSpecialCollection', 'EQUALS', true)] },
        {
          match: 'ALL',
          rules: [
            rule('attributeValueId', 'IN', [
              valueIdOf('craft', 'CARVED'),
              valueIdOf('craft', 'BRASS'),
            ]),
          ],
        },
      ],
    },
    seo: true,
    updatedAt: ago(21, 3),
    version: 7,
    evaluatedAt: EVALUATED,
  },
  {
    id: 'col_9',
    name: 'Republic Day Sale 2027',
    slug: 'republic-day-sale-2027',
    about: 'Three days of prices on our best-selling sofas, tables and beds.',
    active: true,
    startsAt: ahead(48, 4),
    endsAt: ahead(51, 18),
    members: ['prd_2', 'prd_17', 'prd_26', 'prd_38', 'prd_56'],
    seo: true,
    updatedAt: ago(1, 7),
    version: 5,
  },
  {
    id: 'col_10',
    name: 'Best Sellers',
    slug: 'best-sellers',
    about: 'What customers buy most, refreshed nightly.',
    active: true,
    rules: { ...every(rule('isBestSeller', 'EQUALS', true)), limit: 24 },
    seo: true,
    updatedAt: ago(30, 2),
    version: 3,
    evaluatedAt: EVALUATED,
  },
  {
    id: 'col_11',
    name: 'Sheesham Classics',
    slug: 'sheesham-classics',
    about: 'North Indian rosewood, the wood we started with.',
    active: true,
    rules: every(rule('attributeValueId', 'EQUALS', valueIdOf('material', 'SHEESHAM'))),
    seo: true,
    updatedAt: ago(44, 9),
    version: 2,
    evaluatedAt: EVALUATED,
  },
  {
    id: 'col_12',
    name: 'Small-Space Living',
    slug: 'small-space-living',
    about: 'Pieces that fit a 1BHK without crowding it.',
    active: true,
    members: ['prd_51', 'prd_9', 'prd_15', 'prd_57', 'prd_21', 'prd_32'],
    seo: true,
    updatedAt: ago(18, 5),
    version: 6,
  },
  {
    id: 'col_13',
    name: 'Dining for Six',
    slug: 'dining-for-six',
    about: 'Six-seater tables between ₹50,000 and ₹1,50,000.',
    active: true,
    rules: every(
      rule('categoryId', 'EQUALS', 'cat_dining_tables'),
      rule('basePricePaise', 'BETWEEN', [rupees(50_000), rupees(1_50_000)]),
    ),
    seo: true,
    updatedAt: ago(27, 1),
    version: 2,
    evaluatedAt: EVALUATED,
  },
  {
    id: 'col_14',
    name: 'Made to Order',
    slug: 'made-to-order',
    about: 'Built for you in three to five weeks.',
    active: true,
    rules: every(rule('isMadeToOrder', 'EQUALS', true)),
    updatedAt: ago(52, 4),
    version: 1,
    evaluatedAt: EVALUATED,
  },
  {
    id: 'col_15',
    name: 'Statement Mirrors',
    slug: 'statement-mirrors',
    about: 'Carved frames that hold a wall on their own.',
    active: true,
    members: ['prd_15', 'prd_31', 'prd_47'],
    seo: true,
    updatedAt: ago(33, 2),
    version: 3,
  },
  {
    id: 'col_16',
    name: 'Reading Nooks',
    slug: 'reading-nooks',
    about: 'An armchair, a lamp and a shelf within reach.',
    active: true,
    members: ['prd_37', 'prd_13', 'prd_32', 'prd_61'],
    updatedAt: ago(40, 6),
    version: 2,
  },
  {
    id: 'col_17',
    name: 'Monsoon Sale 2026',
    slug: 'monsoon-sale-2026',
    about: 'July clearance.',
    active: false,
    startsAt: ago(150),
    endsAt: ago(130),
    members: ['prd_12', 'prd_30', 'prd_48'],
    seo: true,
    updatedAt: ago(80, 3),
    version: 8,
    deletedAt: ago(80, 3),
  },
  {
    id: 'col_18',
    name: 'Gifts under ₹2,999',
    slug: 'gifts-under-2999',
    about: 'Small things for housewarmings.',
    active: true,
    rules: every(rule('basePricePaise', 'LESS_OR_EQUAL', rupees(2_999))),
    seo: true,
    updatedAt: ago(11, 3),
    version: 2,
    evaluatedAt: EVALUATED,
  },
  {
    id: 'col_19',
    name: 'Kids’ Room Picks',
    slug: 'kids-room-picks',
    about: 'Being planned with the Channapatna makers.',
    active: false,
    members: [],
    updatedAt: ago(2, 6),
    version: 1,
  },
  {
    id: 'col_20',
    name: 'Premium Rosewood',
    slug: 'premium-rosewood',
    about: 'Rosewood pieces from ₹50,000.',
    active: true,
    rules: every(
      rule('attributeValueId', 'EQUALS', valueIdOf('material', 'ROSEWOOD')),
      rule('basePricePaise', 'GREATER_OR_EQUAL', rupees(50_000)),
    ),
    seo: true,
    updatedAt: ago(19, 4),
    version: 4,
    evaluatedAt: EVALUATED,
  },
  {
    id: 'col_21',
    name: 'Balcony and Garden',
    slug: 'balcony-and-garden',
    about: 'Swings and seats that live outdoors.',
    active: true,
    members: ['prd_62', 'prd_14', 'prd_46', 'prd_30'],
    seo: true,
    updatedAt: ago(25, 8),
    version: 5,
  },
  {
    id: 'col_22',
    name: 'Teak for Life',
    slug: 'teak-for-life',
    about: 'Teak, or anything tagged teak.',
    active: true,
    rules: {
      match: 'ANY',
      groups: [
        {
          match: 'ALL',
          rules: [rule('attributeValueId', 'EQUALS', valueIdOf('material', 'TEAK'))],
        },
        { match: 'ALL', rules: [rule('searchKeywords', 'CONTAINS', 'teak')] },
      ],
    },
    seo: true,
    updatedAt: ago(61, 2),
    version: 3,
    evaluatedAt: EVALUATED,
  },
  {
    id: 'col_23',
    name: 'Featured on the Homepage',
    slug: 'featured-on-the-homepage',
    about: 'The homepage carousel.',
    active: true,
    rules: { ...every(rule('isFeatured', 'EQUALS', true)), limit: 12 },
    seo: true,
    updatedAt: ago(3, 9),
    version: 12,
    evaluatedAt: EVALUATED,
  },
  {
    id: 'col_24',
    name: 'Christmas Hosting',
    slug: 'christmas-hosting',
    about: 'A long table, enough chairs and something to keep it polished.',
    active: true,
    startsAt: ago(1, 2),
    endsAt: ahead(20),
    members: ['prd_26', 'prd_43', 'prd_27', 'prd_19', 'prd_63'],
    seo: true,
    updatedAt: ago(1, 2),
    version: 4,
  },
  {
    id: 'col_25',
    name: 'Pongal and Sankranti 2027',
    slug: 'pongal-and-sankranti-2027',
    about: 'Harvest-festival picks for South and West India.',
    active: false,
    startsAt: ahead(37),
    endsAt: ahead(42),
    members: ['prd_57', 'prd_25'],
    updatedAt: ago(0, 22),
    version: 1,
  },
  {
    id: 'col_26',
    name: 'Clearance: Last Pieces',
    slug: 'clearance-last-pieces',
    about: 'Discounted pieces with only a few left.',
    active: true,
    rules: every(
      rule('stockStatus', 'IN', ['LOW_STOCK']),
      rule('compareAtPricePaise', 'GREATER_THAN', 0),
    ),
    seo: true,
    updatedAt: ago(8, 1),
    version: 2,
    evaluatedAt: EVALUATED,
  },
  {
    id: 'col_27',
    name: 'Spring 2027 Lookbook',
    slug: 'spring-2027-lookbook',
    about: null,
    active: false,
    rules: null,
    updatedAt: ago(0, 6, 45),
    version: 1,
  },
  {
    id: 'col_28',
    name: 'Navratri Edit 2025',
    slug: 'navratri-edit-2025',
    about: 'Last year’s festive edit.',
    active: false,
    startsAt: ago(440),
    endsAt: ago(430),
    members: [],
    updatedAt: ago(400),
    version: 6,
    deletedAt: ago(400),
  },
  {
    id: 'col_29',
    name: 'Wedding Season Bedroom',
    slug: 'wedding-season-bedroom',
    about: 'Beds, wardrobes and bedside tables for a new home.',
    active: true,
    endsAt: ahead(60),
    members: ['prd_7', 'prd_39', 'prd_55', 'prd_8', 'prd_56', 'prd_9', 'prd_25', 'prd_57'],
    seo: true,
    updatedAt: ago(6, 1),
    version: 9,
  },
];

function buildCollections(): {
  collections: CollectionDetail[];
  members: Map<string, string[]>;
  rules: Map<string, CollectionRules | null>;
} {
  const members = new Map<string, string[]>();
  const rules = new Map<string, CollectionRules | null>();
  const collections = COLLECTION_SEEDS.map((seed, position): CollectionDetail => {
    const automatic = seed.rules !== undefined;
    if (automatic) rules.set(seed.id, seed.rules ?? null);
    else members.set(seed.id, [...(seed.members ?? [])]);
    return {
      id: seed.id,
      slug: seed.slug,
      name: seed.name,
      type: automatic ? 'AUTOMATIC' : 'MANUAL',
      description: seed.about,
      isActive: seed.active,
      position,
      startsAt: seed.startsAt ?? null,
      endsAt: seed.endsAt ?? null,
      lastEvaluatedAt: automatic ? (seed.evaluatedAt ?? null) : null,
      evaluatedCount: null,
      updatedAt: seed.updatedAt,
      rulesJson: seed.rules ? JSON.stringify(seed.rules) : null,
      imageMediaId: seed.image ?? null,
      bannerMediaId: seed.banner ?? null,
      mobileBannerMediaId: null,
      seoTitle: seed.seo ? `${seed.name} | ClearWood` : null,
      seoDescription:
        seed.seo && seed.about ? `${seed.about} Free delivery and installation.` : null,
      version: seed.version,
      deletedAt: seed.deletedAt ?? null,
    };
  });
  return { collections, members, rules };
}

/* ------------------------------------------------------------- import jobs */

type JobSeed = readonly [
  entity: ImportEntity,
  status: ImportStatus,
  fileName: string,
  rows: number,
  errorRows: number,
  minutesAgo: number,
];

const HOUR = 60;
const DAY = 24 * HOUR;

/** Newest first: `imp_24` is the newest. */
const JOB_SEEDS: readonly JobSeed[] = [
  ['INVENTORY', 'PENDING', 'stock-count-whitefield-2026-12-07.csv', 640, 0, 1],
  ['PRODUCT', 'VALIDATING', 'winter-sofa-prices-december-2026.csv', 48, 0, 6],
  ['VARIANT', 'IMPORTING', 'kaveri-line-new-colours.csv', 36, 0, 25],
  ['PRODUCT', 'VALIDATED', 'republic-day-sale-2027-prices.csv', 112, 0, 100],
  ['VARIANT', 'FAILED_VALIDATION', 'variants-batch-12-from-jodhpur.csv', 87, 6, 4 * HOUR],
  ['PRICE_ADJUSTMENT', 'COMPLETED', 'christmas-hosting-price-rules.csv', 8, 0, DAY + 2 * HOUR],
  ['CATEGORY', 'COMPLETED', 'category-tree-cleanup-november.csv', 31, 0, 2 * DAY + 3 * HOUR],
  ['INVENTORY', 'FAILED', 'stock-count-jaipur-2026-11-30.csv', 512, 0, 7 * DAY - 4 * HOUR - 12],
  ['ATTRIBUTE_VALUE', 'COMPLETED', 'finish-swatches-2026.csv', 14, 0, 8 * DAY - 6 * HOUR + 15],
  ['PRODUCT', 'COMPLETED', 'products-batch-11.csv', 205, 0, 9 * DAY - 2 * HOUR],
  ['PRODUCT', 'CANCELLED', 'products-batch-11-first-try.csv', 205, 0, 9 * DAY + 2 * HOUR + 20],
  [
    'INVENTORY',
    'COMPLETED',
    'stock-count-banjara-hills-2026-11-25.csv',
    318,
    0,
    12 * DAY - 7 * HOUR,
  ],
  ['VARIANT', 'COMPLETED', 'dining-chair-colours-fixed.csv', 24, 0, 14 * DAY - 3 * HOUR - 40],
  ['VARIANT', 'FAILED_VALIDATION', 'dining-chair-colours.csv', 24, 2, 14 * DAY - 3 * HOUR],
  ['PRICE_ADJUSTMENT', 'COMPLETED', 'diwali-2026-price-rules.csv', 12, 0, 45 * DAY - 5 * HOUR - 25],
  ['PRODUCT', 'COMPLETED', 'products-batch-10.csv', 180, 0, 52 * DAY - HOUR - 5],
  ['CATEGORY', 'CANCELLED', 'new-category-tree-draft.csv', 40, 0, 60 * DAY - 6 * HOUR - 50],
  ['PRODUCT', 'COMPLETED', 'products-batch-9-fixed.csv', 160, 0, 75 * DAY - 2 * HOUR - 30],
  ['PRODUCT', 'FAILED_VALIDATION', 'products-batch-9.csv', 160, 4, 75 * DAY - HOUR],
  [
    'INVENTORY',
    'COMPLETED',
    'opening-stock-all-warehouses.csv',
    1_204,
    0,
    120 * DAY - 4 * HOUR - 45,
  ],
  ['ATTRIBUTE_VALUE', 'COMPLETED', 'upholstery-colours.csv', 7, 0, 150 * DAY - 30],
  ['PRODUCT', 'COMPLETED', 'products-batch-1-to-8.csv', 1_412, 0, 200 * DAY - 6 * HOUR],
  ['CATEGORY', 'COMPLETED', 'category-tree-initial.csv', 22, 0, 240 * DAY - 2 * HOUR - 10],
  ['VARIANT', 'COMPLETED', 'variants-initial.csv', 2_380, 0, 241 * DAY - 5 * HOUR],
];

const ROW_ERRORS: readonly ImportRowErrorDto[] = [
  {
    row: 4,
    column: 'sku',
    message: 'SKU CW-SOF-KAV-SHS-001-HNY-TEL already belongs to another variant.',
  },
  { row: 11, column: 'pricePaise', message: 'Expected a whole number of paise; got “44,999.00”.' },
  {
    row: 19,
    column: 'attribute:UPHOLSTERY_COLOUR',
    message:
      'Unknown value “Peacock Blue”. Use one of: Ivory, Peacock teal, Mustard, Charcoal, Terracotta, Sage, Indigo.',
  },
  { row: 27, column: 'productSku', message: 'No product has the SKU CW-SOF-KAV-SHS-010.' },
  { row: 33, column: null, message: 'The row has 14 columns; the header has 15.' },
  { row: 52, column: 'stockQty', message: 'Stock cannot be negative (−2).' },
];

function buildJobs(): ImportJobDto[] {
  return JOB_SEEDS.map(
    ([entity, status, fileName, totalRows, errorRows, minutes], index): ImportJobDto => {
      const waiting = status === 'PENDING';
      const running = status === 'VALIDATING' || status === 'IMPORTING';
      const processedRows = waiting ? 0 : running ? Math.floor(totalRows * 0.4) : totalRows;
      const failed = status === 'FAILED' || status === 'CANCELLED';
      const successRows = failed ? 0 : processedRows - errorRows;
      return {
        id: `imp_${JOB_SEEDS.length - index}`,
        entity,
        status,
        fileName,
        dryRun: ['PENDING', 'VALIDATING', 'VALIDATED', 'FAILED_VALIDATION', 'CANCELLED'].includes(
          status,
        ),
        totalRows,
        processedRows,
        successRows,
        errorRows,
        errors:
          status === 'FAILED'
            ? [
                {
                  row: 212,
                  column: null,
                  message:
                    'The import stopped at row 212 of 512: the database connection was lost. Nothing was written; upload the file again.',
                },
              ]
            : ROW_ERRORS.slice(0, errorRows),
        // import.service.ts: a finished run stores its three counts; nothing before that.
        summary: ['COMPLETED', 'VALIDATED', 'FAILED_VALIDATION'].includes(status)
          ? { total: processedRows, success: successRows, errors: errorRows }
          : null,
        startedAt: waiting ? null : ago(0, 0, minutes - 0.25),
        finishedAt:
          waiting || running ? null : ago(0, 0, Math.max(minutes - 0.5 - totalRows / 400, 0.1)),
        createdAt: ago(0, 0, minutes),
      };
    },
  );
}

const SETTINGS: AdminCatalogSettingsDto = {
  defaultPageSize: 24,
  maxPageSize: 96,
  showOutOfStock: true,
  newArrivalDays: 30,
  badges: {
    NEW_ARRIVAL: { label: 'New', color: '#2E7D32' },
    SALE: { label: 'Sale', color: '#C62828' },
    BEST_SELLER: { label: 'Bestseller', color: '#8B5A2B' },
    FEATURED: { label: 'Featured', color: null },
    MADE_TO_ORDER: { label: 'Made to order', color: '#455A64' },
    CUSTOMIZABLE: { label: 'Make it yours', color: null },
    IN_HOUSE: { label: 'Made in our workshop', color: '#6D4C41' },
  },
};

/* -------------------------------------------------------------------- world */

interface World {
  settings: AdminCatalogSettingsDto;
  groups: AttributeGroupRow[];
  attributes: AttributeRow[];
  links: Map<string, Link[]>;
  categories: AdminCategoryDto[];
  categoryRedirects: Map<string, SlugRedirectDto[]>;
  brands: BrandRow[];
  products: AdminProductDetailDto[];
  galleries: Map<string, ProductMediaItemDto[]>;
  productRedirects: Map<string, SlugRedirectDto[]>;
  ledgers: Map<string, InventoryLedgerEntryDto[]>;
  collections: CollectionDetail[];
  members: Map<string, string[]>;
  rules: Map<string, CollectionRules | null>;
  jobs: ImportJobDto[];
  /** Files uploaded during the test (the Media tab's uploads), by id. */
  uploads: Map<string, MediaAssetDto>;
  /** The next number of each id the writes make. */
  next: { product: number; collection: number; upload: number; item: number; redirect: number };
}

function buildWorld(): World {
  const attributes = buildAttributes();
  const categories = buildCategories();
  const built = [
    ...PRODUCTS.map((ref) => buildProduct(ref, Number(ref.id.slice(4)), attributes, null)),
    ...TRASHED.map(([ref, deletedAt], index) =>
      buildProduct(ref, 901 + index, attributes, deletedAt),
    ),
  ];
  const { collections, members, rules } = buildCollections();
  const world: World = {
    settings: structuredClone(SETTINGS),
    groups: GROUPS.map((group) => ({ ...group })),
    attributes,
    links: buildLinks(),
    categories,
    categoryRedirects: new Map(
      CATEGORY_REDIRECTS.map(([categoryId, fromSlug, hitCount, days], index) => {
        const target = findById(categories, categoryId);
        const redirect: SlugRedirectDto = {
          id: `red_cat_${index + 1}`,
          entityType: 'CATEGORY',
          fromSlug,
          toSlug: target?.path ?? fromSlug,
          entityId: categoryId,
          statusCode: 301,
          hitCount,
          createdAt: ago(days, 12),
        };
        return [categoryId, [redirect]];
      }),
    ),
    brands: buildBrands(),
    products: built.map((entry) => entry.product),
    galleries: new Map(built.map((entry) => [entry.product.id, entry.gallery])),
    productRedirects: new Map(built.map((entry) => [entry.product.id, entry.redirects])),
    ledgers: new Map(built.flatMap((entry) => entry.ledgers)),
    collections,
    members,
    rules,
    jobs: buildJobs(),
    uploads: new Map(),
    next: {
      product: 1 + Math.max(...PRODUCTS.map((ref) => Number(ref.id.slice(4)) || 0)),
      collection: 1 + Math.max(...COLLECTION_SEEDS.map((seed) => Number(seed.id.slice(4)) || 0)),
      upload: 1,
      item: 101,
      redirect: 101,
    },
  };
  for (const category of world.categories) {
    category.productCountCache = world.products.filter(
      (product) =>
        !product.deletedAt && product.categories.some((link) => link.categoryId === category.id),
    ).length;
    category.childCount = world.categories.filter(
      (child) => child.parentId === category.id && !child.deletedAt,
    ).length;
  }
  // The last publish attempt of the blocked draft was refused with what the gate says now.
  const refused = findById(world.products, BLOCKED_DRAFT);
  if (refused) refused.publishBlockers = gateFor(world, refused);
  return world;
}

function variantOf(
  world: World,
  id: string,
): { product: AdminProductDetailDto; variant: AdminVariantDto } | undefined {
  for (const product of world.products) {
    const variant = product.variants.find((row) => row.id === id);
    if (variant) return { product, variant };
  }
  return undefined;
}

/* ------------------------------------------------------- rules and the gate */

function numberTest(operator: Rule['operator'], actual: number, value: Rule['value']): boolean {
  const [low, high] = Array.isArray(value) ? value.map(Number) : [Number(value), Number(value)];
  switch (operator) {
    case 'EQUALS':
      return actual === low;
    case 'NOT_EQUALS':
      return actual !== low;
    case 'GREATER_THAN':
      return actual > (low ?? 0);
    case 'GREATER_OR_EQUAL':
      return actual >= (low ?? 0);
    case 'LESS_THAN':
      return actual < (low ?? 0);
    case 'LESS_OR_EQUAL':
      return actual <= (low ?? 0);
    case 'BETWEEN':
      return actual >= (low ?? 0) && actual <= (high ?? low ?? 0);
    default:
      return false;
  }
}

function setTest(
  operator: Rule['operator'],
  held: readonly string[],
  value: Rule['value'],
): boolean {
  const wanted = (Array.isArray(value) ? value : [value]).map(String);
  const hit = wanted.some((item) => held.includes(item));
  return operator === 'NOT_EQUALS' || operator === 'NOT_IN' ? !hit : hit;
}

function textTest(operator: Rule['operator'], actual: string, value: Rule['value']): boolean {
  const text = actual.toLowerCase();
  const wanted = String(Array.isArray(value) ? value[0] : value).toLowerCase();
  if (operator === 'STARTS_WITH') return text.startsWith(wanted);
  if (operator === 'EQUALS') return text === wanted;
  return text.includes(wanted);
}

function ruleHolds(world: World, product: AdminProductDetailDto, test: Rule): boolean {
  const { field, operator, value } = test;
  switch (field) {
    case 'categoryId':
      return setTest(
        operator,
        product.categories.map((link) => link.categoryId),
        value,
      );
    case 'categoryPath': {
      const paths = product.categories.flatMap((link) => {
        const category = findById(world.categories, link.categoryId);
        return category ? [category.path] : [];
      });
      return paths.some((path) => path === String(value) || path.startsWith(`${String(value)}/`));
    }
    case 'brandId':
      return setTest(operator, product.brandId ? [product.brandId] : [], value);
    case 'taxClassId':
      return setTest(operator, product.taxClassId ? [product.taxClassId] : [], value);
    case 'productType':
      return setTest(operator, [product.productType], value);
    case 'stockStatus':
      return setTest(operator, [productStock(product)], value);
    case 'attributeValueId':
      return setTest(
        operator,
        [
          ...product.attributeValues.flatMap((entry) =>
            entry.attributeValueId ? [entry.attributeValueId] : [],
          ),
          ...product.variants.flatMap((variant) =>
            variant.attributeValues.map((entry) => entry.attributeValueId),
          ),
        ],
        value,
      );
    case 'basePricePaise':
      return numberTest(operator, product.basePricePaise, value);
    case 'compareAtPricePaise':
      return numberTest(operator, product.compareAtPricePaise ?? 0, value);
    case 'searchKeywords':
    case 'tags':
      return textTest(operator, product.searchKeywords ?? '', value);
    case 'isFeatured':
      return product.isFeatured === value;
    case 'isNewArrival':
      return product.isNewArrival === value;
    case 'isBestSeller':
      return product.isBestSeller === value;
    case 'isSpecialCollection':
      return product.isSpecialCollection === value;
    case 'isMadeToOrder':
      return product.isMadeToOrder === value;
    default:
      return false;
  }
}

function matchesRules(
  world: World,
  product: AdminProductDetailDto,
  rules: CollectionRules,
): boolean {
  const groupHolds = (group: CollectionRules['groups'][number]) =>
    group.match === 'ANY'
      ? group.rules.some((test) => ruleHolds(world, product, test))
      : group.rules.every((test) => ruleHolds(world, product, test));
  return rules.match === 'ANY' ? rules.groups.some(groupHolds) : rules.groups.every(groupHolds);
}

/** The live products a rule set matches, in name order, at most `limit` of them. */
function liveMatches(world: World, rules: CollectionRules): AdminProductDetailDto[] {
  const matched = world.products
    .filter((product) => !product.deletedAt && product.publication === 'LIVE')
    .filter((product) => matchesRules(world, product, rules))
    .sort((a, b) => a.name.localeCompare(b.name, 'en-IN'));
  return rules.limit ? matched.slice(0, rules.limit) : matched;
}

/** A collection's products in its own order: chosen by hand, or the live products its rules match. */
function memberIds(world: World, collection: CollectionDetail): string[] {
  if (collection.type === 'MANUAL') return world.members.get(collection.id) ?? [];
  const rules = world.rules.get(collection.id);
  return rules ? liveMatches(world, rules).map((product) => product.id) : [];
}

function collectionView(world: World, collection: CollectionDetail): CollectionDetail {
  return { ...collection, evaluatedCount: memberIds(world, collection).length };
}

function resolvedAttributes(world: World, categoryId: string): ResolvedCategoryAttributeDto[] {
  const found = new Map<string, ResolvedCategoryAttributeDto>();
  for (const category of ancestorsOf(world.categories, categoryId)) {
    for (const link of world.links.get(category.id) ?? []) {
      const attribute = findById(world.attributes, link.attributeId);
      if (!attribute?.isActive) continue;
      const group = attribute.groupId ? findById(world.groups, attribute.groupId) : undefined;
      found.set(attribute.id, {
        id: attribute.id,
        code: attribute.code,
        name: attribute.name,
        groupCode: group?.code ?? null,
        groupName: group?.name ?? null,
        inputType: isAttributeInput(attribute.inputType) ? attribute.inputType : 'TEXT',
        dataType: isAttributeDataType(attribute.dataType) ? attribute.dataType : 'STRING',
        unit: attribute.unit,
        isVariantDefining: attribute.isVariantDefining,
        isFilterable: attribute.isFilterable,
        isSearchable: attribute.isSearchable,
        isRequired: attribute.isRequired,
        isComparable: attribute.isComparable,
        showInSwatch: attribute.showInSwatch,
        position: attribute.position,
        helpText: attribute.helpText,
        values: attribute.values
          .filter((value) => value.isActive)
          .map((value) => ({
            id: value.id,
            code: value.code,
            label: value.label,
            position: value.position,
            colorHex: value.colorHex,
            swatchMediaId: value.swatchMediaId,
            numericValue: value.numericValue,
          })),
        inheritedFrom: category.slug,
        isRequiredForCategory: link.isRequired,
        isVariantDefiningForCategory: link.isVariantDefining,
        isFilterableForCategory: link.isFilterable,
      });
    }
  }
  return [...found.values()];
}

/** The publish gate as `GET …/publish-blockers` evaluates it now; one blocker per code. */
function gateFor(world: World, product: AdminProductDetailDto): PublishBlockerDto[] {
  const out: PublishBlockerDto[] = [];
  const primary = product.categories.find((link) => link.isPrimary);
  const category = primary ? findById(world.categories, primary.categoryId) : undefined;
  if (!primary) {
    out.push({
      code: 'NO_PRIMARY_CATEGORY',
      message: 'Choose a primary category.',
      field: 'categories',
    });
  } else if (!category?.isActive || category.deletedAt) {
    out.push({
      code: 'PRIMARY_CATEGORY_UNAVAILABLE',
      message: `The primary category ${category?.name ?? ''} is inactive; choose another or activate it.`,
      field: 'categories',
    });
  }
  if (product.basePricePaise <= 0) {
    out.push({
      code: 'INVALID_PRICE',
      message: 'Set a base price above ₹0.',
      field: 'basePricePaise',
    });
  }
  if (!product.taxClassId) {
    out.push({
      code: 'NO_TAX_CLASS',
      message: 'Choose a tax class so GST can be charged at checkout.',
      field: 'taxClassId',
    });
  }
  const brand = product.brandId ? findById(world.brands, product.brandId) : undefined;
  if (brand && !brand.isActive) {
    out.push({
      code: 'BRAND_INACTIVE',
      message: `The brand ${brand.name} is inactive.`,
      field: 'brandId',
    });
  }
  if (!product.variants.some((variant) => variant.isActive)) {
    out.push({
      code: 'NO_ACTIVE_VARIANT',
      message: 'Add at least one active variant with its SKU and stock.',
      field: 'variants',
    });
  }
  const gallery = world.galleries.get(product.id) ?? [];
  if (
    !gallery.some(
      (item) => item.role === 'PRIMARY' && item.media.status === 'READY' && !item.media.deletedAt,
    )
  ) {
    out.push({
      code: 'NO_PRIMARY_MEDIA',
      message: 'Add a primary image: it is the picture on product cards and in search.',
      field: 'media',
    });
  }
  const waiting = gallery.filter((item) => item.media.status !== 'READY' || item.media.deletedAt);
  if (waiting.length > 0) {
    out.push({
      code: 'MEDIA_NOT_READY',
      message: `${waiting.length === 1 ? 'One image is' : `${waiting.length} images are`} still processing or in the trash.`,
      field: 'media',
      details: { mediaIds: waiting.map((item) => item.mediaId) },
    });
  }
  if (category) {
    const resolved = resolvedAttributes(world, category.id);
    const allowed = new Set(resolved.map((attribute) => attribute.id));
    const held = new Set(product.attributeValues.map((entry) => entry.attributeId));
    const foreign = [...held].filter((id) => !allowed.has(id));
    const missing = resolved.filter(
      (attribute) => attribute.isRequiredForCategory && !held.has(attribute.id),
    );
    if (foreign.length > 0 || missing.length > 0) {
      const nameOf = (id: string) => findById(world.attributes, id)?.name ?? id;
      const parts = [
        ...(missing.length > 0
          ? [
              `${listOf(missing.map((attribute) => attribute.name))} ${missing.length === 1 ? 'is' : 'are'} required for ${category.name}`,
            ]
          : []),
        ...(foreign.length > 0
          ? [
              `${listOf(foreign.map(nameOf))} ${foreign.length === 1 ? 'is not a specification' : 'are not specifications'} of ${category.name}`,
            ]
          : []),
      ];
      out.push({
        code: 'INVALID_CATEGORY_ATTRIBUTES',
        message: `Specifications: ${parts.join('; ')}.`,
        field: 'attributeValues',
        details: { attributeIds: [...foreign, ...missing.map((attribute) => attribute.id)] },
      });
    }
  }
  return out;
}

function deleteImpact(
  world: World,
  category: AdminCategoryDto,
  strategy: DeleteStrategy,
): CategoryDeleteImpactDto {
  const below = [...descendantsOf(world.categories, category.id)].filter(
    (id) => id !== category.id,
  );
  const live = below.flatMap((id) => {
    const row = findById(world.categories, id);
    return row && !row.deletedAt ? [row] : [];
  });
  const directChildren = live.filter((row) => row.parentId === category.id).length;
  const descendantProducts = sum(live.map((row) => row.productCountCache));
  const blocked =
    (strategy === 'BLOCK' && (directChildren > 0 || category.productCountCache > 0)) ||
    (strategy === 'SOFT' && directChildren > 0);
  return {
    categoryId: category.id,
    strategy,
    directChildren,
    descendants: live.length,
    directProducts: category.productCountCache,
    descendantProducts,
    blocked,
    blockReason: blocked
      ? `${category.name} still has ${directChildren} subcategories and ${category.productCountCache} products. Move them first or choose another way to delete.`
      : null,
  };
}

/* ------------------------------------------------------------ path resolver */

function resolvePath(world: World, raw: string): ResolveResultDto {
  const clean = (raw.split(/[?#]/, 1)[0] ?? '').replace(/^\/+|\/+$/g, '');
  const path = `/${clean}`;
  const [first, second, ...rest] = clean.split('/');
  const answer = (
    type: ResolveResultDto['type'],
    entity: ResolveResultDto['entity'],
    redirectTo: string | null = null,
    statusCode: number | null = 200,
  ): ResolveResultDto => ({ type, path, entity, redirectTo, statusCode });
  if (first === 'products' && second && rest.length === 0) {
    const product = world.products.find(
      (row) =>
        row.slug === second &&
        !row.deletedAt &&
        row.publication === 'LIVE' &&
        row.visibility !== 'HIDDEN',
    );
    if (product) {
      return answer('PRODUCT', {
        id: product.id,
        slug: product.slug,
        name: product.name,
        type: 'PRODUCT',
      });
    }
    for (const [productId, redirects] of world.productRedirects) {
      const redirect = redirects.find((row) => row.fromSlug === second);
      const target = redirect ? findById(world.products, productId) : undefined;
      if (redirect && target) {
        return answer(
          'REDIRECT',
          { id: target.id, slug: target.slug, name: target.name, type: 'PRODUCT' },
          `/products/${target.slug}`,
          redirect.statusCode,
        );
      }
    }
  } else if (first === 'collections' && second && rest.length === 0) {
    const collection = world.collections.find(
      (row) => row.slug === second && row.isActive && !row.deletedAt,
    );
    if (collection) {
      return answer('COLLECTION', {
        id: collection.id,
        slug: collection.slug,
        name: collection.name,
        type: 'COLLECTION',
      });
    }
  } else {
    const category = world.categories.find(
      (row) => row.path === clean && row.isActive && !row.deletedAt,
    );
    if (category) {
      return answer('CATEGORY', {
        id: category.id,
        slug: category.slug,
        name: category.name,
        type: 'CATEGORY',
      });
    }
    for (const [categoryId, redirects] of world.categoryRedirects) {
      const redirect = redirects.find((row) => row.fromSlug === clean);
      const target = redirect ? findById(world.categories, categoryId) : undefined;
      if (redirect && target) {
        return answer(
          'REDIRECT',
          { id: target.id, slug: target.slug, name: target.name, type: 'CATEGORY' },
          `/${target.path}`,
          redirect.statusCode,
        );
      }
    }
  }
  return answer('NOT_FOUND', null, null, 404);
}

/* ---------------------------------------------------------------- the reads */

function listProducts(world: World, call: ServeCall): FakeReply {
  const query = call.url.searchParams;
  const includeDeleted = flag(query.get('includeDeleted') ?? '');
  const rows = inOrder(
    world.products.filter((product) => includeDeleted || !product.deletedAt),
    call,
    {
      updatedAt: (product) => product.updatedAt,
      createdAt: (product) => product.createdAt,
      name: (product) => product.name,
      sku: (product) => product.sku,
      basePricePaise: (product) => product.basePricePaise,
      completenessScore: (product) => product.completenessScore,
    },
    'updatedAt',
    (product) => product.id,
  );
  const matched = narrow(rows, call.url, {
    search: (product) => [product.name, product.sku, product.slug],
    filters: {
      status: (product, value) => product.status === value,
      publication: (product, value) => product.publication === value,
      stock: (product, value) => productStock(product) === value,
      hasMedia: (product, value) => product.mediaCount > 0 === flag(value),
      completenessMax: (product, value) => product.completenessScore <= Number(value),
      categoryId: (product, value) => {
        const ids = descendantsOf(world.categories, value);
        return product.categories.some((link) => ids.has(link.categoryId));
      },
      collectionId: (product, value) => {
        const collection = findById(world.collections, value);
        return collection ? memberIds(world, collection).includes(product.id) : false;
      },
      brandId: (product, value) => product.brandId === value,
      visibility: (product, value) => product.visibility === value,
      productType: (product, value) => product.productType === value,
      madeToOrder: (product, value) => product.isMadeToOrder === flag(value),
      customizable: (product, value) => product.allowCustomization === flag(value),
      isFeatured: (product, value) => product.isFeatured === flag(value),
      isNewArrival: (product, value) => product.isNewArrival === flag(value),
      isSpecialCollection: (product, value) => product.isSpecialCollection === flag(value),
    },
  });
  return paginate(matched.map(summaryOf), call);
}

function lowStockRows(world: World, includeBackorder: boolean): LowStockItemDto[] {
  return world.products
    .filter(
      (product) => !product.deletedAt && !product.isMadeToOrder && product.status !== 'ARCHIVED',
    )
    .flatMap((product) =>
      product.variants
        .filter(
          (variant) =>
            variant.isActive &&
            variant.availableQty <= variant.lowStockThreshold &&
            (includeBackorder || !variant.allowBackorder),
        )
        .map((variant): LowStockItemDto => ({
          variantId: variant.id,
          sku: variant.sku,
          stockQty: variant.stockQty,
          reservedQty: variant.reservedQty,
          availableQty: variant.availableQty,
          stockStatus: variant.stockStatus,
          lowStockThreshold: variant.lowStockThreshold,
          allowBackorder: variant.allowBackorder,
          productId: product.id,
          productName: product.name,
          variantName: variant.name,
        })),
    )
    .sort(
      (a, b) =>
        a.availableQty - b.availableQty ||
        a.productName.localeCompare(b.productName, 'en-IN') ||
        a.sku.localeCompare(b.sku),
    );
}

function snapshotOf(variant: AdminVariantDto): InventorySnapshotDto {
  return {
    variantId: variant.id,
    sku: variant.sku,
    stockQty: variant.stockQty,
    reservedQty: variant.reservedQty,
    availableQty: variant.availableQty,
    stockStatus: variant.stockStatus,
    lowStockThreshold: variant.lowStockThreshold,
    allowBackorder: variant.allowBackorder,
  };
}

function categoryProducts(world: World, categoryId: string): AdminCategoryProductDto[] {
  return world.products
    .filter(
      (product) =>
        !product.deletedAt && product.categories.some((link) => link.categoryId === categoryId),
    )
    .map((product, position): AdminCategoryProductDto => ({
      productId: product.id,
      sku: product.sku,
      name: product.name,
      slug: product.slug,
      status: product.status,
      visibility: product.visibility,
      publication: product.publication,
      isPrimary: product.categories.some(
        (link) => link.categoryId === categoryId && link.isPrimary,
      ),
      position,
    }));
}

/**
 * A category's own attribute links as the API sends them (U6): the link row with its id, category
 * and stamps, and the whole attribute row (without its values).
 */
function ownLinks(world: World, categoryId: string) {
  return (world.links.get(categoryId) ?? []).flatMap((link) => {
    const attribute = findById(world.attributes, link.attributeId);
    if (!attribute) return [];
    const { values: _values, ...row } = attribute;
    return [
      {
        id: `cal_${categoryId}_${link.attributeId}`,
        categoryId,
        ...link,
        ...recorded({}, ['createdAt', 'updatedAt']),
        attribute: recorded(row, ['createdAt', 'updatedAt', 'deletedAt']),
      },
    ];
  });
}

function membersOf(world: World, collection: CollectionDetail): AdminCollectionProductDto[] {
  return memberIds(world, collection).flatMap((id, position): AdminCollectionProductDto[] => {
    const product = findById(world.products, id);
    if (!product) return [];
    return [
      {
        productId: product.id,
        sku: product.sku,
        name: product.name,
        slug: product.slug,
        status: product.status,
        visibility: product.visibility,
        publication: product.publication,
        position,
      },
    ];
  });
}

/** The storefront's gallery for a live product: general images plus those of the chosen option. */
function publicGallery(world: World, slug: string, url: URL): FakeReply {
  const product = world.products.find(
    (row) =>
      row.slug === slug &&
      !row.deletedAt &&
      row.publication === 'LIVE' &&
      row.visibility !== 'HIDDEN',
  );
  if (!product) return notFound('Product');
  const variantId = url.searchParams.get('variantId');
  const device = url.searchParams.get('device');
  const variant = product.variants.find((row) => row.id === variantId);
  const values = new Set([
    ...(variant?.attributeValues.map((entry) => entry.attributeValueId) ?? []),
    ...(url.searchParams.get('attributeValueId') ? [url.searchParams.get('attributeValueId')] : []),
  ]);
  const items = (world.galleries.get(product.id) ?? [])
    .filter((item) => item.media.status === 'READY' && !item.media.deletedAt)
    .filter((item) => item.deviceTarget === 'ALL' || item.deviceTarget === device)
    .filter(
      (item) =>
        (!item.variantId && !item.attributeValueId) ||
        (item.variantId !== null && item.variantId === variantId) ||
        (item.attributeValueId !== null && values.has(item.attributeValueId)),
    );
  const data: ProductGalleryDto = {
    productId: product.id,
    slug: product.slug,
    items: items.map((item, position): GalleryItemDto => ({
      mediaId: item.mediaId,
      productMediaId: item.id,
      role: item.role,
      position,
      alt: item.altText ?? item.media.altText,
      width: item.media.width,
      height: item.media.height,
      focalPoint: item.media.focalPoint,
      blurhash: item.media.blurhash,
      lqip: item.media.lqipDataUri,
      url: item.media.url,
      deviceTarget: item.deviceTarget,
      attributeValueId: item.attributeValueId,
      variantId: item.variantId,
      sources: item.media.variants.map((source) => ({
        label: source.label,
        format: source.format,
        url: source.url,
        width: source.width,
        height: source.height,
      })),
    })),
  };
  return { data };
}

/* --------------------------------------------------------------- the writes */

/** The fixture clock's "now": every write is stamped with it. */
const justNow = () => ago(0);
/** The signed-in admin of every fake session (fake-api's `me`). */
const ACTOR = 'adm_1';
/** The media config's `minProductImageDimension` (system world): shortest side of a product image. */
const MIN_PRODUCT_IMAGE = 1000;

interface Problem {
  path: readonly (string | number)[];
  code: string;
  message: string;
}

/** 422 VALIDATION_ERROR, its details listed the way the API's validate middleware lists them. */
function invalid(problems: readonly Problem[]): FakeReply {
  return {
    status: 422,
    error: {
      code: 'VALIDATION_ERROR',
      message: 'Request validation failed',
      details: problems.map((problem) => ({
        location: 'body',
        path: problem.path.join('.'),
        code: problem.code,
        message: problem.message,
      })),
    },
  };
}

const custom = (path: Problem['path'], message: string): Problem => ({
  path,
  code: 'custom',
  message,
});

function refuse(status: number, code: string, message: string, details?: unknown): FakeReply {
  return { status, error: { code, message, ...(details === undefined ? {} : { details }) } };
}

/** Optimistic locking: the version the screen loaded is no longer the stored one. */
const stale = (what: string, yours: number, current: number): FakeReply =>
  refuse(409, 'STALE_RESOURCE', `${what} was modified by someone else`, {
    yourVersion: yours,
    currentVersion: current,
  });

const inTrash = (name: string): FakeReply =>
  refuse(409, 'CONFLICT', `${name} is in the trash. Restore it before changing it.`);

const isoOf = (date: Date | null | undefined): string | null => (date ? date.toISOString() : null);

function distinct<T>(values: readonly T[]): T[] {
  return [...new Set(values)];
}

/** "A", "A and B", "A, B and C". */
function listOf(names: readonly string[]): string {
  return names.length < 2
    ? (names[0] ?? '')
    : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/** Sets every field `changes` carries; a field left out (undefined) keeps its value. */
function assignDefined<T extends object>(
  target: T,
  changes: { [K in keyof T]?: T[K] | undefined },
): void {
  for (const key of Object.keys(changes) as (keyof T)[]) {
    const value = changes[key];
    if (value !== undefined) target[key] = value;
  }
}

/** A URL slug made from a name, the way the API makes one when none is given. */
function slugify(text: string): string {
  const slug = text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 150)
    .replace(/-+$/, '');
  return slug || 'untitled';
}

/** `base`, else `base-2`, `base-3`…: the first one nobody holds. */
function freeSlug(base: string, taken: (slug: string) => boolean): string {
  let slug = base;
  for (let n = 2; taken(slug); n += 1) slug = `${base}-${n}`;
  return slug;
}

const sameSku = (a: string, b: string) => a.trim().toUpperCase() === b.trim().toUpperCase();

/**
 * Who already holds a SKU: another product, or a variant. A product's own variants may share its
 * SKU (the default variant does), so `{ productId }` skips them; `{ productId, variantId }` checks
 * them all but that one (pass '' when creating).
 */
function skuHolder(
  world: World,
  sku: string,
  except: { productId?: string; variantId?: string } = {},
): string | null {
  for (const product of world.products) {
    if (product.id !== except.productId && sameSku(product.sku, sku)) return product.name;
    if (product.id === except.productId && except.variantId === undefined) continue;
    for (const variant of product.variants) {
      if (variant.id !== except.variantId && sameSku(variant.sku, sku)) {
        return variant.name ? `${product.name} (${variant.name})` : product.name;
      }
    }
  }
  return null;
}

/** A slug is taken by another product, or still forwards to one (an old address). */
function productSlugTaken(world: World, slug: string, except?: string): boolean {
  return (
    world.products.some((product) => product.id !== except && product.slug === slug) ||
    [...world.productRedirects.values()].some((list) =>
      list.some((redirect) => redirect.entityId !== except && redirect.fromSlug === slug),
    )
  );
}

const collectionSlugTaken = (world: World, slug: string, except?: string) =>
  world.collections.some((row) => row.id !== except && row.slug === slug);

/** Categories a product is put in: each must exist, and a service line cannot hold products. */
function refuseCategories(world: World, ids: readonly string[]): FakeReply | null {
  for (const id of ids) {
    const category = findById(world.categories, id);
    if (!category || category.deletedAt) return notFound('Category');
    if (category.kind === 'SERVICE') {
      return refuse(
        422,
        'CATEGORY_NOT_PURCHASABLE',
        `${category.name} is a service category: customers send an enquiry there, so it cannot hold products.`,
        { categoryId: category.id },
      );
    }
  }
  return null;
}

function recountCategories(world: World): void {
  for (const category of world.categories) {
    category.productCountCache = world.products.filter(
      (product) =>
        !product.deletedAt && product.categories.some((link) => link.categoryId === category.id),
    ).length;
  }
}

const thumbnailOf = (media: MediaAssetDto): string =>
  media.variants.find((rendition) => rendition.label === 'THUMB' && rendition.format === 'WEBP')
    ?.url ?? media.url;

/** A gallery item as the product detail lists it. */
function mediaEntryOf(item: ProductMediaItemDto): AdminProductDetailDto['media'][number] {
  return {
    id: item.id,
    mediaId: item.mediaId,
    role: item.role,
    position: item.position,
    deviceTarget: item.deviceTarget,
    attributeValueId: item.attributeValueId,
    variantId: item.variantId,
    url: item.media.url,
    status: item.media.status,
    kind: item.media.kind,
  };
}

/**
 * UX-54 (BC-56): the distinct live products a category's storefront listing shows, its live
 * subcategories included; 0 for a category not on the storefront.
 */
function listingCountOf(world: World, root: World['categories'][number]): number {
  if (root.deletedAt || !root.isActive) return 0;
  const branch = new Set([root.id]);
  for (let grew = true; grew;) {
    grew = false;
    for (const child of world.categories) {
      if (child.deletedAt || !child.isActive || branch.has(child.id)) continue;
      if (child.parentId && branch.has(child.parentId)) {
        branch.add(child.id);
        grew = true;
      }
    }
  }
  return world.products.filter(
    (product) =>
      !product.deletedAt &&
      product.status === 'ACTIVE' &&
      product.categories.some((link) => branch.has(link.categoryId)),
  ).length;
}

/** What the detail derives from its parts (gallery, variants, categories), after a write. */
function settleProduct(world: World, product: AdminProductDetailDto): void {
  const gallery = (world.galleries.get(product.id) ?? []).sort((a, b) => a.position - b.position);
  gallery.forEach((item, position) => {
    item.position = position;
  });
  const primary = gallery.find(
    (item) => item.role === 'PRIMARY' && item.media.status === 'READY' && !item.media.deletedAt,
  );
  product.media = gallery.map(mediaEntryOf);
  product.mediaCount = gallery.length;
  product.thumbnailUrl = primary ? thumbnailOf(primary.media) : null;
  for (const variant of product.variants) {
    variant.availableQty = variant.stockQty - variant.reservedQty;
    variant.stockStatus = stockStatusOf(variant, product.isMadeToOrder);
  }
  product.variantCount = product.variants.length;
  product.totalStock = sum(product.variants.map((variant) => variant.stockQty));
  product.primaryCategoryId = product.categories.find((link) => link.isPrimary)?.categoryId ?? null;
  product.completeness = completenessOf(product);
  product.completenessScore = product.completeness.score;
}

/** A changed slug: the old address forwards to the new one once customers could have used it. */
function moveAddress(world: World, product: AdminProductDetailDto, from: string): void {
  const list = (world.productRedirects.get(product.id) ?? []).filter(
    (redirect) => redirect.fromSlug !== product.slug,
  );
  for (const redirect of list) redirect.toSlug = product.slug;
  if (product.lastPublishedAt !== null) {
    list.unshift({
      id: `red_${product.id.slice(4)}_${world.next.redirect++}`,
      entityType: 'PRODUCT',
      fromSlug: from,
      toSlug: product.slug,
      entityId: product.id,
      statusCode: 301,
      hitCount: 0,
      createdAt: justNow(),
    });
  }
  world.productRedirects.set(product.id, list);
}

/* ----------------------------------------------------- the writes: products */

/** `POST /admin/catalog/products`: a draft with the essentials; the rest is added in the editor. */
function createProduct(world: World, body: unknown): FakeReply {
  const parsed = productCreateSchema.safeParse(body);
  if (!parsed.success) return invalid(parsed.error.issues);
  const input = parsed.data;
  const holder = skuHolder(world, input.sku);
  if (holder) {
    return refuse(409, 'CONFLICT', `SKU ${input.sku} is already used by ${holder}.`, {
      field: 'sku',
    });
  }
  if (input.slug && productSlugTaken(world, input.slug)) {
    return refuse(
      409,
      'CONFLICT',
      `The URL slug ${input.slug} is already used by another product.`,
      {
        field: 'slug',
      },
    );
  }
  const categoryIds = distinct([
    ...(input.primaryCategoryId ? [input.primaryCategoryId] : []),
    ...(input.categoryIds ?? []),
  ]);
  const refused = refuseCategories(world, categoryIds);
  if (refused) return refused;
  if (input.brandId && !findById(world.brands, input.brandId)) return notFound('Brand');
  const id = `prd_${world.next.product++}`;
  const stamp = justNow();
  const product: AdminProductDetailDto = {
    id,
    sku: input.sku,
    slug: input.slug ?? freeSlug(slugify(input.name), (slug) => productSlugTaken(world, slug)),
    name: input.name,
    status: 'DRAFT',
    productType: input.productType,
    visibility: input.visibility,
    brandId: input.brandId ?? null,
    taxClassId: input.taxClassId ?? null,
    basePricePaise: input.basePricePaise,
    completenessScore: 0,
    variantCount: 0,
    mediaCount: 0,
    totalStock: 0,
    primaryCategoryId: categoryIds[0] ?? null,
    publishedAt: null,
    lastPublishedAt: null,
    publication: 'DRAFT',
    isFeatured: input.isFeatured,
    isNewArrival: input.isNewArrival,
    allowCustomization: input.allowCustomization,
    thumbnailUrl: null,
    createdAt: stamp,
    version: 1,
    updatedAt: stamp,
    deletedAt: null,
    subtitle: input.subtitle ?? null,
    shortDescription: input.shortDescription ?? null,
    description: input.description ?? null,
    compareAtPricePaise: input.compareAtPricePaise ?? null,
    costPricePaise: input.costPricePaise ?? null,
    isMadeToOrder: input.isMadeToOrder || input.productType === 'MADE_TO_ORDER',
    leadTimeDays: input.leadTimeDays ?? null,
    manufacturedInHouse: input.manufacturedInHouse,
    manufacturingNote: input.manufacturingNote ?? null,
    warrantyMonths: input.warrantyMonths ?? null,
    careInstructions: input.careInstructions ?? null,
    assemblyRequired: input.assemblyRequired,
    weightGrams: input.weightGrams ?? null,
    lengthMm: input.lengthMm ?? null,
    widthMm: input.widthMm ?? null,
    heightMm: input.heightMm ?? null,
    seatHeightMm: input.seatHeightMm ?? null,
    featuredUntil: isoOf(input.featuredUntil),
    isSpecialCollection: input.isSpecialCollection,
    isBestSeller: input.isBestSeller,
    badgeText: input.badgeText ?? null,
    badgeColor: input.badgeColor ?? null,
    minOrderQty: input.minOrderQty,
    maxOrderQty: input.maxOrderQty ?? null,
    seoTitle: input.seoTitle ?? null,
    seoDescription: input.seoDescription ?? null,
    seoKeywords: input.seoKeywords ?? null,
    searchKeywords: input.searchKeywords ?? null,
    categories: categoryIds.map((categoryId, position) => ({
      categoryId,
      isPrimary: position === 0,
      position,
    })),
    attributeValues: [],
    variants: [],
    media: [],
    relations: [],
    priceAdjustmentIds: priceAdjustmentIdsFor(id),
    completeness: { score: 0, factors: [] },
    publishBlockers: [],
  };
  world.products.push(product);
  world.galleries.set(id, []);
  world.productRedirects.set(id, []);
  settleProduct(world, product);
  recountCategories(world);
  return { status: 201, data: product };
}

/**
 * `PATCH /admin/catalog/products/{id}` (General, Pricing, SEO…): only the fields sent change, on
 * the version the screen loaded (else 409 STALE_RESOURCE). A new SKU or slug must be free; a new
 * slug leaves the old address forwarding once the product has been live.
 */
function updateProduct(world: World, id: string, body: unknown): FakeReply {
  const product = findById(world.products, id);
  if (!product) return notFound('Product');
  if (product.deletedAt) return inTrash(product.name);
  const parsed = productUpdateSchema.safeParse(body);
  if (!parsed.success) return invalid(parsed.error.issues);
  const { version, featuredUntil, position: _position, ...changes } = parsed.data;
  if (version !== product.version) return stale('Product', version, product.version);
  if (changes.sku !== undefined && !sameSku(changes.sku, product.sku)) {
    const holder = skuHolder(world, changes.sku, { productId: product.id });
    if (holder) {
      return refuse(409, 'CONFLICT', `SKU ${changes.sku} is already used by ${holder}.`, {
        field: 'sku',
      });
    }
  }
  const previousSlug = product.slug;
  if (
    changes.slug !== undefined &&
    changes.slug !== previousSlug &&
    productSlugTaken(world, changes.slug, product.id)
  ) {
    return refuse(
      409,
      'CONFLICT',
      `The URL slug ${changes.slug} is already used by another product.`,
      { field: 'slug' },
    );
  }
  if (changes.brandId && !findById(world.brands, changes.brandId)) return notFound('Brand');
  assignDefined(product, changes);
  if (featuredUntil !== undefined) product.featuredUntil = isoOf(featuredUntil);
  if (product.slug !== previousSlug) moveAddress(world, product, previousSlug);
  product.version += 1;
  product.updatedAt = justNow();
  settleProduct(world, product);
  return { data: product };
}

/** `PUT …/categories`: the primary category first, then the other listings. */
function setProductCategories(world: World, id: string, body: unknown): FakeReply {
  const product = findById(world.products, id);
  if (!product) return notFound('Product');
  if (product.deletedAt) return inTrash(product.name);
  const parsed = productCategoriesSchema.safeParse(body);
  if (!parsed.success) return invalid(parsed.error.issues);
  const ids = distinct([parsed.data.primaryCategoryId, ...parsed.data.categoryIds]);
  const refused = refuseCategories(world, ids);
  if (refused) return refused;
  product.categories = ids.map((categoryId, position) => ({
    categoryId,
    isPrimary: position === 0,
    position,
  }));
  product.version += 1;
  product.updatedAt = justNow();
  settleProduct(world, product);
  recountCategories(world);
  return { data: product };
}

type ValueField = 'attributeValueId' | 'valueText' | 'valueNumber' | 'valueBoolean';

const VALUE_FIELDS: readonly ValueField[] = [
  'attributeValueId',
  'valueText',
  'valueNumber',
  'valueBoolean',
];

const VALUE_WORDS: Record<ValueField, string> = {
  attributeValueId: 'one of its values',
  valueText: 'text',
  valueNumber: 'a whole number',
  valueBoolean: 'yes or no',
};

/** The value field each kind of attribute input takes. */
function valueFieldOf(inputType: string): ValueField {
  switch (inputType) {
    case 'SELECT':
    case 'MULTISELECT':
    case 'SWATCH_COLOR':
    case 'SWATCH_IMAGE':
      return 'attributeValueId';
    case 'NUMBER':
      return 'valueNumber';
    case 'BOOLEAN':
      return 'valueBoolean';
    default:
      return 'valueText';
  }
}

interface SpecInput {
  attributeId: string;
  attributeValueId?: string | null;
  valueText?: string | null;
  valueNumber?: number | null;
  valueBoolean?: boolean | null;
}

const sameSpec = (held: AttributeEntry, entry: SpecInput) =>
  held.attributeId === entry.attributeId &&
  held.attributeValueId === (entry.attributeValueId ?? null) &&
  held.valueText === (entry.valueText ?? null) &&
  held.valueNumber === (entry.valueNumber ?? null) &&
  held.valueBoolean === (entry.valueBoolean ?? null);

/**
 * `PUT …/attribute-values` (Specifications): the whole set. Each value must fit its attribute; a
 * new value for an attribute the primary category does not resolve (its links and its parents')
 * is refused with 422 INVALID_CATEGORY_ATTRIBUTES, while a value the product already holds is
 * kept (backend 524633b) and only blocks publishing. Leaving a required one out is allowed:
 * publishing checks that.
 */
function setSpecifications(world: World, id: string, body: unknown): FakeReply {
  const product = findById(world.products, id);
  if (!product) return notFound('Product');
  if (product.deletedAt) return inTrash(product.name);
  const parsed = productAttributeValuesSchema.safeParse(body);
  if (!parsed.success) return invalid(parsed.error.issues);
  const entries = parsed.data.values;
  const primary = product.categories.find((link) => link.isPrimary);
  const allowed = new Set(
    primary ? resolvedAttributes(world, primary.categoryId).map((row) => row.id) : [],
  );
  const problems: Problem[] = [];
  const foreign: string[] = [];
  entries.forEach((entry, index) => {
    const attribute = findById(world.attributes, entry.attributeId);
    if (!attribute) {
      problems.push(custom(['values', index, 'attributeId'], 'No such attribute'));
      return;
    }
    const kept = product.attributeValues.some((held) => sameSpec(held, entry));
    const field = valueFieldOf(attribute.inputType);
    const given = VALUE_FIELDS.filter((name) => entry[name] !== null && entry[name] !== undefined);
    if (given.length !== 1 || given[0] !== field) {
      problems.push(
        custom(['values', index, field], `${attribute.name} takes ${VALUE_WORDS[field]}`),
      );
    } else if (entry.attributeValueId) {
      const value = attribute.values.find((row) => row.id === entry.attributeValueId);
      if (!value) {
        problems.push(
          custom(['values', index, 'attributeValueId'], `Not a value of ${attribute.name}`),
        );
      } else if (!value.isActive && !kept) {
        problems.push(
          custom(['values', index, 'attributeValueId'], `${value.label} is switched off`),
        );
      }
    }
    if (!allowed.has(attribute.id) && !kept && !foreign.includes(attribute.id)) {
      foreign.push(attribute.id);
    }
  });
  for (const attribute of world.attributes) {
    if (attribute.inputType === 'MULTISELECT') continue;
    if (entries.filter((entry) => entry.attributeId === attribute.id).length > 1) {
      problems.push(custom(['values'], `${attribute.name} takes one value`));
    }
  }
  if (problems.length > 0) return invalid(problems);
  if (foreign.length > 0) {
    const names = foreign.map((attributeId) => findById(world.attributes, attributeId)?.name ?? '');
    const category = primary ? findById(world.categories, primary.categoryId) : undefined;
    return refuse(
      422,
      'INVALID_CATEGORY_ATTRIBUTES',
      category
        ? `${listOf(names)} ${names.length === 1 ? 'is not a specification' : 'are not specifications'} of ${category.name} or the categories above it.`
        : 'Choose a primary category first: it decides which specifications the product can have.',
      { attributeIds: foreign },
    );
  }
  product.attributeValues = entries.map((entry, position) => ({
    attributeId: entry.attributeId,
    attributeValueId: entry.attributeValueId ?? null,
    valueText: entry.valueText ?? null,
    valueNumber: entry.valueNumber ?? null,
    valueBoolean: entry.valueBoolean ?? null,
    position,
  }));
  product.version += 1;
  product.updatedAt = justNow();
  settleProduct(world, product);
  return { data: product };
}

/**
 * `POST …/publish`: the gate runs on the product as it is now. Blocked, it answers 422
 * PRODUCT_NOT_PUBLISHABLE listing every blocker (kept on the product as its last attempt);
 * otherwise the product goes live, or is scheduled when `publishAt` is in the future.
 */
function publishProduct(world: World, id: string, body: unknown): FakeReply {
  const product = findById(world.products, id);
  if (!product) return notFound('Product');
  if (product.deletedAt) return inTrash(product.name);
  const parsed = productPublishSchema.safeParse(body ?? {});
  if (!parsed.success) return invalid(parsed.error.issues);
  const stamp = justNow();
  const at = isoOf(parsed.data.publishAt);
  const later = at !== null && at > stamp;
  if (product.publication === 'LIVE' && !later) {
    return refuse(409, 'CONFLICT', `${product.name} is already live.`);
  }
  const blockers = gateFor(world, product);
  product.publishBlockers = blockers;
  if (blockers.length > 0) {
    return refuse(
      422,
      'PRODUCT_NOT_PUBLISHABLE',
      `${product.name} cannot be published yet: ${blockers.length === 1 ? 'one thing needs' : `${blockers.length} things need`} fixing first.`,
      { blockers },
    );
  }
  product.status = 'ACTIVE';
  product.publication = later ? 'SCHEDULED' : 'LIVE';
  product.publishedAt = later ? at : stamp;
  if (!later) product.lastPublishedAt = stamp;
  product.version += 1;
  product.updatedAt = stamp;
  settleProduct(world, product);
  return { data: product };
}

/** `POST …/unpublish`: back to a draft customers cannot see; nothing else changes. */
function unpublishProduct(world: World, id: string): FakeReply {
  const product = findById(world.products, id);
  if (!product) return notFound('Product');
  if (product.deletedAt) return inTrash(product.name);
  if (product.publication !== 'LIVE' && product.publication !== 'SCHEDULED') {
    return refuse(409, 'CONFLICT', `${product.name} is not published.`);
  }
  product.status = 'DRAFT';
  product.publication = 'DRAFT';
  product.publishedAt = null;
  product.version += 1;
  product.updatedAt = justNow();
  settleProduct(world, product);
  return { data: product };
}

/* ----------------------------------------------------- the writes: variants */

interface OptionPick {
  attributeId: string;
  attributeValueId: string;
}

const optionKey = (picks: readonly OptionPick[]) =>
  picks
    .map((entry) => `${entry.attributeId}=${entry.attributeValueId}`)
    .sort()
    .join('&');

/**
 * A variant's options: one active value per variant-defining attribute, the same attributes as
 * the product's other variants, and a combination no other variant has (`except`: the variant
 * being edited).
 */
function refuseOptions(
  world: World,
  product: AdminProductDetailDto,
  picks: readonly OptionPick[],
  except: string | null,
): FakeReply | null {
  const problems: Problem[] = [];
  const seen = new Set<string>();
  const current = product.variants.find((variant) => variant.id === except);
  for (let index = 0; index < picks.length; index += 1) {
    const entry = picks[index];
    if (!entry) continue;
    const attribute = findById(world.attributes, entry.attributeId);
    if (!attribute) {
      problems.push(custom(['attributeValues', index, 'attributeId'], 'No such attribute'));
      continue;
    }
    if (!attribute.isVariantDefining || !attribute.isActive) {
      return refuse(
        422,
        'ATTRIBUTE_NOT_VARIANT_DEFINING',
        `${attribute.name} does not define variants.`,
        { attributeId: attribute.id },
      );
    }
    if (seen.has(attribute.id)) {
      problems.push(
        custom(['attributeValues', index, 'attributeId'], `${attribute.name} is given twice`),
      );
    }
    seen.add(attribute.id);
    const value = attribute.values.find((row) => row.id === entry.attributeValueId);
    const kept =
      current?.attributeValues.some((held) => held.attributeValueId === entry.attributeValueId) ??
      false;
    if (!value) {
      problems.push(
        custom(['attributeValues', index, 'attributeValueId'], `Not a value of ${attribute.name}`),
      );
    } else if (!value.isActive && !kept) {
      problems.push(
        custom(['attributeValues', index, 'attributeValueId'], `${value.label} is switched off`),
      );
    }
  }
  if (problems.length > 0) return invalid(problems);
  const others = product.variants.filter((variant) => variant.id !== except);
  const first = others[0];
  if (first) {
    const expected = distinct(first.attributeValues.map((entry) => entry.attributeId)).sort();
    if (expected.join() !== [...seen].sort().join()) {
      const names = expected.map(
        (attributeId) => findById(world.attributes, attributeId)?.name ?? attributeId,
      );
      return refuse(
        422,
        'VARIANT_OPTIONS_INCONSISTENT',
        names.length > 0
          ? `Every variant of ${product.name} is chosen by ${listOf(names)}.`
          : `The variants of ${product.name} have no options.`,
        { attributeIds: expected },
      );
    }
  }
  const key = optionKey(picks);
  const twin = others.find((variant) => optionKey(variant.attributeValues) === key);
  if (twin) {
    return refuse(
      409,
      'VARIANT_COMBINATION_EXISTS',
      `${twin.name ?? twin.sku} already has these options.`,
      { variantId: twin.id },
    );
  }
  return null;
}

/** The SKU a variant gets when none is typed: the product's, plus its option codes or a number. */
function variantSkuFor(
  world: World,
  product: AdminProductDetailDto,
  picks: readonly OptionPick[],
): string {
  const codes = picks.flatMap((entry) => {
    const code = findById(world.attributes, entry.attributeId)?.values.find(
      (row) => row.id === entry.attributeValueId,
    )?.code;
    return code ? [SKU_SUFFIX[code] ?? code.replace(/_/g, '').slice(0, 3)] : [];
  });
  const base =
    codes.length > 0
      ? `${product.sku}-${codes.join('-')}`
      : product.variants.length === 0
        ? product.sku
        : `${product.sku}-${product.variants.length + 1}`;
  const taken = (sku: string) => skuHolder(world, sku, { productId: product.id, variantId: '' });
  let sku = base;
  for (let n = 2; taken(sku); n += 1) sku = `${base}-${n}`;
  return sku;
}

/**
 * `POST …/variants` (Add variant): options checked as above, a typed SKU must be free (an empty
 * one is made), and opening stock is written through the stock history. The first variant, or
 * one sent as default, becomes the default.
 */
function createVariant(world: World, productId: string, body: unknown): FakeReply {
  const product = findById(world.products, productId);
  if (!product) return notFound('Product');
  if (product.deletedAt) return inTrash(product.name);
  const parsed = variantCreateSchema.safeParse(body);
  if (!parsed.success) return invalid(parsed.error.issues);
  const input = parsed.data;
  const refused = refuseOptions(world, product, input.attributeValues, null);
  if (refused) return refused;
  if (input.sku) {
    const holder = skuHolder(world, input.sku, { productId: product.id, variantId: '' });
    if (holder) {
      return refuse(409, 'CONFLICT', `SKU ${input.sku} is already used by ${holder}.`, {
        field: 'sku',
      });
    }
  }
  const base = product.id.replace('prd_', 'var_');
  let id = base;
  for (let n = 2; variantOf(world, id); n += 1) id = `${base}_${n}`;
  const stamp = justNow();
  const stock = input.openingStock ?? 0;
  const variant: AdminVariantDto = {
    id,
    productId: product.id,
    sku: input.sku ?? variantSkuFor(world, product, input.attributeValues),
    name: input.name ?? null,
    pricePaise: input.pricePaise ?? null,
    compareAtPricePaise: input.compareAtPricePaise ?? null,
    costPricePaise: input.costPricePaise ?? null,
    position: input.position,
    isDefault: input.isDefault || !product.variants.some((row) => row.isDefault),
    isActive: input.isActive,
    stockQty: stock,
    reservedQty: 0,
    availableQty: stock,
    stockStatus: 'IN_STOCK',
    lowStockThreshold: input.lowStockThreshold,
    allowBackorder: input.allowBackorder,
    barcode: input.barcode ?? null,
    weightGrams: input.weightGrams ?? null,
    leadTimeDays: input.leadTimeDays ?? null,
    lengthMm: input.lengthMm ?? null,
    widthMm: input.widthMm ?? null,
    heightMm: input.heightMm ?? null,
    attributeValues: input.attributeValues.map((entry) => ({
      attributeId: entry.attributeId,
      attributeValueId: entry.attributeValueId,
    })),
    version: 1,
    createdAt: stamp,
    updatedAt: stamp,
  };
  if (variant.isDefault) for (const row of product.variants) row.isDefault = false;
  product.variants.push(variant);
  product.variants.sort((a, b) => a.position - b.position);
  world.ledgers.set(
    id,
    stock > 0
      ? [
          {
            id: `led_${id}_1`,
            variantId: id,
            delta: stock,
            balanceAfter: stock,
            reason: 'INITIAL_STOCK',
            refType: null,
            refId: null,
            note: 'Opening stock',
            actorType: 'ADMIN',
            actorId: ACTOR,
            createdAt: stamp,
          },
        ]
      : [],
  );
  product.updatedAt = stamp;
  settleProduct(world, product);
  return { status: 201, data: variant };
}

/** `PATCH …/variants/{variantId}` (Edit variant): the fields sent, on the loaded version. */
function updateVariant(
  world: World,
  productId: string,
  variantId: string,
  body: unknown,
): FakeReply {
  const product = findById(world.products, productId);
  if (!product) return notFound('Product');
  const variant = product.variants.find((row) => row.id === variantId);
  if (!variant) return notFound('Variant');
  if (product.deletedAt) return inTrash(product.name);
  const parsed = variantUpdateSchema.safeParse(body);
  if (!parsed.success) return invalid(parsed.error.issues);
  const { version, attributeValues, sku, isDefault, ...changes } = parsed.data;
  if (version !== variant.version) return stale('Variant', version, variant.version);
  if (attributeValues !== undefined) {
    const refused = refuseOptions(world, product, attributeValues, variant.id);
    if (refused) return refused;
  }
  if (sku !== undefined && !sameSku(sku, variant.sku)) {
    const holder = skuHolder(world, sku, { productId: product.id, variantId: variant.id });
    if (holder) {
      return refuse(409, 'CONFLICT', `SKU ${sku} is already used by ${holder}.`, {
        field: 'sku',
      });
    }
  }
  assignDefined(variant, changes);
  if (sku !== undefined) variant.sku = sku;
  if (attributeValues !== undefined) {
    variant.attributeValues = attributeValues.map((entry) => ({
      attributeId: entry.attributeId,
      attributeValueId: entry.attributeValueId,
    }));
  }
  if (isDefault) for (const row of product.variants) row.isDefault = row.id === variant.id;
  variant.version += 1;
  variant.updatedAt = justNow();
  product.variants.sort((a, b) => a.position - b.position);
  product.updatedAt = variant.updatedAt;
  settleProduct(world, product);
  return { data: variant };
}

/* -------------------------------------------------------- the writes: media */

/** A file the world holds: uploaded in this test, or in a product's gallery. */
function assetById(world: World, id: string): MediaAssetDto | undefined {
  const uploaded = world.uploads.get(id);
  if (uploaded) return uploaded;
  for (const gallery of world.galleries.values()) {
    const found = gallery.find((item) => item.mediaId === id);
    if (found) return found.media;
  }
  return undefined;
}

/**
 * `POST /admin/media/upload` (multipart, one file per request): the fake cannot read the file, so
 * each upload becomes a ready 2400 × 2400 photo named like a phone camera's, with artwork.
 */
function uploadMedia(world: World): FakeReply {
  const n = world.next.upload++;
  const id = `med_up_${n}`;
  const file = `IMG_20261207_${1030 + n}${String((n * 17) % 60).padStart(2, '0')}.jpg`;
  const shot: Shot = {
    id,
    seed: `upload-${n}`,
    role: 'GALLERY',
    file,
    alt: null,
    width: 2400,
    height: 2400,
    createdAt: justNow(),
    folder: '',
  };
  const media: MediaAssetDto = {
    ...assetOf(shot),
    folderId: null,
    folderPath: null,
    path: `uploads/2026/12/${file}`,
    usageCount: 0,
  };
  world.uploads.set(id, media);
  const uploaded: MediaUploadResultDto[] = [{ media, deduplicated: false }];
  return { status: 201, data: { uploaded } };
}

/**
 * `POST /admin/products/{productId}/media`: files join the gallery, at the end unless a position
 * is given. A file already in it is 409 (the Media tab reads it as "already in this gallery"); a
 * new Primary demotes the old one to Gallery.
 */
function attachMedia(world: World, productId: string, body: unknown): FakeReply {
  const product = findById(world.products, productId);
  if (!product) return notFound('Product');
  if (product.deletedAt) return inTrash(product.name);
  const parsed = productMediaAttachSchema.safeParse(body);
  if (!parsed.success) return invalid(parsed.error.issues);
  const gallery = world.galleries.get(product.id) ?? [];
  const items = parsed.data.items;
  const assets: MediaAssetDto[] = [];
  for (let index = 0; index < items.length; index += 1) {
    const item = items[index];
    if (!item) continue;
    const asset = assetById(world, item.mediaId);
    if (!asset) return notFound('Media file');
    if (asset.deletedAt) {
      return refuse(
        409,
        'CONFLICT',
        `${asset.originalName} is in the media library's trash. Restore it before adding it to a product.`,
        { mediaId: asset.id },
      );
    }
    if (gallery.some((entry) => entry.mediaId === asset.id) || assets.includes(asset)) {
      return refuse(409, 'CONFLICT', `${asset.originalName} is already in this gallery.`, {
        mediaId: asset.id,
      });
    }
    if (
      asset.kind === 'IMAGE' &&
      asset.width !== null &&
      asset.height !== null &&
      Math.min(asset.width, asset.height) < MIN_PRODUCT_IMAGE
    ) {
      return refuse(
        422,
        'IMAGE_TOO_SMALL',
        `${asset.width} × ${asset.height} px is too small for a product image: it needs at least ${MIN_PRODUCT_IMAGE} px on the shortest side.`,
        { mediaId: asset.id },
      );
    }
    if (item.variantId && !product.variants.some((variant) => variant.id === item.variantId)) {
      return invalid([custom(['items', index, 'variantId'], 'Not a variant of this product')]);
    }
    assets.push(asset);
  }
  const created: ProductMediaItemDto[] = [];
  items.forEach((item, index) => {
    const media = assets[index];
    if (!media) return;
    if (item.role === 'PRIMARY') {
      for (const entry of gallery) if (entry.role === 'PRIMARY') entry.role = 'GALLERY';
    }
    if (item.position !== undefined) {
      for (const entry of gallery) if (entry.position >= item.position) entry.position += 1;
    }
    media.usageCount += 1;
    const entry: ProductMediaItemDto = {
      id: `pm_${product.id.slice(4)}_${world.next.item++}`,
      mediaId: media.id,
      role: item.role,
      position: item.position ?? gallery.length,
      altText: item.altText || null,
      deviceTarget: item.deviceTarget,
      attributeValueId: item.attributeValueId ?? null,
      variantId: item.variantId ?? null,
      media,
    };
    gallery.push(entry);
    created.push(entry);
  });
  world.galleries.set(product.id, gallery);
  product.updatedAt = justNow();
  settleProduct(world, product);
  return { status: 201, data: created };
}

/** `PATCH /admin/products/{productId}/media/{id}`: role, alt text, device, where it shows. */
function updateMediaItem(
  world: World,
  productId: string,
  itemId: string,
  body: unknown,
): FakeReply {
  const product = findById(world.products, productId);
  if (!product) return notFound('Product');
  const gallery = world.galleries.get(product.id) ?? [];
  const item = gallery.find((entry) => entry.id === itemId);
  if (!item) return notFound('Product image');
  if (product.deletedAt) return inTrash(product.name);
  const parsed = productMediaUpdateSchema.safeParse(body);
  if (!parsed.success) return invalid(parsed.error.issues);
  const change = parsed.data;
  if (change.variantId && !product.variants.some((variant) => variant.id === change.variantId)) {
    return invalid([custom(['variantId'], 'Not a variant of this product')]);
  }
  if (change.role === 'PRIMARY') {
    for (const entry of gallery) if (entry.role === 'PRIMARY') entry.role = 'GALLERY';
  }
  if (change.role !== undefined) item.role = change.role;
  if (change.altText !== undefined) item.altText = change.altText || null;
  if (change.deviceTarget !== undefined) item.deviceTarget = change.deviceTarget;
  if (change.variantId !== undefined) item.variantId = change.variantId ?? null;
  if (change.attributeValueId !== undefined)
    item.attributeValueId = change.attributeValueId ?? null;
  product.updatedAt = justNow();
  settleProduct(world, product);
  return { data: item };
}

/** `PATCH /admin/products/{productId}/media/reorder`: new positions; the rest keep theirs. */
function reorderMedia(world: World, productId: string, body: unknown): FakeReply {
  const product = findById(world.products, productId);
  if (!product) return notFound('Product');
  if (product.deletedAt) return inTrash(product.name);
  const parsed = productMediaReorderSchema.safeParse(body);
  if (!parsed.success) return invalid(parsed.error.issues);
  const gallery = world.galleries.get(product.id) ?? [];
  const problems = parsed.data.items.flatMap((entry, index) =>
    gallery.some((item) => item.id === entry.id)
      ? []
      : [custom(['items', index, 'id'], 'Not in this gallery')],
  );
  if (problems.length > 0) return invalid(problems);
  const moved = new Map(parsed.data.items.map((entry) => [entry.id, entry.position]));
  const place = (item: ProductMediaItemDto) => moved.get(item.id) ?? item.position;
  gallery.sort((a, b) => place(a) - place(b) || Number(moved.has(b.id)) - Number(moved.has(a.id)));
  gallery.forEach((item, position) => {
    item.position = position;
  });
  product.updatedAt = justNow();
  settleProduct(world, product);
  return { data: gallery };
}

/** `DELETE /admin/products/{productId}/media/{id}`: off this product; the file stays. */
function detachMedia(world: World, productId: string, itemId: string): FakeReply {
  const product = findById(world.products, productId);
  if (!product) return notFound('Product');
  const gallery = world.galleries.get(product.id) ?? [];
  const item = gallery.find((entry) => entry.id === itemId);
  if (!item) return notFound('Product image');
  if (product.deletedAt) return inTrash(product.name);
  world.galleries.set(
    product.id,
    gallery.filter((entry) => entry.id !== itemId),
  );
  item.media.usageCount = Math.max(0, item.media.usageCount - 1);
  product.updatedAt = justNow();
  settleProduct(world, product);
  return { data: null };
}

/* -------------------------------------------------- the writes: collections */

/** `POST /admin/catalog/collections`: manual ones start empty, automatic ones with their rules. */
function createCollection(world: World, body: unknown): FakeReply {
  const parsed = collectionCreateSchema.safeParse(body);
  if (!parsed.success) return invalid(parsed.error.issues);
  const input = parsed.data;
  if (input.slug && collectionSlugTaken(world, input.slug)) {
    return refuse(
      409,
      'CONFLICT',
      `The URL slug ${input.slug} is already used by another collection.`,
      { field: 'slug' },
    );
  }
  const stamp = justNow();
  const automatic = input.type === 'AUTOMATIC';
  const rules = automatic ? (input.rules ?? null) : null;
  const collection: CollectionDetail = {
    id: `col_${world.next.collection++}`,
    slug: input.slug ?? freeSlug(slugify(input.name), (slug) => collectionSlugTaken(world, slug)),
    name: input.name,
    type: input.type,
    description: input.description ?? null,
    isActive: input.isActive,
    position: input.position,
    startsAt: isoOf(input.startsAt),
    endsAt: isoOf(input.endsAt),
    lastEvaluatedAt: rules ? stamp : null,
    evaluatedCount: null,
    updatedAt: stamp,
    rulesJson: rules ? JSON.stringify(rules) : null,
    imageMediaId: input.imageMediaId ?? null,
    bannerMediaId: input.bannerMediaId ?? null,
    mobileBannerMediaId: input.mobileBannerMediaId ?? null,
    seoTitle: input.seoTitle ?? null,
    seoDescription: input.seoDescription ?? null,
    version: 1,
    deletedAt: null,
  };
  world.collections.push(collection);
  if (automatic) world.rules.set(collection.id, rules);
  else world.members.set(collection.id, []);
  return { status: 201, data: collectionView(world, collection) };
}

/** `PATCH /admin/catalog/collections/{id}` (Details, Rules): the fields sent, on the loaded version. */
function updateCollection(world: World, id: string, body: unknown): FakeReply {
  const collection = findById(world.collections, id);
  if (!collection) return notFound('Collection');
  if (collection.deletedAt) return inTrash(collection.name);
  const parsed = collectionUpdateSchema.safeParse(body);
  if (!parsed.success) return invalid(parsed.error.issues);
  const { version, rules, startsAt, endsAt, type, ...changes } = parsed.data;
  if (version !== collection.version) return stale('Collection', version, collection.version);
  if (
    changes.slug !== undefined &&
    changes.slug !== collection.slug &&
    collectionSlugTaken(world, changes.slug, collection.id)
  ) {
    return refuse(
      409,
      'CONFLICT',
      `The URL slug ${changes.slug} is already used by another collection.`,
      { field: 'slug' },
    );
  }
  const starts = startsAt === undefined ? collection.startsAt : isoOf(startsAt);
  const ends = endsAt === undefined ? collection.endsAt : isoOf(endsAt);
  if (starts && ends && ends <= starts) {
    return invalid([custom(['endsAt'], 'endsAt must be after startsAt')]);
  }
  const stamp = justNow();
  assignDefined(collection, changes);
  collection.startsAt = starts;
  collection.endsAt = ends;
  if (type !== undefined && type !== collection.type) {
    collection.type = type;
    collection.rulesJson = null;
    collection.lastEvaluatedAt = null;
    if (type === 'AUTOMATIC') {
      world.members.delete(collection.id);
      world.rules.set(collection.id, null);
    } else {
      world.rules.delete(collection.id);
      world.members.set(collection.id, []);
    }
  }
  if (rules !== undefined && collection.type === 'AUTOMATIC') {
    world.rules.set(collection.id, rules ?? null);
    collection.rulesJson = rules ? JSON.stringify(rules) : null;
    collection.lastEvaluatedAt = stamp;
  }
  collection.version += 1;
  collection.updatedAt = stamp;
  return { data: collectionView(world, collection) };
}

/** Membership is chosen by hand only in a manual collection that is not in the trash. */
function refuseMembership(collection: CollectionDetail): FakeReply | null {
  if (collection.deletedAt) return inTrash(collection.name);
  if (collection.type === 'MANUAL') return null;
  return refuse(
    409,
    'COLLECTION_NOT_MANUAL',
    `${collection.name} chooses its products by rules: change the rules instead.`,
  );
}

/**
 * `PUT …/collections/{id}/products`: the whole membership. Products already in keep their place,
 * new ones join at the end in the order sent, and those left out leave.
 */
function setCollectionProducts(world: World, id: string, body: unknown): FakeReply {
  const collection = findById(world.collections, id);
  if (!collection) return notFound('Collection');
  const refused = refuseMembership(collection);
  if (refused) return refused;
  const parsed = collectionProductsSchema.safeParse(body ?? {});
  if (!parsed.success) return invalid(parsed.error.issues);
  const wanted = parsed.data.productIds;
  const problems = wanted.flatMap((productId, index) => {
    const product = findById(world.products, productId);
    return product && !product.deletedAt ? [] : [custom(['productIds', index], 'No such product')];
  });
  if (problems.length > 0) return invalid(problems);
  const keep = new Set(wanted);
  const current = world.members.get(collection.id) ?? [];
  world.members.set(
    collection.id,
    distinct([...current.filter((productId) => keep.has(productId)), ...wanted]),
  );
  collection.updatedAt = justNow();
  return { data: collectionView(world, collection) };
}

/** `POST …/collections/{id}/products/reorder`: new positions; the products not sent keep theirs. */
function reorderCollectionProducts(world: World, id: string, body: unknown): FakeReply {
  const collection = findById(world.collections, id);
  if (!collection) return notFound('Collection');
  const refused = refuseMembership(collection);
  if (refused) return refused;
  const parsed = reorderSchema.safeParse(body);
  if (!parsed.success) return invalid(parsed.error.issues);
  const current = world.members.get(collection.id) ?? [];
  const problems = parsed.data.items.flatMap((item, index) =>
    current.includes(item.id) ? [] : [custom(['items', index, 'id'], 'Not in this collection')],
  );
  if (problems.length > 0) return invalid(problems);
  const moved = new Map(parsed.data.items.map((item) => [item.id, item.position]));
  const next = current
    .map((productId, index) => ({ productId, index, place: moved.get(productId) ?? index }))
    .sort(
      (a, b) =>
        a.place - b.place ||
        Number(moved.has(b.productId)) - Number(moved.has(a.productId)) ||
        a.index - b.index,
    )
    .map((entry) => entry.productId);
  world.members.set(collection.id, next);
  collection.updatedAt = justNow();
  return { data: collectionView(world, collection) };
}

/* ------------------------------------------------------------------ the API */

export function registerCatalog(api: FakeApi): {
  imports: ImportJobDto[];
  collections: CollectionDetail[];
} {
  const world = buildWorld();
  const product = (id: string) => findById(world.products, id);
  const category = (id: string) => findById(world.categories, id);
  const collection = (id: string) => findById(world.collections, id);

  /* catalog */
  api.serve(endpoints.catalog.settings, () => ({ data: world.settings }));
  api.serve(endpoints.catalog.products, (call) => listProducts(world, call));
  const withListing = <T extends World['categories'][number]>(row: T) => ({
    ...row,
    listingCount: listingCountOf(world, row),
  });
  api.serve(endpoints.catalog.categoryTree, (call) =>
    all(world.categories.filter((row) => !row.deletedAt).map(withListing), call),
  );
  api.serve(endpoints.catalog.collections, (call) => {
    const includeDeleted = flag(call.url.searchParams.get('includeDeleted') ?? '');
    const rows = inOrder(
      world.collections
        .filter((row) => includeDeleted || !row.deletedAt)
        .map((row) => recorded(collectionView(world, row), ['createdAt'])),
      call,
      {
        position: (row) => row.position,
        name: (row) => row.name,
        updatedAt: (row) => row.updatedAt,
      },
      'position',
      (row) => row.id,
    );
    return paginate(rows, call, {
      search: (row) => [row.name, row.slug],
      filters: {
        type: (row, value) => row.type === value,
        isActive: (row, value) => row.isActive === flag(value),
      },
    });
  });
  api.serve(endpoints.catalog.lowStock, (call) =>
    paginate(lowStockRows(world, flag(call.url.searchParams.get('includeBackorder') ?? '')), call),
  );
  api.serve(endpoints.catalog.resolvePath, (call) => {
    const path = call.url.searchParams.get('path');
    // Like the API, a resolve without its path is a query error, never a guess at "/" (U6).
    if (path === null) {
      return {
        status: 422,
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Request validation failed',
          details: [{ location: 'query', path: 'path', code: 'invalid_type', message: 'Required' }],
        },
      };
    }
    return { data: resolvePath(world, path) };
  });

  /* products */
  api.serve(endpoints.products.get, ({ params }) => {
    const found = product(params.id);
    return found ? { data: found } : notFound('Product');
  });
  api.serve(endpoints.products.blockers, (call) => {
    const found = product(call.params.id);
    return found ? all(gateFor(world, found), call) : notFound('Product');
  });
  api.serve(endpoints.products.redirects, (call) =>
    product(call.params.id)
      ? all(world.productRedirects.get(call.params.id) ?? [], call)
      : notFound('Product'),
  );

  /* variants */
  api.serve(endpoints.variants.list, (call) => {
    const found = product(call.params.id);
    if (!found) return notFound('Product');
    const includeInactive = flag(call.url.searchParams.get('includeInactive') ?? '');
    return paginate(
      found.variants
        .filter((variant) => includeInactive || variant.isActive)
        .sort((a, b) => a.position - b.position),
      call,
    );
  });

  /* inventory */
  api.serve(endpoints.inventory.snapshot, ({ params }) => {
    const found = variantOf(world, params.id);
    return found ? { data: snapshotOf(found.variant) } : notFound('Variant');
  });
  api.serve(endpoints.inventory.history, (call) => {
    if (!variantOf(world, call.params.id)) return notFound('Variant');
    const rows = inOrder(
      world.ledgers.get(call.params.id) ?? [],
      call,
      { createdAt: (entry) => entry.createdAt },
      'createdAt',
      (entry) => entry.id,
    );
    return paginate(rows, call, { filters: { reason: (entry, value) => entry.reason === value } });
  });

  /* categories */
  api.serve(endpoints.categories.list, (call) => {
    const includeDeleted = flag(call.url.searchParams.get('includeDeleted') ?? '');
    const rows = inOrder(
      world.categories.filter((row) => includeDeleted || !row.deletedAt),
      call,
      {
        name: (row) => row.name,
        updatedAt: (row) => row.updatedAt,
        createdAt: (row) => row.createdAt,
        position: (row) => row.position,
      },
      'name',
      (row) => row.id,
    );
    return paginate(rows.map(withListing), call, {
      search: (row) => [row.name, row.slug, row.path],
      filters: {
        isActive: (row, value) => row.isActive === flag(value),
        parentId: (row, value) => row.parentId === value,
        kind: (row, value) => row.kind === value,
      },
    });
  });
  api.serve(endpoints.categories.get, ({ params }) => {
    const found = category(params.id);
    return found ? { data: withListing(found) } : notFound('Category');
  });
  api.serve(endpoints.categories.deleteImpact, ({ params, url }) => {
    const found = category(params.id);
    if (!found) return notFound('Category');
    const strategy = url.searchParams.get('strategy');
    return { data: deleteImpact(world, found, isDeleteStrategy(strategy) ? strategy : 'BLOCK') };
  });
  api.serve(endpoints.categories.redirects, (call) =>
    category(call.params.id)
      ? all(world.categoryRedirects.get(call.params.id) ?? [], call)
      : notFound('Category'),
  );
  api.serve(endpoints.categories.products, (call) =>
    category(call.params.id)
      ? paginate(categoryProducts(world, call.params.id), call, { defaultLimit: 50 })
      : notFound('Category'),
  );
  api.serve(endpoints.categories.attributes, (call) =>
    category(call.params.id) ? all(ownLinks(world, call.params.id), call) : notFound('Category'),
  );
  api.serve(endpoints.categories.resolvedAttributes, (call) =>
    category(call.params.id)
      ? all(resolvedAttributes(world, call.params.id), call)
      : notFound('Category'),
  );

  /* attributes */
  api.serve(endpoints.attributes.groups, (call) =>
    all(
      [...world.groups]
        .sort((a, b) => a.position - b.position)
        .map((row) => recorded(row, ['createdAt', 'updatedAt'])),
      call,
    ),
  );
  api.serve(endpoints.attributes.list, (call) => {
    const rows = inOrder(
      world.attributes.map((row) => ({
        ...recorded(row, ['createdAt', 'updatedAt', 'deletedAt']),
        values: row.values.map((value) => ({
          metaJson: null,
          ...recorded(value, ['createdAt', 'updatedAt', 'deletedAt']),
        })),
      })),
      call,
      {
        position: (row) => row.position,
        name: (row) => row.name,
        code: (row) => row.code,
      },
      'position',
      (row) => row.id,
    );
    return paginate(rows, call, {
      search: (row) => [row.name, row.code],
      filters: {
        groupId: (row, value) => row.groupId === value,
        isVariantDefining: (row, value) => row.isVariantDefining === flag(value),
        isActive: (row, value) => row.isActive === flag(value),
      },
    });
  });
  api.serve(endpoints.attributes.get, ({ params }) => {
    const found = findById(world.attributes, params.id);
    return found
      ? { data: recorded(found, ['createdAt', 'updatedAt', 'deletedAt']) }
      : notFound('Attribute');
  });

  /* brands (the list carries no product count: U6) */
  api.serve(endpoints.brands.list, (call) => {
    const rows = inOrder(
      world.brands.map((brand) => recorded(brand, ['createdAt', 'deletedAt'])),
      call,
      {
        position: (row) => row.position,
        name: (row) => row.name,
        updatedAt: (row) => row.updatedAt,
      },
      'position',
      (row) => row.id,
    );
    return paginate(rows, call, {
      search: (row) => [row.name, row.slug],
      filters: { isActive: (row, value) => row.isActive === flag(value) },
    });
  });

  /* collections */
  api.serve(endpoints.collections.get, ({ params }) => {
    const found = collection(params.id);
    return found
      ? { data: recorded(collectionView(world, found), ['createdAt']) }
      : notFound('Collection');
  });
  api.serve(endpoints.collections.products, (call) => {
    const found = collection(call.params.id);
    return found ? paginate(membersOf(world, found), call) : notFound('Collection');
  });
  // A read in all but method: the Rules tab's "Preview matches".
  api.serve(endpoints.collections.previewRules, ({ body }) => {
    const input = typeof body === 'object' && body !== null ? body : {};
    const parsed = collectionRulesSchema.safeParse('rules' in input ? input.rules : undefined);
    if (!parsed.success) {
      return invalid(
        parsed.error.issues.map((issue) => ({ ...issue, path: ['rules', ...issue.path] })),
      );
    }
    const size =
      'sampleSize' in input && typeof input.sampleSize === 'number' ? input.sampleSize : 10;
    const matched = liveMatches(world, parsed.data);
    const preview: RulePreview = {
      matched: matched.length,
      sample: matched
        .slice(0, size)
        .map((product) => ({ id: product.id, name: product.name, sku: product.sku })),
    };
    return { data: preview };
  });

  /* import and export */
  api.serve(endpoints.importExport.jobs, (call) =>
    paginate(
      inOrder(
        world.jobs,
        call,
        { createdAt: (job) => job.createdAt },
        'createdAt',
        (job) => job.id,
      ),
      call,
      {
        filters: {
          status: (job, value) => job.status === value,
          entity: (job, value) => job.entity === value,
        },
        defaultLimit: 20,
      },
    ),
  );
  api.serve(endpoints.importExport.job, ({ params }) => {
    const found = findById(world.jobs, params.id);
    return found ? { data: found } : notFound('Import');
  });

  /* media: a product's gallery is product data */
  api.serve(endpoints.media.productMedia, (call) =>
    product(call.params.productId)
      ? all(world.galleries.get(call.params.productId) ?? [], call)
      : notFound('Product'),
  );
  api.serve(endpoints.media.publicGallery, ({ params, url }) =>
    publicGallery(world, params.slug, url),
  );

  /* writes: a product from "New product" to published */
  api.serve(endpoints.products.create, ({ body }) => createProduct(world, body));
  api.serve(endpoints.products.update, ({ params, body }) => updateProduct(world, params.id, body));
  api.serve(endpoints.products.setCategories, ({ params, body }) =>
    setProductCategories(world, params.id, body),
  );
  api.serve(endpoints.products.setAttributeValues, ({ params, body }) =>
    setSpecifications(world, params.id, body),
  );
  api.serve(endpoints.products.publish, ({ params, body }) =>
    publishProduct(world, params.id, body),
  );
  api.serve(endpoints.products.unpublish, ({ params }) => unpublishProduct(world, params.id));
  api.serve(endpoints.variants.create, ({ params, body }) => createVariant(world, params.id, body));
  api.serve(endpoints.variants.update, ({ params, body }) =>
    updateVariant(world, params.id, params.variantId, body),
  );
  api.serve(endpoints.media.upload, () => uploadMedia(world));
  api.serve(endpoints.media.attachProductMedia, ({ params, body }) =>
    attachMedia(world, params.productId, body),
  );
  api.serve(endpoints.media.reorderProductMedia, ({ params, body }) =>
    reorderMedia(world, params.productId, body),
  );
  api.serve(endpoints.media.updateProductMedia, ({ params, body }) =>
    updateMediaItem(world, params.productId, params.id, body),
  );
  api.serve(endpoints.media.removeProductMedia, ({ params }) =>
    detachMedia(world, params.productId, params.id),
  );

  /* writes: a collection curated by hand */
  api.serve(endpoints.collections.create, ({ body }) => createCollection(world, body));
  api.serve(endpoints.collections.update, ({ params, body }) =>
    updateCollection(world, params.id, body),
  );
  api.serve(endpoints.collections.setProducts, ({ params, body }) =>
    setCollectionProducts(world, params.id, body),
  );
  api.serve(endpoints.collections.reorderProducts, ({ params, body }) =>
    reorderCollectionProducts(world, params.id, body),
  );
  return { imports: world.jobs, collections: world.collections };
}
