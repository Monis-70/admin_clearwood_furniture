'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { FormProvider, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';

import type { AdminProductDetailDto, AdminVariantDto } from '@shared/types/catalogAdmin';

import { FormAlert } from '@/components/patterns/form/form-field';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { NativeSelect } from '@/components/ui/native-select';
import { variantCreateLimits } from '@/config/limits/catalogAdmin';
import { hasCode } from '@/lib/api/errors';
import { categoriesRoutes } from '@/lib/api/routes/categories';
import { notifySuccess } from '@/lib/notify';
import { usePermissions } from '@/lib/permissions/use-permissions';
import { cachePolicy } from '@/lib/query/policies';
import { applyServerErrors, fieldPaths } from '@/lib/validation/server-errors';

import {
  CheckField,
  FieldGrid,
  FormLimits,
  MoneyField,
  NumberField,
  TextField,
  intInput,
  optionalInt,
  optionalRupees,
  optionalText,
  paiseInput,
  requiredInt,
  textInput,
} from '../../form-kit';
import { useCategoryOptions } from '../../lookups';
import { categoriesApi, taxonomyKeys, type AttributeRow } from '../../taxonomy/api';
import { productKeys, variantsApi } from '../api';

const schema = z.object({
  sku: z.string().trim().max(variantCreateLimits.sku),
  name: optionalText(variantCreateLimits.name),
  pricePaise: optionalRupees('Price'),
  compareAtPricePaise: optionalRupees('Compare-at price'),
  costPricePaise: optionalRupees('Cost price'),
  lowStockThreshold: requiredInt(0, 100_000, 'Low-stock level'),
  allowBackorder: z.boolean(),
  isActive: z.boolean(),
  barcode: optionalText(variantCreateLimits.barcode),
  weightGrams: optionalInt(0, 10_000_000, 'Weight'),
  leadTimeDays: optionalInt(0, 365, 'Lead time'),
  openingStock: optionalInt(0, 1_000_000, 'Opening stock'),
});
type Values = z.input<typeof schema>;

const attributeOption = (attribute: AttributeRow) => (
  <option key={attribute.id} value={attribute.id}>
    {attribute.name}
  </option>
);

/**
 * Add or edit one variant. Options are chosen from the attribute values (one per option); the
 * API refuses a combination that already exists (409 VARIANT_COMBINATION_EXISTS) and a stale edit
 * (409 STALE_RESOURCE), and both are explained here.
 */
