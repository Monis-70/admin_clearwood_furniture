'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';

import { leadFormKeySchema } from '@shared/schemas/catalogAdmin';
import {
  TYPICAL_ETA_DAYS_SETTING,
  typicalEtaDaysSchema,
  type TypicalEtaDays,
} from '@shared/schemas/cms';

import { PageHeader } from '@/components/patterns/page-header';
import { ErrorState, SectionLoader } from '@/components/patterns/states';
import { Alert } from '@/components/ui/alert';
import { contentRoutes } from '@/lib/api/routes/content';
import { usePermissions } from '@/lib/permissions/use-permissions';
import { cachePolicy } from '@/lib/query/policies';

import {
  CheckField,
  EditorForm,
  FieldGrid,
  FormProblem,
  FormSection,
  NumberField,
  TextAreaField,
  TextField,
} from '../catalog/form-kit';

import { contentApi, contentKeys, type SiteSettings } from './api';
import { MediaField } from './dialogs/form-fields';
import { SitemapCard } from './sitemap-card';
import { UspLinesCard } from './usp-lines-card';

const text = (max: number) => z.string().trim().max(max, `Use at most ${max} characters`);

/** An optional setting with a shared rule: empty removes it, anything else is checked in the rule's words. */
const optionalSetting = (rule: z.ZodTypeAny) =>
  z
    .string()
    .trim()
    .superRefine((value, ctx) => {
      if (value === '') return;
      const parsed = rule.safeParse(value);
      if (!parsed.success)
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: parsed.error.issues[0]!.message });
    });

/** The keys the API lets the content screen write (content.service WRITABLE_SETTINGS). */
const settingsShape = {
  site__contact_phone: text(40),
  site__whatsapp_number: text(20),
  site__support_email: text(160),
  site__address: text(400),
  site__gstin_display: text(20),
  site__business_hours: text(300),
  site__social__instagram: text(300),
  site__social__facebook: text(300),
  site__social__youtube: text(300),
  site__social__pinterest: text(300),
  site__social__linkedin: text(300),
  site__announcement_enabled: z.boolean(),
  site__newsletter_enabled: z.boolean(),
  seo__default_title_template: text(200),
  seo__default_description: text(400),
  seo__og_default_media_id: text(40),
  seo__robots_extra: text(2_000),
  seo__google_site_verification: text(200),
  cms__whitelisted_iframe_hosts: text(1_000),
  /** BC-35 (OPTIONAL_SETTINGS): `null` removes it. */
  checkout__assisted_enquiry_form: optionalSetting(leadFormKeySchema),
};
type Key = keyof typeof settingsShape;
const KEYS = Object.keys(settingsShape) as Key[];
const BOOLEAN_KEYS = new Set<Key>(['site__announcement_enabled', 'site__newsletter_enabled']);
const NULL_WHEN_EMPTY = new Set<Key>(['checkout__assisted_enquiry_form']);

const WHOLE_DAYS = /^\d+$/;
type EtaField = 'etaMin' | 'etaMax';

/**
 * BC-38: "Typical delivery time" is one setting, `{ min, max }`. Both fields empty removes it;
 * otherwise the shared rule decides, and its own message is shown on the field it names.
 */
function readEta(
  from: string,
  to: string,
): { value: TypicalEtaDays | null; issues: { field: EtaField; message: string }[] } {
  const min = from.trim();
  const max = to.trim();
  if (min === '' && max === '') return { value: null, issues: [] };
  const typed = [
    ...(min !== '' && !WHOLE_DAYS.test(min) ? [{ field: 'etaMin' as const }] : []),
    ...(max !== '' && !WHOLE_DAYS.test(max) ? [{ field: 'etaMax' as const }] : []),
  ];
  if (typed.length > 0)
    return {
      value: null,
      issues: typed.map(({ field }) => ({ field, message: 'Enter whole days' })),
    };
  const parsed = typicalEtaDaysSchema.safeParse({
    ...(min !== '' ? { min: Number(min) } : {}),
    ...(max !== '' ? { max: Number(max) } : {}),
  });
  if (parsed.success) return { value: parsed.data, issues: [] };
  return {
    value: null,
    issues: parsed.error.issues.map((issue) => ({
      field: issue.path[0] === 'max' ? 'etaMax' : 'etaMin',
      message: issue.message,
    })),
  };
}

