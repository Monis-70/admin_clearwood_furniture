/**
 * Generates src/config/limits/<module>.ts from the shared write schemas: for every exported object
 * schema, the most characters each string field takes (`maxLength`), so the admin's inputs and form
 * schemas take their limits from `shared`, never from a number typed by hand (L4, backend 2a470a8).
 *
 *   npm run limits:gen             write the files
 *   npm run limits:gen -- --check  fail when a file differs from the schemas (src/config/limits test)
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { z } from 'zod';

import * as auth from '../src/contracts/shared/schemas/auth';
import * as cart from '../src/contracts/shared/schemas/cart';
import * as catalog from '../src/contracts/shared/schemas/catalog';
import * as catalogAdmin from '../src/contracts/shared/schemas/catalogAdmin';
import * as cms from '../src/contracts/shared/schemas/cms';
import * as enquiry from '../src/contracts/shared/schemas/enquiry';
import * as fulfilment from '../src/contracts/shared/schemas/fulfilment';
import * as media from '../src/contracts/shared/schemas/media';
import * as order from '../src/contracts/shared/schemas/order';
import * as pricing from '../src/contracts/shared/schemas/pricing';
import * as storefront from '../src/contracts/shared/schemas/storefront';

export const MODULES: Readonly<Record<string, Record<string, unknown>>> = {
  auth,
  cart,
  catalog,
  catalogAdmin,
  cms,
  enquiry,
  fulfilment,
  media,
  order,
  pricing,
  storefront,
};

type Limits = { [field: string]: number | Limits };

/** The schema a wrapper (optional, nullable, default, refine, transform, pipe …) wraps. */
function unwrap(schema: z.ZodTypeAny): z.ZodTypeAny {
  let current = schema;
  for (;;) {
    if (current instanceof z.ZodOptional || current instanceof z.ZodNullable) {
      current = current.unwrap() as z.ZodTypeAny;
    } else if (current instanceof z.ZodDefault || current instanceof z.ZodCatch) {
      current = current._def.innerType as z.ZodTypeAny;
    } else if (current instanceof z.ZodEffects) {
      current = current.innerType() as z.ZodTypeAny;
    } else if (current instanceof z.ZodBranded) {
      current = current.unwrap() as z.ZodTypeAny;
    } else if (current instanceof z.ZodPipeline) {
      current = current._def.in as z.ZodTypeAny;
    } else if (current instanceof z.ZodReadonly) {
      current = current._def.innerType as z.ZodTypeAny;
    } else if (current instanceof z.ZodLazy) {
      current = current.schema as z.ZodTypeAny;
    } else {
      return current;
    }
  }
}

/** A string's limit; an object's fields' limits; a list's (or a record's) item limits. */
function limitsOf(schema: z.ZodTypeAny, depth = 0): number | Limits | null {
  if (depth > 12) return null;
  const inner = unwrap(schema);
  if (inner instanceof z.ZodString) return inner.maxLength ?? null;
  if (inner instanceof z.ZodArray) return limitsOf(inner.element as z.ZodTypeAny, depth + 1);
  if (inner instanceof z.ZodUnion) {
    // Text or a list of text (a collection rule's value): the limit its options agree on.
    const limits = (inner.options as z.ZodTypeAny[])
      .map((option) => limitsOf(option, depth + 1))
      .filter((limit) => limit !== null);
    const [first] = limits;
    return typeof first === 'number' && limits.every((limit) => limit === first) ? first : null;
  }
  if (inner instanceof z.ZodObject) {
    const out: Limits = {};
    for (const [key, field] of Object.entries(inner.shape as Record<string, z.ZodTypeAny>)) {
      const limit = limitsOf(field, depth + 1);
      if (limit !== null && !(typeof limit === 'object' && Object.keys(limit).length === 0)) {
        out[key] = limit;
      }
    }
    return out;
  }
  return null;
}

/** Every exported object schema of a module with at least one limited field, by limits name. */
export function moduleLimits(module: Record<string, unknown>): Record<string, Limits> {
  const out: Record<string, Limits> = {};
  for (const [name, value] of Object.entries(module).sort(([a], [b]) => a.localeCompare(b))) {
    if (!name.endsWith('Schema') || !(value instanceof z.ZodType)) continue;
    const limits = limitsOf(value as z.ZodTypeAny);
    if (limits && typeof limits === 'object' && Object.keys(limits).length > 0) {
      out[`${name.slice(0, -'Schema'.length)}Limits`] = limits;
    }
  }
  return out;
}

const render = (value: number | Limits, indent: string): string =>
  typeof value === 'number'
    ? String(value)
    : `{\n${Object.entries(value)
        .map(
          ([key, item]) =>
            `${indent}  ${/^[A-Za-z_$][\w$]*$/.test(key) ? key : `'${key}'`}: ${render(item, `${indent}  `)},`,
        )
        .join('\n')}\n${indent}}`;

export function renderModule(name: string, module: Record<string, unknown>): string {
  const body = Object.entries(moduleLimits(module))
    .map(([limitsName, limits]) => `export const ${limitsName} = ${render(limits, '')} as const;`)
    .join('\n\n');
  return `/*
 * Generated by \`npm run limits:gen\` (scripts/field-limits.ts) from
 * src/contracts/shared/schemas/${name}.ts: the most characters each field takes. Do not edit;
 * src/config/limits/limits.test.ts holds every file equal to the schemas.
 */

${body}
`;
}

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'src', 'config', 'limits');

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const check = process.argv.includes('--check');
  const stale: string[] = [];
  fs.mkdirSync(OUT, { recursive: true });
  for (const [name, module] of Object.entries(MODULES)) {
    const target = path.join(OUT, `${name}.ts`);
    const text = renderModule(name, module);
    const current = fs.existsSync(target)
      ? fs.readFileSync(target, 'utf8').replace(/\r\n/g, '\n')
      : null;
    if (check) {
      if (current !== text) stale.push(path.relative(ROOT, target));
    } else if (current !== text) {
      fs.writeFileSync(target, text);
    }
  }
  if (stale.length > 0) {
    console.error(`Field limits are out of date (run npm run limits:gen): ${stale.join(', ')}`);
    process.exit(1);
  }
  console.log(
    check
      ? 'Field limits match the shared schemas.'
      : `Field limits written to ${path.relative(ROOT, OUT)}.`,
  );
}