export function VariantDialog({
  product,
  variant,
  attributes,
  options,
  onClose,
  onSaved,
}: {
  product: AdminProductDetailDto;
  variant: AdminVariantDto | null;
  attributes: readonly AttributeRow[];
  options: readonly AttributeRow[];
  onClose(): void;
  onSaved(): void;
}) {
  const queryClient = useQueryClient();
  const { canCall } = usePermissions();
  const creating = variant === null;
  const choices = options.length > 0 ? options : [];
  // UX-51: a new product's first option is offered from what the API accepts, the options its
  // primary category defines first (variant-defining there), then the attributes that are
  // variant-defining everywhere.
  const offering = creating && options.length === 0;
  const primary = product.categories.find((c) => c.isPrimary)?.categoryId ?? null;
  const resolved = useQuery({
    queryKey: taxonomyKeys.resolvedAttributes(primary ?? '-'),
    queryFn: ({ signal }) => categoriesApi.resolvedAttributes(primary!, signal),
    enabled: offering && Boolean(primary) && canCall(categoriesRoutes.resolvedAttributes),
    ...cachePolicy.detail,
  });
  const forCategory = new Set(
    (resolved.data ?? []).filter((row) => row.isVariantDefiningForCategory).map((row) => row.id),
  );
  const tree = useCategoryOptions(forCategory.size > 0);
  const categoryName =
    (tree.data ?? []).find((row) => row.id === primary)?.name ?? "this product's category";
  const variantDefining = attributes.filter(
    (a) => a.isActive && (a.isVariantDefining || forCategory.has(a.id)),
  );
  const [extra, setExtra] = useState<string[]>([]);
  const optionList = [
    ...choices,
    ...variantDefining.filter((a) => extra.includes(a.id) && !choices.includes(a)),
  ];
  const [picked, setPicked] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      (variant?.attributeValues ?? []).map((v) => [v.attributeId, v.attributeValueId]),
    ),
  );
  const [submitError, setSubmitError] = useState<unknown>(null);
  const [messages, setMessages] = useState<string[]>([]);

  const form = useForm<Values, unknown, z.output<typeof schema>>({
    resolver: zodResolver(schema),
    defaultValues: {
      sku: variant?.sku ?? '',
      name: textInput(variant?.name),
      pricePaise: paiseInput(variant?.pricePaise),
      compareAtPricePaise: paiseInput(variant?.compareAtPricePaise),
      costPricePaise: paiseInput(variant?.costPricePaise),
      lowStockThreshold: intInput(variant?.lowStockThreshold ?? 0),
      allowBackorder: variant?.allowBackorder ?? false,
      isActive: variant?.isActive ?? true,
      barcode: textInput(variant?.barcode),
      weightGrams: intInput(variant?.weightGrams),
      leadTimeDays: intInput(variant?.leadTimeDays),
      openingStock: '',
    },
  });
  const missing = optionList.filter((attribute) => !picked[attribute.id]);

  const submit = form.handleSubmit(async (values) => {
    setSubmitError(null);
    setMessages([]);
    const attributeValues = optionList
      .filter((attribute) => picked[attribute.id])
      .map((attribute) => ({ attributeId: attribute.id, attributeValueId: picked[attribute.id]! }));
    const { openingStock, sku, ...rest } = values;
    try {
      if (creating) {
        await variantsApi.create(product.id, {
          ...rest,
          ...(sku ? { sku } : {}),
          attributeValues,
          ...(openingStock !== null ? { openingStock } : {}),
          position: product.variants.length,
          isDefault: product.variants.length === 0,
        });
        notifySuccess('Variant added');
      } else {
        await variantsApi.update(product.id, variant.id, {
          ...rest,
          ...(sku ? { sku } : {}),
          attributeValues,
          version: variant.version,
        });
        notifySuccess('Variant saved');
      }
      onSaved();
      onClose();
    } catch (error) {
      if (hasCode(error, 'STALE_RESOURCE')) {
        void queryClient.invalidateQueries({ queryKey: productKeys.detail(product.id) });
      }
      const mapped = applyServerErrors(error, form.setError, {
        fields: fieldPaths(form.getValues()),
      });
      if (mapped && Object.keys(mapped.fields).length > 0) setMessages(mapped.form);
      else setSubmitError(error);
    }
  });

  const addable = variantDefining.filter((a) => !optionList.includes(a));
  const ownAddable = addable.filter((a) => forCategory.has(a.id));
  const otherAddable = addable.filter((a) => !forCategory.has(a.id));

  return (
    <Dialog
      open
      onOpenChange={(open) => (open || form.formState.isSubmitting ? undefined : onClose())}
    >
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{creating ? 'Add a variant' : `Edit ${variant.sku}`}</DialogTitle>
          <DialogDescription>
            {creating
              ? 'Choose its options. Leave the SKU empty to generate one; leave the price empty to use the base price.'
              : 'Changes apply to this variant only.'}
          </DialogDescription>
        </DialogHeader>
        <FormProvider {...form}>
          <FormLimits limits={variantCreateLimits}>
            <form onSubmit={submit} noValidate className="flex flex-col gap-4">
              <FormAlert error={submitError} messages={messages} />
              {hasCode(submitError, 'STALE_RESOURCE') ? (
                <p className="text-sm">
                  The product was reloaded with the latest variants. Close this dialog and open the
                  variant again to see the current values.
                </p>
              ) : null}
              <fieldset className="flex flex-col gap-3 rounded-md border p-3">
                <legend className="px-1 text-sm font-medium">Options</legend>
                {optionList.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    No options: this variant is the product itself. Add an option to sell versions.
                  </p>
                ) : (
                  <div className="grid gap-3 sm:grid-cols-2">
                    {optionList.map((attribute) => (
                      <div key={attribute.id} className="flex flex-col gap-1.5">
                        <Label htmlFor={`opt-${attribute.id}`}>{attribute.name}</Label>
                        <NativeSelect
                          id={`opt-${attribute.id}`}
                          value={picked[attribute.id] ?? ''}
                          aria-invalid={!picked[attribute.id] || undefined}
                          onChange={(event) =>
                            setPicked((current) => ({
                              ...current,
                              [attribute.id]: event.target.value,
                            }))
                          }
                        >
                          <option value="">Choose {attribute.name.toLowerCase()}</option>
                          {attribute.values
                            .filter((value) => value.isActive || picked[attribute.id] === value.id)
                            .map((value) => (
                              <option key={value.id} value={value.id}>
                                {value.label}
                              </option>
                            ))}
                        </NativeSelect>
                      </div>
                    ))}
                  </div>
                )}
                {offering && addable.length > 0 ? (
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="add-option">Add an option</Label>
                    <NativeSelect
                      id="add-option"
                      value=""
                      onChange={(event) =>
                        event.target.value && setExtra((c) => [...c, event.target.value])
                      }
                    >
                      <option value="">Choose an attribute…</option>
                      {ownAddable.length > 0 ? (
                        <>
                          <optgroup label={`For ${categoryName}`}>
                            {ownAddable.map(attributeOption)}
                          </optgroup>
                          {otherAddable.length > 0 ? (
                            <optgroup label="Other attributes">
                              {otherAddable.map(attributeOption)}
                            </optgroup>
                          ) : null}
                        </>
                      ) : (
                        addable.map(attributeOption)
                      )}
                    </NativeSelect>
                  </div>
                ) : null}
              </fieldset>
              <FieldGrid>
                <TextField<Values>
                  name="sku"
                  label="SKU"
                  description={creating ? 'Optional' : undefined}
                />
                <TextField<Values>
                  name="name"
                  label="Display name"
                  description="e.g. Beige / Cotton"
                />
              </FieldGrid>
              <FieldGrid columns={3}>
                {/* UX-51: an empty price falls back to the base price, so that is the hint, not "0". */}
                <MoneyField<Values>
                  name="pricePaise"
                  label="Price"
                  description="Empty: base price"
                  placeholder={paiseInput(product.basePricePaise)}
                />
                <MoneyField<Values>
                  name="compareAtPricePaise"
                  label="Compare-at price"
                  placeholder=""
                />
                <MoneyField<Values> name="costPricePaise" label="Cost price" placeholder="" />
              </FieldGrid>
              <FieldGrid columns={3}>
                {creating ? (
                  <NumberField<Values>
                    name="openingStock"
                    label="Opening stock"
                    description="Recorded in the stock history."
                  />
                ) : null}
                <NumberField<Values> name="lowStockThreshold" label="Low-stock level" required />
                <NumberField<Values> name="leadTimeDays" label="Lead time" unit="days" />
              </FieldGrid>
              <FieldGrid>
                <NumberField<Values> name="weightGrams" label="Weight" unit="grams" />
                <TextField<Values> name="barcode" label="Barcode" />
              </FieldGrid>
              <FieldGrid>
                <CheckField<Values>
                  name="allowBackorder"
                  label="Allow back-orders"
                  description="Customers can order when it is out of stock."
                />
                <CheckField<Values>
                  name="isActive"
                  label="Active"
                  description="Inactive variants are not sold."
                />
              </FieldGrid>
              {/* UX-51: the actions stay in view however far the form scrolls. */}
              <div className="sticky bottom-0 z-10 -mx-6 -mb-6 flex flex-col gap-1 border-t bg-card px-6 py-3">
                <DialogFooter>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={onClose}
                    disabled={form.formState.isSubmitting}
                  >
                    Cancel
                  </Button>
                  <Button
                    type="submit"
                    loading={form.formState.isSubmitting}
                    disabled={missing.length > 0}
                  >
                    {creating ? 'Add variant' : 'Save variant'}
                  </Button>
                </DialogFooter>
                {missing.length > 0 ? (
                  <p role="status" className="text-right text-xs text-muted-foreground">
                    Choose a value for: {missing.map((a) => a.name).join(', ')}.
                  </p>
                ) : null}
              </div>
            </form>
          </FormLimits>
        </FormProvider>
      </DialogContent>
    </Dialog>
  );
}
