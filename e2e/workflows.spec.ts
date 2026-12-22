import { crc32, deflateSync } from 'node:zlib';

import type { Locator, Page } from '@playwright/test';

import { expect, settle, signIn, superAdmin, test, type FakeApi } from './fake-api';
import { NOW } from './fixtures/kit';
import { SEARCH_COUNTS } from './fixtures/system';

/*
 * The top workflows end to end (Pass 4, U5), on the fake API's fixture world (a fresh world per
 * test). Every operator action is one recorded step: a click, a field filled, an option chosen.
 * The count is asserted, so a change that adds a step fails here, and the steps are attached to
 * the report. The order flow is also done with the keyboard only (Tab, Enter, arrows, typing).
 */

class Steps {
  readonly done: string[] = [];

  async run(what: string, action: () => Promise<unknown>) {
    this.done.push(what);
    await action();
  }

  report(expected: number) {
    test.info().annotations.push({
      type: 'steps',
      description: `${this.done.length}: ${this.done.join(' → ')}`,
    });
    expect(this.done, this.done.join(' → ')).toHaveLength(expected);
  }
}

async function start(page: Page, api: FakeApi) {
  const admin = superAdmin();
  api.accounts = [admin];
  await page.clock.setFixedTime(NOW);
  await page.goto('/login');
  await signIn(page, admin.email, admin.password);
  await page.waitForURL((url) => !url.pathname.startsWith('/login'));
  return admin;
}

/** Moves focus with Tab until `target` has it: proof that it is reachable by keyboard. */
async function tabTo(page: Page, target: Locator, max = 150) {
  await target.waitFor();
  for (let i = 0; i < max; i += 1) {
    if (await target.evaluate((el) => el === document.activeElement)) return;
    await page.keyboard.press('Tab');
  }
  throw new Error(`Tab never reached ${target.toString()}`);
}

async function pressKey(page: Page, target: Locator) {
  await tabTo(page, target);
  await page.keyboard.press('Enter');
}

async function typeKey(page: Page, target: Locator, text: string) {
  await tabTo(page, target);
  await page.keyboard.type(text);
}

/** A native select changed with the arrow keys only. */
async function chooseKey(page: Page, select: Locator, label: string) {
  await tabTo(page, select);
  const labels = await select.locator('option').allTextContents();
  const want = labels.indexOf(label);
  expect(want, `option "${label}"`).toBeGreaterThanOrEqual(0);
  for (let guard = 0; guard < labels.length + 1; guard += 1) {
    const now = await select.evaluate((el: HTMLSelectElement) => el.selectedIndex);
    if (now === want) return;
    await page.keyboard.press(now < want ? 'ArrowDown' : 'ArrowUp');
  }
  throw new Error(`could not choose "${label}"`);
}

/** A plain PNG of `size`×`size` pixels: big enough for the 1000 px product-image minimum. */
function png(size: number): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header.set([8, 2, 0, 0, 0], 8); // 8-bit RGB
  const row = Buffer.alloc(1 + size * 3, 0xb0); // filter 0, a warm grey
  row[0] = 0;
  const pixels = Buffer.concat(Array.from({ length: size }, () => row));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(pixels)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const ORDER = 'CW/2026-27/000038';

