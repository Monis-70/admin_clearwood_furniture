import type {
  AttributeCreateInput,
  AttributeGroupCreateInput,
  AttributeGroupUpdateInput,
  AttributeUpdateInput,
  AttributeValueCreateInput,
  AttributeValueUpdateInput,
  BrandCreateInput,
  BrandUpdateInput,
  CategoryAttributeUpsertInput,
  CategoryCreateInput,
  CategoryUpdateInput,
  TaxClassCreateInput,
  TaxClassUpdateInput,
} from '@shared/schemas/catalogAdmin';
import type { DeleteStrategy } from '@shared/enums';
import type { ResolvedCategoryAttributeDto } from '@shared/types/catalog';
import type {
  AdminCategoryDto,
  AdminCategoryProductDto,
  CategoryDeleteImpactDto,
  SlugRedirectDto,
} from '@shared/types/catalogAdmin';

import { apiPage, apiRequest, type Page } from '@/lib/api/client';
import { attributesRoutes } from '@/lib/api/routes/attributes';
import { brandsRoutes } from '@/lib/api/routes/brands';
import { categoriesRoutes } from '@/lib/api/routes/categories';
import { taxClassesRoutes } from '@/lib/api/routes/taxClasses';

/**
 * Rows as the admin API returns them. Not in @clearwood/shared (the API maps Prisma rows
 * directly); fields the screens use only.
 */
export interface AttributeGroupRow {
  id: string;
  name: string;
  code: string;
  position: number;
  isActive: boolean;
}

export interface AttributeValueRow {
  id: string;
  attributeId: string;
  code: string;
  label: string;
  description: string | null;
  position: number;
  colorHex: string | null;
  swatchMediaId: string | null;
  numericValue: number | null;
  isActive: boolean;
  version: number;
}

export interface AttributeRow {
  id: string;
  code: string;
  name: string;
  groupId: string | null;
  inputType: string;
  dataType: string;
  unit: string | null;
  isVariantDefining: boolean;
  isFilterable: boolean;
  isSearchable: boolean;
  isRequired: boolean;
  isComparable: boolean;
  showInSwatch: boolean;
  position: number;
  helpText: string | null;
  isActive: boolean;
  version: number;
  values: AttributeValueRow[];
}

/** A category's own attribute link (`GET …/categories/{id}/attributes`): the attribute nested. */
export interface CategoryAttributeLink {
  attributeId: string;
  isRequired: boolean;
  isVariantDefining: boolean;
  isFilterable: boolean;
  position: number;
  attribute?: Pick<AttributeRow, 'id' | 'code' | 'name' | 'inputType'>;
}

export interface BrandRow {
  id: string;
  name: string;
  slug: string;
  logoMediaId: string | null;
  description: string | null;
  isActive: boolean;
  position: number;
  version: number;
  productCount?: number;
  updatedAt: string;
}

export interface TaxClassRow {
  id: string;
  code: string;
  name: string;
  rateBp: number;
  hsnCode: string | null;
  isDefault: boolean;
  isActive: boolean;
  updatedAt: string;
}

export interface SimpleQuery {
  page: number;
  limit: number;
  q?: string;
  order?: 'asc' | 'desc';
  sort?: string;
}

export const taxonomyKeys = {
  categories: ['categories'] as const,
  categoryList: (query: object) => [...taxonomyKeys.categories, 'list', query] as const,
  category: (id: string) => [...taxonomyKeys.categories, id] as const,
  categoryPart: (id: string, part: string, extra?: unknown) =>
    [...taxonomyKeys.categories, id, part, extra] as const,
  resolvedAttributes: (id: string) =>
    [...taxonomyKeys.categories, id, 'resolved-attributes'] as const,
  attributes: ['attributes'] as const,
  attributeList: (query: object) => [...taxonomyKeys.attributes, 'list', query] as const,
  allAttributes: () => [...taxonomyKeys.attributes, 'all'] as const,
  attribute: (id: string) => [...taxonomyKeys.attributes, id] as const,
  groups: () => [...taxonomyKeys.attributes, 'groups'] as const,
  brands: ['brands'] as const,
  brandList: (query: object) => [...taxonomyKeys.brands, 'list', query] as const,
  taxClasses: ['tax-classes'] as const,
};

