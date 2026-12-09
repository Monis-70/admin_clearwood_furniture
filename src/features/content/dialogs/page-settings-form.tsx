'use client';

import { z } from 'zod';

import type { ConflictField } from '@/components/patterns/form/version-conflict-dialog';
import { pageUpdateLimits } from '@/config/limits/cms';

import {
  CheckField,
  EditorForm,
  FieldGrid,
  FormSection,
  SelectField,
  TextAreaField,
  TextField,
  optionalText,
  requiredText,
  textInput,
} from '../../catalog/form-kit';
import { contentApi, type CmsPage } from '../api';
import { PAGE_TYPE_LABELS, options } from '../model';

import { PAGE_SLUG_TAKEN, optionalLink, optionalMediaId, slugField } from './fields';
import { MediaField } from './form-fields';

const schema = z.object({
  title: requiredText(1, pageUpdateLimits.title, 'Title'),
  slug: slugField(pageUpdateLimits.slug),
  type: z.enum(['STANDARD', 'LANDING', 'POLICY', 'HOME', 'CATEGORY_LANDING', 'HELP']),
  template: optionalText(pageUpdateLimits.template),
  excerpt: optionalText(pageUpdateLimits.excerpt),
  heroMediaId: optionalMediaId(pageUpdateLimits.heroMediaId),
  ogMediaId: optionalMediaId(pageUpdateLimits.ogMediaId),
  seoTitle: optionalText(pageUpdateLimits.seoTitle),
  seoDescription: optionalText(pageUpdateLimits.seoDescription),
  seoKeywords: optionalText(pageUpdateLimits.seoKeywords),
  canonicalUrl: optionalLink(pageUpdateLimits.canonicalUrl),
  noIndex: z.boolean(),
});
type Values = z.input<typeof schema>;

const CONFLICT_FIELDS: readonly ConflictField<CmsPage>[] = [
  { key: 'title', label: 'Title' },
  { key: 'slug', label: 'URL slug' },
  { key: 'type', label: 'Type', format: (v) => PAGE_TYPE_LABELS[v as string] ?? String(v) },
  { key: 'template', label: 'Template' },
  { key: 'excerpt', label: 'Summary' },
  { key: 'heroMediaId', label: 'Header image' },
  { key: 'seoTitle', label: 'SEO title' },
  { key: 'seoDescription', label: 'SEO description' },
  { key: 'seoKeywords', label: 'Keywords' },
  { key: 'canonicalUrl', label: 'Canonical address' },
  { key: 'ogMediaId', label: 'Sharing image' },
  { key: 'noIndex', label: 'Hide from search engines' },
];

/** Page details and SEO fields; saved with the page version, so a parallel edit is refused. */
export function PageSettingsForm({
  page,
  readOnly,
  onSaved,
}: {
  page: CmsPage;
  readOnly: boolean;
  onSaved(page: CmsPage): void;
}) {
  return (
    <EditorForm<Values, z.output<typeof schema>, CmsPage>
      key={`${page.id}:${page.version}`}
      schema={schema}
      // The form is keyed by version: without the comparison a refused save would re-read the
      // page, rebuild the form from their version and drop the edit without a word (UX-36).
      conflict={{
        fields: CONFLICT_FIELDS,
        yours: (values) => values as Partial<CmsPage>,
        loadLatest: () => contentApi.page(page.id),
        onReload: onSaved,
      }}
      defaultValues={{
        title: page.title,
        slug: page.slug,
        type: page.type as Values['type'],
        template: textInput(page.template),
        excerpt: textInput(page.excerpt),
        heroMediaId: textInput(page.heroMediaId),
        ogMediaId: textInput(page.ogMediaId),
        seoTitle: textInput(page.seoTitle),
        seoDescription: textInput(page.seoDescription),
        seoKeywords: textInput(page.seoKeywords),
        canonicalUrl: textInput(page.canonicalUrl),
        noIndex: page.noIndex,
      }}
      limits={pageUpdateLimits}
      words={{ SLUG_TAKEN: PAGE_SLUG_TAKEN }}
      successMessage="Page settings saved"
      readOnly={
        readOnly ? (
          <p className="text-sm text-muted-foreground">
            Changing pages needs the cms.page.update permission.
          </p>
        ) : undefined
      }
      onSubmit={async (values) => {
        onSaved(await contentApi.updatePage(page.id, { ...values, version: page.version }));
      }}
    >
      <FormSection title="Page">
        <FieldGrid>
          <TextField<Values> name="title" label="Title" required />
          <TextField<Values>
            name="slug"
            label="URL slug"
            required
            description={
              page.isSystem
                ? 'The storefront relies on this page; change the slug with care.'
                : undefined
            }
          />
          <SelectField<Values> name="type" label="Type" options={options(PAGE_TYPE_LABELS)} />
          <TextField<Values> name="template" label="Template" description="Optional layout name." />
        </FieldGrid>
        <TextAreaField<Values> name="excerpt" label="Summary" rows={2} />
        <MediaField<Values> name="heroMediaId" label="Header image" />
      </FormSection>
      <FormSection title="Search engines and sharing">
        <TextField<Values> name="seoTitle" label="SEO title" description="Empty: the page title." />
        <TextAreaField<Values> name="seoDescription" label="SEO description" rows={2} />
        <TextField<Values> name="seoKeywords" label="Keywords" />
        <TextField<Values>
          name="canonicalUrl"
          label="Canonical address"
          description="Only when this page duplicates another address."
        />
        <MediaField<Values> name="ogMediaId" label="Sharing image" />
        <CheckField<Values>
          name="noIndex"
          label="Hide from search engines"
          description="Asks search engines not to list this page; it also leaves the sitemap."
        />
      </FormSection>
    </EditorForm>
  );
}