test.describe('top workflows (Pass 4)', () => {
  test('an order from new to delivered with a manual shipment', async ({ page, api }) => {
    test.slow();
    await start(page, api);
    const steps = new Steps();
    await steps.run('Open Orders', () =>
      page.getByRole('navigation').getByRole('link', { name: 'Orders', exact: true }).click(),
    );
    await steps.run('Open the order', () => page.getByRole('link', { name: ORDER }).click());
    await steps.run('Ship items', () => page.getByRole('button', { name: 'Ship items' }).click());
    const ship = page.getByRole('dialog', { name: `Ship items from ${ORDER}` });
    await expect(ship.getByLabel(/^Quantity of /).first()).toHaveValue(/^[1-9]/);
    await steps.run('Create the shipment', () =>
      ship.getByRole('button', { name: 'Create shipment' }).click(),
    );
    await expect(ship).toBeHidden();
    const parcels = page.getByRole('list', { name: 'Shipments' });
    await steps.run('Open the shipment', () => parcels.getByRole('link').first().click());
    const sheet = page.getByRole('dialog').first();
    await steps.run('Add tracking number', () =>
      sheet.getByRole('button', { name: 'Add tracking number' }).click(),
    );
    const awb = page.getByRole('dialog', { name: /^Tracking number for / });
    await steps.run('Courier', () => awb.getByLabel('Courier').fill('Safexpress'));
    await steps.run('Tracking number', () =>
      awb.getByLabel('Tracking (AWB) number').fill('SFX778812'),
    );
    await steps.run('Save tracking number', () =>
      awb.getByRole('button', { name: 'Save tracking number' }).click(),
    );
    await expect(awb).toBeHidden();
    for (const status of ['Picked up', 'Delivered']) {
      await steps.run('Update status', () =>
        sheet.getByRole('button', { name: 'Update status' }).click(),
      );
      const update = page.getByRole('dialog', { name: /^Update / });
      await steps.run(`Choose ${status}`, () =>
        update.getByLabel('New status').selectOption({ label: status }),
      );
      await steps.run('Save update', () =>
        update.getByRole('button', { name: 'Save update' }).click(),
      );
      await expect(update).toBeHidden();
    }
    await expect(sheet.getByText('Delivered', { exact: true }).first()).toBeVisible();
    // The shipment routes send no order number (backend ask shipment-dto): the sheet links its
    // order by id, as on the real API (U6).
    await sheet.getByRole('link', { name: 'Open its order' }).click();
    await expect(page.getByRole('heading', { level: 1, name: `Order ${ORDER}` })).toBeVisible();
    await expect(page.getByText('Delivered', { exact: true }).first()).toBeVisible();
    steps.report(15);
  });

  test('the same order flow with the keyboard only', async ({ page, api }) => {
    test.slow();
    await start(page, api);
    const steps = new Steps();
    await steps.run('Open Orders', () =>
      pressKey(
        page,
        page.getByRole('navigation').getByRole('link', { name: 'Orders', exact: true }),
      ),
    );
    await steps.run('Open the order', () =>
      pressKey(page, page.getByRole('link', { name: ORDER })),
    );
    await steps.run('Ship items', () =>
      pressKey(page, page.getByRole('button', { name: 'Ship items' })),
    );
    const ship = page.getByRole('dialog', { name: `Ship items from ${ORDER}` });
    await steps.run('Create the shipment', () =>
      pressKey(page, ship.getByRole('button', { name: 'Create shipment' })),
    );
    await expect(ship).toBeHidden();
    const parcels = page.getByRole('list', { name: 'Shipments' });
    await steps.run('Open the shipment', () => pressKey(page, parcels.getByRole('link').first()));
    const sheet = page.getByRole('dialog').first();
    await steps.run('Add tracking number', () =>
      pressKey(page, sheet.getByRole('button', { name: 'Add tracking number' })),
    );
    const awb = page.getByRole('dialog', { name: /^Tracking number for / });
    await steps.run('Courier', () => typeKey(page, awb.getByLabel('Courier'), 'Safexpress'));
    await steps.run('Tracking number', () =>
      typeKey(page, awb.getByLabel('Tracking (AWB) number'), 'SFX778812'),
    );
    await steps.run('Save tracking number', () =>
      pressKey(page, awb.getByRole('button', { name: 'Save tracking number' })),
    );
    await expect(awb).toBeHidden();
    for (const status of ['Picked up', 'Delivered']) {
      await steps.run('Update status', () =>
        pressKey(page, sheet.getByRole('button', { name: 'Update status' })),
      );
      const update = page.getByRole('dialog', { name: /^Update / });
      await steps.run(`Choose ${status}`, () =>
        chooseKey(page, update.getByLabel('New status'), status),
      );
      await steps.run('Save update', () =>
        pressKey(page, update.getByRole('button', { name: 'Save update' })),
      );
      await expect(update).toBeHidden();
    }
    await expect(sheet.getByText('Delivered', { exact: true }).first()).toBeVisible();
    steps.report(15);
  });

  test('an order cancelled with typed confirmation', async ({ page, api }) => {
    test.slow();
    await start(page, api);
    const steps = new Steps();
    await steps.run('Open Orders', () =>
      page.getByRole('navigation').getByRole('link', { name: 'Orders', exact: true }).click(),
    );
    await steps.run('Open the order', () => page.getByRole('link', { name: ORDER }).click());
    await steps.run('Cancel order', () =>
      page.getByRole('button', { name: 'Cancel order' }).click(),
    );
    const dialog = page.getByRole('dialog', { name: `Cancel ${ORDER}?` });
    await steps.run('Type the order number', () =>
      dialog.getByLabel(`Type ${ORDER} to confirm`).fill(ORDER),
    );
    await steps.run('Confirm', () => dialog.getByRole('button', { name: 'Cancel order' }).click());
    await expect(dialog).toBeHidden();
    await expect(page.getByText('Cancelled', { exact: true }).first()).toBeVisible();
    expect(api.calls.filter((c) => c.method === 'POST' && c.path.endsWith('/cancel'))).toHaveLength(
      1,
    );
    steps.report(5);
  });

  test('a customer blocked with a reason, then unblocked', async ({ page, api }) => {
    test.slow();
    await start(page, api);
    const steps = new Steps();
    await steps.run('Open Customers', () =>
      page.getByRole('navigation').getByRole('link', { name: 'Customers', exact: true }).click(),
    );
    await steps.run('Search "Aarav"', () =>
      page.getByPlaceholder('Search by name, email or phone').fill('Aarav'),
    );
    await steps.run('Open the customer', () =>
      page.getByRole('link', { name: 'Aarav Mehta' }).first().click(),
    );
    await steps.run('Block…', () => page.getByRole('button', { name: 'Block…' }).click());
    const block = page.getByRole('dialog', { name: 'Block Aarav Mehta?' });
    await steps.run('Reason', () =>
      block.getByLabel('Reason').fill('Repeated cash-on-delivery refusals'),
    );
    await steps.run('Block customer', () =>
      block.getByRole('button', { name: 'Block customer' }).click(),
    );
    await expect(block).toBeHidden();
    await expect(page.getByText('Blocked', { exact: true }).first()).toBeVisible();
    await steps.run('Unblock…', () => page.getByRole('button', { name: 'Unblock…' }).click());
    const unblock = page.getByRole('dialog', { name: 'Unblock Aarav Mehta?' });
    await steps.run('Reason', () => unblock.getByLabel('Reason').fill('Cleared with the customer'));
    await steps.run('Unblock customer', () =>
      unblock.getByRole('button', { name: 'Unblock customer' }).click(),
    );
    await expect(unblock).toBeHidden();
    await expect(page.getByRole('button', { name: 'Block…' })).toBeVisible();
    steps.report(9);
  });

  test('a price rule for one product, seen on its Pricing tab', async ({ page, api }) => {
    test.slow();
    await start(page, api);
    const steps = new Steps();
    await steps.run('Open Price rules', () =>
      page.getByRole('navigation').getByRole('link', { name: 'Price rules', exact: true }).click(),
    );
    await steps.run('New price rule', () =>
      page.getByRole('button', { name: 'New price rule' }).click(),
    );
    const dialog = page.getByRole('dialog', { name: 'New price rule' });
    await steps.run('Name', () => dialog.getByLabel(/^Name/).fill('Kaveri launch week'));
    await steps.run('Applies to: one product', () =>
      dialog.getByLabel(/^Applies to/).selectOption({ label: 'One product' }),
    );
    await steps.run('Search the product', () => dialog.getByLabel(/^Product/).fill('Kaveri'));
    await steps.run('Choose the product', () =>
      dialog
        .getByRole('button', { name: /Kaveri Sheesham Three-Seater Sofa/ })
        .first()
        .click(),
    );
    await steps.run('Percent', () => dialog.getByLabel(/^Percent/).fill('7'));
    await steps.run('Create rule', () =>
      dialog.getByRole('button', { name: 'Create rule' }).click(),
    );
    await expect(dialog).toBeHidden();
    // The confirmation opens below the header: it never covers the account menu.
    const toast = page
      .getByText('Saved. The storefront shows the change within a few seconds.')
      .first();
    await expect(toast).toBeVisible();
    await settle(page); // measured once it has slid in
    const [toastBox, bannerBox] = await Promise.all([
      toast.boundingBox(),
      page.getByRole('banner').boundingBox(),
    ]);
    expect(toastBox!.y, 'the toast opens below the header').toBeGreaterThanOrEqual(
      bannerBox!.y + bannerBox!.height,
    );
    await expect(page.getByRole('cell', { name: /Kaveri launch week/ }).first()).toBeVisible();
    steps.report(8);

    await page.goto('/catalog/products/edit?id=prd_1&tab=pricing');
    await expect(
      page
        .getByRole('region', { name: 'Price rules for this product' })
        .getByText('Kaveri launch week'),
    ).toBeVisible();
  });
  test('a new product published with an image, a variant and its specifications', async ({
    page,
    api,
  }) => {
    test.slow();
    await start(page, api);
    const steps = new Steps();
    const sections = page.getByRole('navigation', { name: 'Product sections' });
    await steps.run('Open Products', () =>
      page.getByRole('navigation').getByRole('link', { name: 'Products', exact: true }).click(),
    );
    await steps.run('New product', () =>
      page.getByRole('link', { name: 'New product' }).first().click(),
    );
    await steps.run('Product name', () =>
      page.getByLabel(/^Product name/).fill('Kaveri Teak Two-Seater Sofa'),
    );
    await steps.run('SKU', () => page.getByLabel(/^SKU/).fill('CW-SOF-K2S'));
    await steps.run('Base price', () => page.getByLabel(/^Base price/).fill('64999'));
    await steps.run('Primary category', () =>
      page.getByLabel(/^Primary category/).selectOption('cat_sofas'),
    );
    await steps.run('Tax class', () => page.getByLabel(/^Tax class/).selectOption('tax_gst18'));
    await steps.run('Create draft', () =>
      page.getByRole('button', { name: 'Create draft' }).click(),
    );
    await page.waitForURL(/\/catalog\/products\/edit\?id=prd_65/);

    await steps.run('Variants', () => sections.getByRole('link', { name: /^Variants/ }).click());
    await steps.run('Add variant', () => page.getByRole('button', { name: 'Add variant' }).click());
    const variant = page.getByRole('dialog', { name: 'Add a variant' });
    // UX-51: at 800 px the dialog's actions stay in view while its form scrolls.
    await expect(variant.getByRole('button', { name: 'Add variant' })).toBeInViewport();
    await steps.run('Save the variant', () =>
      variant.getByRole('button', { name: 'Add variant' }).click(),
    );
    await expect(variant).toBeHidden();

    await steps.run('Media', () => sections.getByRole('link', { name: /^Media/ }).click());
    await steps.run('Upload an image', () =>
      page.getByLabel('Upload images').setInputFiles({
        name: 'kaveri-two-seater.png',
        mimeType: 'image/png',
        buffer: png(1200),
      }),
    );
    await expect(page.getByText('Primary', { exact: true }).first()).toBeVisible();
    // UX-49 (L1): the upload is in the library at once; the gallery takes it on Save.
    await steps.run('Save gallery', () =>
      page.getByRole('button', { name: 'Save gallery' }).click(),
    );
    await expect(page.getByText('Gallery saved').first()).toBeVisible();

    await steps.run('Specifications', () =>
      sections.getByRole('link', { name: /^Specifications/ }).click(),
    );
    // UX-48: one answer from a few is a radio choice; the category's required ones come first.
    await expect(
      page.getByRole('group', { name: /^Required for / }).getByRole('radiogroup', {
        name: /^Primary material/,
      }),
    ).toBeVisible();
    await steps.run('Primary material', () =>
      page
        .getByRole('radiogroup', { name: /^Primary material/ })
        .getByRole('radio', { name: 'Solid teak' })
        .check(),
    );
    await steps.run('Upholstery fabric', () =>
      page
        .getByRole('radiogroup', { name: /^Upholstery fabric/ })
        .getByRole('radio', { name: 'Linen blend' })
        .check(),
    );
    await steps.run('Seating capacity', () => page.getByLabel(/^Seating capacity/).fill('2'));
    await steps.run('Save specifications', () =>
      page.getByRole('button', { name: 'Save specifications' }).click(),
    );
    await expect(page.getByText('Specifications saved').first()).toBeVisible();

    await steps.run('Publishing', () =>
      sections.getByRole('link', { name: /^Publishing/ }).click(),
    );
    await steps.run('Publish now', () =>
      page.getByRole('button', { name: 'Publish now' }).first().click(),
    );
    await expect(page.getByText('Product published').first()).toBeVisible();
    steps.report(21);
  });

  test('a hand-picked collection: created, two products added, reordered, one removed', async ({
    page,
    api,
  }) => {
    test.slow();
    await start(page, api);
    const steps = new Steps();
    await steps.run('Open Collections', () =>
      page.getByRole('navigation').getByRole('link', { name: 'Collections', exact: true }).click(),
    );
    await steps.run('New collection', () =>
      page.getByRole('link', { name: 'New collection' }).first().click(),
    );
    await steps.run('Name', () => page.getByLabel(/^Name/).fill('Monsoon living room'));
    await steps.run('Create collection', () =>
      page.getByRole('button', { name: 'Create collection' }).click(),
    );
    await page.waitForURL(/\/catalog\/collections\/edit\?id=col_30/);
    const search = page.getByLabel(/^Add a product/);
    for (const [query, name] of [
      ['Three-Seater', 'Kaveri Sheesham Three-Seater Sofa'],
      ['Bookshelf', 'Kaveri Sheesham Five-Shelf Bookshelf'],
    ] as const) {
      await steps.run(`Search "${query}"`, () => search.fill(query));
      await steps.run(`Add ${name}`, () =>
        page
          .getByRole('button', { name: new RegExp(name) })
          .first()
          .click(),
      );
      await expect(
        page.getByRole('list', { name: 'Products in this collection' }).getByRole('link', {
          name,
        }),
      ).toBeVisible();
    }
    await steps.run('Move the bookshelf up', () =>
      page.getByRole('button', { name: 'Move Kaveri Sheesham Five-Shelf Bookshelf up' }).click(),
    );
    await steps.run('Remove the sofa', () =>
      page
        .getByRole('button', {
          name: 'Remove Kaveri Sheesham Three-Seater Sofa from the collection',
        })
        .click(),
    );
    // UX-49 (L1): adding, reordering and removing were one draft; one Save stores them.
    await expect(page.getByText('1 unsaved change')).toBeVisible();
    await steps.run('Save products', () =>
      page.getByRole('button', { name: 'Save products' }).click(),
    );
    await expect(page.getByText('Collection products saved').first()).toBeVisible();
    await expect(
      page.getByRole('list', { name: 'Products in this collection' }).getByRole('link'),
    ).toHaveText(['Kaveri Sheesham Five-Shelf Bookshelf']);
    steps.report(11);
  });

  test('a page built from blocks and published', async ({ page, api }) => {
    test.slow();
    await start(page, api);
    const steps = new Steps();
    await steps.run('Open Pages', () =>
      page.getByRole('navigation').getByRole('link', { name: 'Pages', exact: true }).click(),
    );
    await steps.run('New page', () => page.getByRole('button', { name: 'New page' }).click());
    const create = page.getByRole('dialog', { name: 'New page' });
    await steps.run('Title', () => create.getByLabel(/^Title/).fill('New Year sale 2027'));
    await steps.run('URL slug', () => create.getByLabel(/^URL slug/).fill('new-year-sale-2027'));
    await steps.run('Create page', () =>
      create.getByRole('button', { name: 'Create page' }).click(),
    );
    await page.waitForURL(/\/content\/pages\/edit\?id=pg_37/);

    await steps.run('Add block', () => page.getByRole('button', { name: 'Add block' }).click());
    await steps.run('Hero slider', () =>
      page
        .getByRole('dialog', { name: 'Add a block' })
        .getByRole('button', { name: /Hero slider/ })
        .click(),
    );
    const hero = page.getByRole('dialog', { name: 'Add hero slider' });
    // UX-57: a new hero starts with one slide, and clicking a library image chooses it.
    await steps.run('Choose from library', () =>
      hero.getByRole('button', { name: 'Choose from library' }).first().click(),
    );
    const library = page.getByRole('dialog', { name: 'Choose the image' });
    await steps.run('Pick the image', () =>
      library
        .getByRole('button', { name: /kaveri-sheesham-three-seater-sofa-lifestyle\.jpg/ })
        .first()
        .click(),
    );
    await expect(library).toBeHidden();
    await steps.run('Headline', () => hero.getByLabel(/^Headline/).fill('Begin 2027 in teak'));
    await steps.run('Save the hero', () => hero.getByRole('button', { name: 'Add block' }).click());
    await expect(hero).toBeHidden();

    await steps.run('Add block', () => page.getByRole('button', { name: 'Add block' }).click());
    await steps.run('Product grid', () =>
      page
        .getByRole('dialog', { name: 'Add a block' })
        .getByRole('button', { name: /Product grid/ })
        .click(),
    );
    const grid = page.getByRole('dialog', { name: 'Add product grid' });
    await steps.run('Find the product', () =>
      grid.getByLabel(/Find a product by name or SKU/).fill('Kaveri Sheesham'),
    );
    await steps.run('Add the sofa', () =>
      grid.getByRole('button', { name: 'Add Kaveri Sheesham Three-Seater Sofa' }).click(),
    );
    await steps.run('Save the grid', () => grid.getByRole('button', { name: 'Add block' }).click());
    await expect(grid).toBeHidden();

    await steps.run('Publish', () =>
      page.getByRole('button', { name: 'Publish', exact: true }).click(),
    );
    await steps.run('Publish now', () =>
      page.getByRole('alertdialog').getByRole('button', { name: 'Publish now' }).click(),
    );
    await expect(page.getByText('Page published').first()).toBeVisible();
    steps.report(18);
  });
});