export const categoriesApi = {
  list(
    query: SimpleQuery & { includeDeleted?: boolean; isActive?: boolean; parentId?: string },
    signal?: AbortSignal,
  ): Promise<Page<AdminCategoryDto>> {
    return apiPage(categoriesRoutes.list, { query: { ...query }, signal }) as Promise<
      Page<AdminCategoryDto>
    >;
  },
  async get(id: string, signal?: AbortSignal) {
    return (await apiRequest(categoriesRoutes.get, { params: { id }, signal }))
      .data as AdminCategoryDto;
  },
  async create(input: CategoryCreateInput, idempotencyKey: string) {
    return (await apiRequest(categoriesRoutes.create, { body: input, idempotencyKey }))
      .data as AdminCategoryDto;
  },
  async update(id: string, input: CategoryUpdateInput) {
    return (await apiRequest(categoriesRoutes.update, { params: { id }, body: input }))
      .data as AdminCategoryDto;
  },
  async deleteImpact(id: string, strategy: DeleteStrategy, signal?: AbortSignal) {
    return (
      await apiRequest(categoriesRoutes.deleteImpact, {
        params: { id },
        query: { strategy },
        signal,
      })
    ).data as CategoryDeleteImpactDto;
  },
  async remove(id: string, strategy: DeleteStrategy) {
    await apiRequest(categoriesRoutes.remove, { params: { id }, query: { strategy } });
  },
  async restore(id: string) {
    return (await apiRequest(categoriesRoutes.restore, { params: { id } }))
      .data as AdminCategoryDto;
  },
  async move(id: string, input: { parentId: string | null; position?: number; version: number }) {
    return (await apiRequest(categoriesRoutes.move, { params: { id }, body: input }))
      .data as AdminCategoryDto;
  },
  async reorder(items: { id: string; position: number }[]) {
    await apiRequest(categoriesRoutes.reorder, { body: { items } });
  },
  async bulk(ids: string[], action: 'ACTIVATE' | 'DEACTIVATE') {
    return (await apiRequest(categoriesRoutes.bulk, { body: { ids, action } })).data as {
      requested: number;
      updated: number;
    };
  },
  async redirects(id: string, signal?: AbortSignal) {
    return (await apiRequest(categoriesRoutes.redirects, { params: { id }, signal }))
      .data as SlugRedirectDto[];
  },
  products(id: string, page: number, signal?: AbortSignal): Promise<Page<AdminCategoryProductDto>> {
    return apiPage(categoriesRoutes.products, {
      params: { id },
      query: { page, limit: 50 },
      signal,
    }) as Promise<Page<AdminCategoryProductDto>>;
  },
  async reorderProducts(id: string, items: { id: string; position: number }[]) {
    await apiRequest(categoriesRoutes.reorderProducts, { params: { id }, body: { items } });
  },
  async attributes(id: string, signal?: AbortSignal) {
    return (await apiRequest(categoriesRoutes.attributes, { params: { id }, signal }))
      .data as CategoryAttributeLink[];
  },
  /** Own links plus inherited ones: exactly what a product with this primary category may use. */
  async resolvedAttributes(id: string, signal?: AbortSignal) {
    return (await apiRequest(categoriesRoutes.resolvedAttributes, { params: { id }, signal }))
      .data as ResolvedCategoryAttributeDto[];
  },
  async linkAttribute(id: string, input: CategoryAttributeUpsertInput) {
    await apiRequest(categoriesRoutes.linkAttribute, { params: { id }, body: input });
  },
  async unlinkAttribute(id: string, attributeId: string) {
    await apiRequest(categoriesRoutes.unlinkAttribute, { params: { id, attributeId } });
  },
};