const schema = z
  .object({ ...settingsShape, etaMin: z.string(), etaMax: z.string() })
  .superRefine((values, ctx) => {
    for (const { field, message } of readEta(values.etaMin, values.etaMax).issues) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: [field], message });
    }
  });
type Values = z.infer<typeof schema>;

/** Form field names use "__" because react-hook-form reads dots as nesting. */
const apiKey = (field: Key) => field.replace(/__/g, '.');
/** A 422 names the API key; these put its message on the field that edits it. */
const ALIASES: Readonly<Record<string, string>> = {
  ...Object.fromEntries(KEYS.map((key) => [apiKey(key), key])),
  [TYPICAL_ETA_DAYS_SETTING]: 'etaMin',
  [`${TYPICAL_ETA_DAYS_SETTING}.min`]: 'etaMin',
  [`${TYPICAL_ETA_DAYS_SETTING}.max`]: 'etaMax',
};
/** The stored list; a missing or scalar value starts an empty one. */
const uspLines = (value: SiteSettings[string] | undefined): string[] =>
  Array.isArray(value) ? value.filter((line) => typeof line === 'string') : [];
/** The stored estimate, or null when it is not set. */
const storedEta = (settings: SiteSettings): TypicalEtaDays | null => {
  const parsed = typicalEtaDaysSchema.safeParse(settings[TYPICAL_ETA_DAYS_SETTING]);
  return parsed.success ? parsed.data : null;
};

function toForm(settings: SiteSettings): Values {
  const eta = storedEta(settings);
  return {
    ...(Object.fromEntries(
      KEYS.map((key) => {
        const v = settings[apiKey(key)];
        return [
          key,
          BOOLEAN_KEYS.has(key)
            ? v === true || v === 'true'
            : v === null || v === undefined || typeof v === 'object'
              ? ''
              : String(v),
        ];
      }),
    ) as Omit<Values, EtaField>),
    etaMin: eta ? String(eta.min) : '',
    etaMax: eta ? String(eta.max) : '',
  };
}