/** Pass 5: cash on delivery's money paths (backend Phase 3), counted the same way. */
test.describe('cash-on-delivery workflows (Pass 5)', () => {
  test('a COD order delivered and the cash recorded', async ({ page, api }) => {
    test.slow();
    await start(page, api);
    const order = 'CW/2026-27/000027';
    const steps = new Steps();
    await steps.run('Open Orders', () =>
      page.getByRole('navigation').getByRole('link', { name: 'Orders', exact: true }).click(),
    );
    await steps.run('Open the order', () => page.getByRole('link', { name: order }).click());
    await steps.run('Shipping', () => page.getByRole('tab', { name: 'Shipping' }).click());
    const parcels = page.getByRole('list', { name: 'Shipments' });
    await steps.run('Open the shipment', () => parcels.getByRole('link').first().click());
    const sheet = page.getByRole('dialog').first();
    await steps.run('Update status', () =>
      sheet.getByRole('button', { name: 'Update status' }).click(),
    );
    const update = page.getByRole('dialog', { name: /^Update / });
    await steps.run('Choose Delivered', () =>
      update.getByLabel('New status').selectOption({ label: 'Delivered' }),
    );
    await steps.run('Save update', () =>
      update.getByRole('button', { name: 'Save update' }).click(),
    );
    await expect(update).toBeHidden();
    await steps.run('Back to the order', () =>
      sheet.getByRole('link', { name: 'Open its order' }).click(),
    );
    await steps.run('Payments', () => page.getByRole('tab', { name: 'Payments' }).click());
    await steps.run('Record cash collected', () =>
      page.getByRole('button', { name: 'Record cash collected' }).click(),
    );
    const cash = page.getByRole('dialog', { name: `Record cash collected for ${order}` });
    await steps.run('Reference', () => cash.getByLabel('Reference (optional)').fill('RUN-1208'));
    await steps.run('Type the order number', () =>
      cash.getByLabel(`Type ${order} to confirm`).fill(order),
    );
    await steps.run('Record the cash', () =>
      cash.getByRole('button', { name: /^Record ₹[\d,]+ collected$/ }).click(),
    );
    await expect(cash).toBeHidden();
    const payments = page.getByRole('list', { name: 'Payments' });
    await expect(payments).toContainText(
      /Paid in cash: ₹12,098, recorded .* \(reference RUN-1208\)/,
    );
    await expect(payments).toContainText('Recorded by you.');
    expect(api.count(`/api/v1/admin/orders/ord_29/cod-collected`)).toBe(1);
    steps.report(13);
  });

  test('the cash recorded from Needs attention with the keyboard only', async ({ page, api }) => {
    test.slow();
    await start(page, api);
    const order = 'CW/2026-27/000016';
    const steps = new Steps();
    await steps.run('Open Needs attention', () =>
      pressKey(page, page.getByRole('navigation').getByRole('link', { name: 'Needs attention' })),
    );
    await steps.run('Open the order', () =>
      pressKey(
        page,
        page.getByRole('list', { name: 'Cash on delivery' }).getByRole('link', {
          name: `Order ${order}`,
        }),
      ),
    );
    await steps.run('Record cash collected', () =>
      pressKey(page, page.getByRole('button', { name: 'Record cash collected' })),
    );
    const cash = page.getByRole('dialog', { name: `Record cash collected for ${order}` });
    await steps.run('Reference', () =>
      typeKey(page, cash.getByLabel('Reference (optional)'), 'RUN-1209'),
    );
    await steps.run('Type the order number', () =>
      typeKey(page, cash.getByLabel(`Type ${order} to confirm`), order),
    );
    await steps.run('Record the cash', () =>
      pressKey(page, cash.getByRole('button', { name: /^Record ₹[\d,]+ collected$/ })),
    );
    await expect(cash).toBeHidden();
    await expect(page.getByRole('list', { name: 'Payments' })).toContainText(
      /Paid in cash: ₹19,999, recorded .* \(reference RUN-1209\)/,
    );
    steps.report(6);
  });

  test('a COD refund paid offline, with its UTR, and its credit note', async ({ page, api }) => {
    test.slow();
    await start(page, api);
    const order = 'CW/2026-27/000002';
    const refund = `${order}/R01`;
    const steps = new Steps();
    await steps.run('Open Orders', () =>
      page.getByRole('navigation').getByRole('link', { name: 'Orders', exact: true }).click(),
    );
    await steps.run('Search the order number', () =>
      page.getByLabel('Search order number, name or email').fill(order),
    );
    await steps.run('Open the order', () => page.getByRole('link', { name: order }).click());
    await steps.run('Payments', () => page.getByRole('tab', { name: 'Payments' }).click());
    await steps.run('Raise a refund', () =>
      page.getByRole('button', { name: 'Raise a refund' }).click(),
    );
    const ask = page.getByRole('dialog', { name: `Refund ${order}` });
    await steps.run('Units to refund', () => ask.getByLabel(/^Units of .* to refund$/).fill('1'));
    await steps.run('Reason', () => ask.getByLabel('Reason').selectOption({ label: 'Damaged' }));
    await steps.run('Ask for this refund', () =>
      ask.getByRole('button', { name: 'Ask for this refund' }).click(),
    );
    await expect(ask).toBeHidden();
    await steps.run('Approve', () =>
      page.getByRole('button', { name: `Approve refund ${refund}` }).click(),
    );
    await steps.run('Approve refund', () =>
      page
        .getByRole('alertdialog', { name: `Approve refund ${refund}?` })
        .getByRole('button', { name: 'Approve refund' })
        .click(),
    );
    await steps.run('Record payout', () =>
      page.getByRole('button', { name: `Record payout of refund ${refund}` }).click(),
    );
    const payout = page.getByRole('dialog', { name: `Record the payout of refund ${refund}` });
    await steps.run('Bank transfer', () => payout.getByLabel('Bank transfer').check());
    await steps.run('Payment reference (UTR)', () =>
      payout.getByLabel('Payment reference (UTR)').fill('HDFCN52026120812345'),
    );
    await steps.run('Type the order number', () =>
      payout.getByLabel(`Type ${order} to confirm`).fill(order),
    );
    await steps.run('Record the payout', () =>
      payout.getByRole('button', { name: 'Record payout' }).click(),
    );
    await expect(payout).toBeHidden();
    const refunds = page.getByRole('list', { name: 'Refunds' });
    await expect(refunds).toContainText('Paid by Bank transfer, reference HDFCN52026120812345');
    await steps.run('Credit note', () =>
      page.getByRole('button', { name: `Issue credit note for refund ${refund}` }).click(),
    );
    await steps.run('Issue credit note', () =>
      page
        .getByRole('alertdialog', { name: `Issue the credit note for refund ${refund}?` })
        .getByRole('button', { name: 'Issue credit note' })
        .click(),
    );
    await expect(page.getByText(/^Credit note .* is on the order's documents$/)).toBeVisible();
    expect(
      api.calls.filter((c) => c.method === 'POST' && c.path.endsWith('/credit-note')),
    ).toHaveLength(1);
    steps.report(17);
  });
});

test.describe('job workflows (Pass 6)', () => {
  test('Rebuild the search index as a job', async ({ page, api }) => {
    test.slow();
    await start(page, api);
    const steps = new Steps();
    await steps.run('Open Index maintenance', () =>
      page
        .getByRole('navigation')
        .getByRole('link', { name: 'Index maintenance', exact: true })
        .click(),
    );
    await steps.run('Rebuild', () =>
      page.getByRole('button', { name: 'Rebuild', exact: true }).click(),
    );
    const confirm = page.getByRole('alertdialog', { name: 'Rebuild the whole search index?' });
    await steps.run('Rebuild now', () =>
      confirm.getByRole('button', { name: 'Rebuild now' }).click(),
    );
    await expect(confirm).toBeHidden();
    // L3: the 202 is a queued job, never the outcome; the card reads the job every 2 s until it
    // ends (the fake's worker moves it one step per read).
    await expect(page.getByText('Rebuild queued').first()).toBeVisible();
    const progress = page.getByRole('group', { name: 'Search index rebuild' });
    await expect(progress.getByText('Waiting to start')).toBeVisible();
    // G3 (c8ce192): "Everything" counts the search entries of every type as it goes.
    const entries = Object.values(SEARCH_COUNTS).reduce((sum, count) => sum + count, 0);
    await expect(
      progress.getByText(`${Math.ceil(entries / 2)} of ${entries} search entries indexed`),
    ).toBeVisible({ timeout: 15_000 });
    await expect(progress.getByText('Search index rebuilt')).toBeVisible({ timeout: 15_000 });
    await expect(
      progress.getByText(`${entries} of ${entries} search entries indexed.`),
    ).toBeVisible();
    const newest = page
      .getByRole('list', { name: 'Recent rebuilds' })
      .getByRole('listitem')
      .first();
    await expect(newest).toContainText('Rebuilt');
    await expect(newest).toContainText('Everything');
    await expect(newest).toContainText(`${entries} of ${entries}`);
    const starts = api.calls.filter((c) => c.method === 'POST' && c.path === '/api/v1/admin/jobs');
    expect(starts).toHaveLength(1);
    expect(starts[0]!.body).toEqual({ kind: 'search.reindex', options: { full: false } });
    expect(starts[0]!.idempotencyKey).toBeTruthy();
    expect(api.calls.filter((c) => c.path.endsWith('/search/reindex'))).toHaveLength(0);
    steps.report(3);
  });
});