export const attributesApi = {
  async groups(signal?: AbortSignal) {
    return (await apiRequest(attributesRoutes.groups, { signal })).data as AttributeGroupRow[];
  },
  async createGroup(input: AttributeGroupCreateInput) {
    return (await apiRequest(attributesRoutes.createGroup, { body: input }))
      .data as AttributeGroupRow;
  },
  async updateGroup(id: string, input: AttributeGroupUpdateInput) {
    return (await apiRequest(attributesRoutes.updateGroup, { params: { id }, body: input }))
      .data as AttributeGroupRow;
  },
  async removeGroup(id: string) {
    await apiRequest(attributesRoutes.removeGroup, { params: { id } });
  },
  list(
    query: SimpleQuery & { groupId?: string; isVariantDefining?: boolean },
    signal?: AbortSignal,
  ): Promise<Page<AttributeRow>> {
    return apiPage(attributesRoutes.list, { query: { ...query }, signal }) as Promise<
      Page<AttributeRow>
    >;
  },
  /** Every attribute with its values: small reference data shared by product editors. */
  async all(signal?: AbortSignal): Promise<AttributeRow[]> {
    const rows: AttributeRow[] = [];
    for (let page = 1; page <= 10; page += 1) {
      const result = await attributesApi.list(
        { page, limit: 100, sort: 'position', order: 'asc' },
        signal,
      );
      rows.push(...result.items);
      if (!result.meta.hasNext) break;
    }
    return rows;
  },
  async get(id: string, signal?: AbortSignal) {
    return (await apiRequest(attributesRoutes.get, { params: { id }, signal }))
      .data as AttributeRow;
  },
  async create(input: AttributeCreateInput) {
    return (await apiRequest(attributesRoutes.create, { body: input })).data as AttributeRow;
  },
  async update(id: string, input: AttributeUpdateInput) {
    return (await apiRequest(attributesRoutes.update, { params: { id }, body: input }))
      .data as AttributeRow;
  },
  async remove(id: string) {
    await apiRequest(attributesRoutes.remove, { params: { id } });
  },
  async reorder(items: { id: string; position: number }[]) {
    await apiRequest(attributesRoutes.reorder, { body: { items } });
  },
  async createValue(id: string, input: AttributeValueCreateInput) {
    return (await apiRequest(attributesRoutes.createValue, { params: { id }, body: input }))
      .data as AttributeValueRow;
  },
  async updateValue(valueId: string, input: AttributeValueUpdateInput) {
    return (await apiRequest(attributesRoutes.updateValue, { params: { valueId }, body: input }))
      .data as AttributeValueRow;
  },
  async removeValue(valueId: string) {
    await apiRequest(attributesRoutes.removeValue, { params: { valueId } });
  },
};

export const brandsApi = {
  list(query: SimpleQuery, signal?: AbortSignal): Promise<Page<BrandRow>> {
    return apiPage(brandsRoutes.list, { query: { ...query }, signal }) as Promise<Page<BrandRow>>;
  },
  async all(signal?: AbortSignal): Promise<BrandRow[]> {
    return (await brandsApi.list({ page: 1, limit: 100, sort: 'position', order: 'asc' }, signal))
      .items;
  },
  async create(input: BrandCreateInput) {
    return (await apiRequest(brandsRoutes.create, { body: input })).data as BrandRow;
  },
  async update(id: string, input: BrandUpdateInput) {
    return (await apiRequest(brandsRoutes.update, { params: { id }, body: input }))
      .data as BrandRow;
  },
  async remove(id: string) {
    await apiRequest(brandsRoutes.remove, { params: { id } });
  },
};

export const taxClassesApi = {
  async all(signal?: AbortSignal): Promise<TaxClassRow[]> {
    return (
      (await apiPage(taxClassesRoutes.list, {
        query: { page: 1, limit: 100 },
        signal,
      })) as Page<TaxClassRow>
    ).items;
  },
  async create(input: TaxClassCreateInput) {
    return (await apiRequest(taxClassesRoutes.create, { body: input })).data as TaxClassRow;
  },
  async update(id: string, input: TaxClassUpdateInput) {
    return (await apiRequest(taxClassesRoutes.update, { params: { id }, body: input }))
      .data as TaxClassRow;
  },
  async remove(id: string) {
    await apiRequest(taxClassesRoutes.remove, { params: { id } });
  },
};