/** Loaded by the site settings screen after the page, so the form stack is not in its first load. */
export function SiteSettingsForm() {
  const { canCall } = usePermissions();
  const queryClient = useQueryClient();
  const settings = useQuery({
    queryKey: contentKeys.settings(),
    queryFn: ({ signal }) => contentApi.settings(signal),
    ...cachePolicy.config,
  });
  const canEdit = canCall(contentRoutes.updateSettings);

  return (
    <>
      <PageHeader
        title="Site & SEO settings"
        description="Contact details, social links and search-engine defaults used across the storefront."
      />
      {settings.isPending ? (
        <SectionLoader label="Loading settings…" />
      ) : settings.error ? (
        <ErrorState error={settings.error} onRetry={() => void settings.refetch()} />
      ) : (
        <div className="flex flex-col gap-6">
          <EditorForm
            key={JSON.stringify(toForm(settings.data))}
            schema={schema}
            defaultValues={toForm(settings.data)}
            aliases={ALIASES}
            successMessage="Settings saved"
            readOnly={
              canEdit ? undefined : (
                <Alert tone="info" title="Read-only">
                  Changing these needs the system.setting.update permission.
                </Alert>
              )
            }
            onSubmit={async (values) => {
              const before = toForm(settings.data);
              const changed: SiteSettings = Object.fromEntries(
                KEYS.filter((key) => values[key] !== before[key]).map((key) => [
                  apiKey(key),
                  NULL_WHEN_EMPTY.has(key) && values[key] === '' ? null : values[key],
                ]),
              );
              const eta = readEta(values.etaMin, values.etaMax).value;
              if (JSON.stringify(eta) !== JSON.stringify(storedEta(settings.data))) {
                changed[TYPICAL_ETA_DAYS_SETTING] = eta;
              }
              if (Object.keys(changed).length === 0) throw new FormProblem(['Nothing changed.']);
              const saved = await contentApi.updateSettings(changed);
              queryClient.setQueryData(contentKeys.settings(), saved);
            }}
          >
            <FormSection title="Contact" description="Leave it empty to remove it from the site.">
              <FieldGrid>
                <TextField<Values> name="site__contact_phone" label="Phone" />
                <TextField<Values>
                  name="site__whatsapp_number"
                  label="WhatsApp number"
                  description="Digits with country code, e.g. 919876543210."
                />
                <TextField<Values> name="site__support_email" label="Support email" type="email" />
                <TextField<Values> name="site__gstin_display" label="GSTIN shown in the footer" />
              </FieldGrid>
              <TextAreaField<Values> name="site__address" label="Address" rows={2} />
              <TextField<Values> name="site__business_hours" label="Business hours" />
            </FormSection>
            <FormSection title="Social links">
              <FieldGrid>
                <TextField<Values> name="site__social__instagram" label="Instagram" />
                <TextField<Values> name="site__social__facebook" label="Facebook" />
                <TextField<Values> name="site__social__youtube" label="YouTube" />
                <TextField<Values> name="site__social__pinterest" label="Pinterest" />
                <TextField<Values> name="site__social__linkedin" label="LinkedIn" />
              </FieldGrid>
            </FormSection>
            <FormSection title="Storefront features">
              <FieldGrid>
                <CheckField<Values>
                  name="site__announcement_enabled"
                  label="Show the announcement bar"
                  description="Announcements are managed under Content › Announcements."
                />
                <CheckField<Values>
                  name="site__newsletter_enabled"
                  label="Show newsletter sign-up"
                />
              </FieldGrid>
            </FormSection>
            <FormSection title="Checkout and delivery">
              <TextField<Values>
                name="checkout__assisted_enquiry_form"
                label="Assisted-order enquiry form"
                description="The lead form key the checkout's assisted-order panel offers, for example bulk-order. Leave it empty to remove the setting."
              />
              <fieldset className="flex flex-col gap-2">
                <legend className="text-sm font-medium">Typical delivery time</legend>
                <p className="text-sm text-muted-foreground">
                  Shown until a pincode gives the exact estimate. Leave both empty to remove it.
                </p>
                <FieldGrid>
                  <NumberField<Values> name="etaMin" label="From (days)" />
                  <NumberField<Values> name="etaMax" label="To (days)" />
                </FieldGrid>
              </fieldset>
            </FormSection>
            <FormSection title="Search engines">
              <TextField<Values>
                name="seo__default_title_template"
                label="Title template"
                description='"%s" is replaced by the page title, e.g. "%s | ClearWood".'
              />
              <TextAreaField<Values>
                name="seo__default_description"
                label="Default description"
                rows={2}
              />
              <MediaField<Values>
                name="seo__og_default_media_id"
                label="Default sharing image"
                description="Used when a page has no image of its own."
              />
              <FieldGrid>
                <TextField<Values>
                  name="seo__google_site_verification"
                  label="Google site verification code"
                />
                <TextField<Values>
                  name="cms__whitelisted_iframe_hosts"
                  label="Allowed video hosts"
                  description="Comma-separated, e.g. www.youtube.com,player.vimeo.com"
                />
              </FieldGrid>
              <TextAreaField<Values>
                name="seo__robots_extra"
                label="Extra robots.txt lines"
                rows={3}
              />
            </FormSection>
          </EditorForm>
          {settings.data['site.usp_lines'] !== undefined ? (
            <UspLinesCard
              key={JSON.stringify(settings.data['site.usp_lines'])}
              lines={uspLines(settings.data['site.usp_lines'])}
              canEdit={canEdit}
            />
          ) : null}
          {canCall(contentRoutes.rebuildSitemap) ? <SitemapCard /> : null}
        </div>
      )}
    </>
  );
}
