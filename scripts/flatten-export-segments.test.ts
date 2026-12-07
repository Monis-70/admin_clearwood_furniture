import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { flattenSegments } from './flatten-export-segments.mjs';

const roots: string[] = [];

function exportTree(files: string[]): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-export-'));
  roots.push(root);
  for (const file of files) {
    const full = path.join(root, ...file.split('/'));
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, file);
  }
  return root;
}

function listFiles(root: string): string[] {
  const found: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else found.push(path.relative(root, full).split(path.sep).join('/'));
    }
  };
  walk(root);
  return found.sort();
}

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

describe('flattenSegments (vercel/next.js#92339)', () => {
  it('gives nested segment files the flat names the router asks for', () => {
    const root = exportTree([
      'customers.html',
      'customers/__next._tree.txt',
      'customers/__next.!KGFwcCk/customers/__PAGE__.txt',
      'customers/view/__next.!KGFwcCk/customers/view/__PAGE__.txt',
      '__next._full.txt',
    ]);

    expect(flattenSegments(root)).toBe(2);
    expect(listFiles(root)).toEqual([
      '__next._full.txt',
      'customers.html',
      'customers/__next.!KGFwcCk.customers.__PAGE__.txt',
      'customers/__next._tree.txt',
      'customers/view/__next.!KGFwcCk.customers.view.__PAGE__.txt',
    ]);
    expect(
      fs.readFileSync(
        path.join(root, 'customers', '__next.!KGFwcCk.customers.__PAGE__.txt'),
        'utf8',
      ),
    ).toBe('customers/__next.!KGFwcCk/customers/__PAGE__.txt');
  });

  it('leaves an export built with flat names alone', () => {
    const root = exportTree(['orders/__next.!KGFwcCk.orders.__PAGE__.txt', 'orders.html']);
    expect(flattenSegments(root)).toBe(0);
    expect(listFiles(root)).toEqual(['orders.html', 'orders/__next.!KGFwcCk.orders.__PAGE__.txt']);
  });
});
