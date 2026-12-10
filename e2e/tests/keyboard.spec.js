import { expect, openDashboard, test } from '../support/fixtures.js';
import { actionButton, expectStatus, tabTo } from '../support/ui.js';

test('keyboard only: Enter on Start moves focus to the order\'s next action', async ({ page, seed }) => {
  const { orderNo } = await seed({ dueDate: '2026-12-20' });
  await openDashboard(page);

  await tabTo(page, actionButton(page, 'Start', orderNo));
  await page.keyboard.press('Enter');

  await expectStatus(page, orderNo, 'In progress');
  // Start is gone; focus lands on the first of the new actions rather than dropping to <body>.
  await expect(actionButton(page, 'Pause', orderNo)).toBeFocused();
});
