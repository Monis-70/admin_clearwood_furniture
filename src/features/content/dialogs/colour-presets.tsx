'use client';

import { useFormContext, useWatch, type FieldPath, type FieldValues } from 'react-hook-form';

import { cn } from '@/lib/utils';

/**
 * The shop's background-and-text pairs, as the storefront's HOME_CMS_RECIPE §5 names them (its
 * design direction A; 14C V22, D106). Each passes WCAG AA for its words. They change only if the
 * owner picks another direction.
 */
export const COLOUR_PAIRS = [
  { name: 'The quiet default', use: 'Most announcements', background: '#F2ECE3', text: '#1E1A16' },
  {
    name: 'A firm notice',
    use: 'Holidays, delivery changes',
    background: '#1E1A16',
    text: '#FAF7F2',
  },
  {
    name: 'The workshop’s voice',
    use: 'Stories, launches',
    background: '#2A211B',
    text: '#F5EFE6',
  },
  { name: 'An offer or a call to act', use: 'Sparingly', background: '#8F4A2B', text: '#FFFFFF' },
  { name: 'A warm aside', use: null, background: '#8A5A3B', text: '#FFFFFF' },
] as const;

const same = (typed: unknown, hex: string) =>
  typeof typed === 'string' && typed.trim().toLowerCase() === hex.toLowerCase();

/** One click sets both colour fields to one of the pairs; any colour can still be typed. */
export function ColourPresets<T extends FieldValues>({
  background,
  text,
}: {
  background: FieldPath<T>;
  text: FieldPath<T>;
}) {
  const { control, setValue } = useFormContext<T>();
  const [typedBackground, typedText] = useWatch({ control, name: [background, text] });
  const set = (name: FieldPath<T>, hex: string) =>
    setValue(name, hex as never, { shouldDirty: true, shouldValidate: true });
  return (
    <fieldset className="flex flex-col gap-1.5">
      <legend className="text-sm font-medium">Colour presets</legend>
      <p className="text-xs text-muted-foreground">
        The shop’s own pairs: one click sets the background and the text colour. You can still type
        any colour below.
      </p>
      <div className="flex flex-wrap gap-2">
        {COLOUR_PAIRS.map((pair) => {
          const chosen = same(typedBackground, pair.background) && same(typedText, pair.text);
          return (
            <button
              key={pair.name}
              type="button"
              aria-pressed={chosen}
              title={`${pair.background} with ${pair.text} text`}
              onClick={() => {
                set(background, pair.background);
                set(text, pair.text);
              }}
              className={cn(
                'flex min-h-11 items-center gap-2 rounded-md border bg-card px-2 py-1.5 text-left text-sm transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none lg:min-h-9',
                chosen && 'border-primary ring-2 ring-primary/30',
              )}
            >
              <span
                aria-hidden
                className="flex size-8 shrink-0 items-center justify-center rounded border text-xs font-semibold"
                style={{ backgroundColor: pair.background, color: pair.text }}
              >
                Aa
              </span>
              <span className="flex flex-col">
                <span className="font-medium">{pair.name}</span>
                {pair.use ? (
                  <span className="text-xs text-muted-foreground">{pair.use}</span>
                ) : null}
              </span>
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}
