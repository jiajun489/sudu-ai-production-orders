import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, openDashboard, test } from '../support/fixtures.js';

const SCREENSHOTS = fileURLToPath(new URL('../screenshots/', import.meta.url));
const CARD_LAYOUT_BELOW = 1024; // OrderTable.vue: @media (max-width: 1023.98px)

const pageOverflow = (page) =>
  page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));

const regionOverflow = (page) =>
  page.locator('[data-table-region]').evaluate((el) => ({ scrollWidth: el.scrollWidth, clientWidth: el.clientWidth }));

async function screenshot(page, testInfo, name) {
  mkdirSync(SCREENSHOTS, { recursive: true });
  const body = await page.screenshot({ path: `${SCREENSHOTS}${name}.png`, fullPage: true });
  await testInfo.attach(name, { body, contentType: 'image/png' });
}

for (const width of [1280, 1024, 1023, 700, 400]) {
  const layout = width < CARD_LAYOUT_BELOW ? 'cards' : 'table';

  test(`${width}px shows the ${layout}, with priority and delivery, and no horizontal overflow`, async ({ page, seed }, testInfo) => {
    await seed({ productName: 'Pallet frame (on time)', quantity: 40, dueDate: '2026-12-20' });
    await seed({ productName: 'Steel bracket, extended run (at risk)', quantity: 250, dueDate: '2026-12-11', status: 'IN_PROGRESS' });
    await seed({ productName: 'Overdue fasteners', quantity: 10, dueDate: '2026-12-08', createdOn: '2026-12-01' });
    await seed({ productName: 'Finished casing', quantity: 5_000, dueDate: '2026-12-15', status: 'COMPLETED' });

    await page.setViewportSize({ width, height: 900 });
    await openDashboard(page);
    await screenshot(page, testInfo, `layout-${width}`);

    const region = page.getByRole('region', { name: /Production orders/ });
    const cards = page.locator('.orders-cards');
    if (layout === 'table') {
      await expect(region).toBeVisible();
      await expect(cards).toBeHidden();
      const inner = await regionOverflow(page);
      expect(inner.scrollWidth, `the table should fit without scrolling at ${width}px`).toBeLessThanOrEqual(inner.clientWidth);
    } else {
      await expect(cards).toBeVisible();
      await expect(region).toBeHidden(); // gone from the tab order too, not just the table inside it
    }

    const visible = page.locator('[data-order]:visible');
    await expect(visible).toHaveCount(4);
    await expect(visible.locator('[data-priority]')).toHaveCount(3); // the completed order has none
    await expect(visible.locator('[data-finish]')).toHaveCount(3);
    await expect(visible.locator('[data-at-risk]').first()).toBeVisible();
    for (const el of await visible.locator('[data-priority], [data-finish], [data-at-risk]').all()) {
      await expect(el).toBeVisible(); // rendered with a non-empty box (it may be below the fold)
    }
    await expect(visible.getByRole('button', { name: /^(Start|Pause|Complete), order/ }).first()).toBeVisible();

    const overflow = await pageOverflow(page);
    expect(overflow.scrollWidth, `horizontal page overflow at ${width}px`).toBeLessThanOrEqual(overflow.clientWidth);
  });
}

// 200 characters with no break opportunity (the API's maximum length), e.g. a pasted SKU list.
const UNBROKEN_NAME = `SKU-${'X'.repeat(196)}`;

test('1280px: an unbroken 200-character product name wraps, keeping Actions on screen without scrolling', async ({ page, seed }, testInfo) => {
  const { orderNo } = await seed({ productName: UNBROKEN_NAME, quantity: 40, dueDate: '2026-12-20' });
  await page.setViewportSize({ width: 1280, height: 900 });
  await openDashboard(page);
  await screenshot(page, testInfo, 'long-name-1280');

  const inner = await regionOverflow(page);
  expect(inner.scrollWidth, 'the table fits its region').toBeLessThanOrEqual(inner.clientWidth);
  const overflow = await pageOverflow(page);
  expect(overflow.scrollWidth, 'the page does not overflow').toBeLessThanOrEqual(overflow.clientWidth);
  await expect(page.getByRole('button', { name: `Start, order ${orderNo}` })).toBeInViewport();
});

test('the table region is focusable, and keyboard-scrollable, only while it overflows', async ({ page, seed }) => {
  await seed({ dueDate: '2026-12-20' });
  await page.setViewportSize({ width: 1280, height: 900 });
  await openDashboard(page);
  const region = page.getByRole('region', { name: /Production orders/ });
  await expect(region).not.toHaveAttribute('tabindex');

  // Force an overflow the real data can't produce any more (stands in for e.g. heavy zoom).
  const wide = await page.addStyleTag({ content: '.orders-table { min-width: 2400px }' });
  await expect(region).toHaveAttribute('tabindex', '0');
  await region.focus();
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => region.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);

  await wide.evaluate((el) => el.remove());
  await expect(region).not.toHaveAttribute('tabindex');
});

test('400px: the same name wraps inside its card', async ({ page, seed }, testInfo) => {
  await seed({ productName: UNBROKEN_NAME, quantity: 40, dueDate: '2026-12-20' });
  await page.setViewportSize({ width: 400, height: 900 });
  await openDashboard(page);
  await screenshot(page, testInfo, 'long-name-400');

  const overflow = await pageOverflow(page);
  expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.clientWidth);
});
