import { expect, test } from '@playwright/test';
import { RentalPage } from '../pages/RentalPage';
import { Api, unique } from '../support/api';

/**
 * ЛР10: UI/E2E-сценарії SUT C → SUT B → PostgreSQL.
 * Усі перевірювані дії виконуються через UI; через API лише готуються дані.
 * Кожен тест створює власне обладнання/оренди — тести незалежні та йдуть паралельно.
 * Запускаються в Chromium і Firefox (projects у playwright.config.ts).
 */

let ui: RentalPage;
let api: Api;

test.beforeEach(async ({ page, request }) => {
  ui = new RentalPage(page);
  api = new Api(request);
});

test('1. Позитивний сценарій: створення обладнання й оренди через UI, дані зберігаються після reload', async ({ page }) => {
  await ui.open();

  // створення ресурсу через UI
  const code = unique('CAM');
  const equipmentId = await ui.createEquipment(code, 250, 10);          // 250 грн/доба
  expect(equipmentId).toBeGreaterThan(0);
  await expect(ui.rentalForm.getByLabel('Ідентифікатор обладнання')).toHaveValue(String(equipmentId));

  const reference = unique('RENT');
  await ui.submitRental({ reference, quantity: 2, days: 3, premium: false });

  // коректне відображення результату: 250 грн × 2 × 3 = 1500 грн
  await expect(ui.notice).toHaveText('Оренду оформлено.');
  await ui.expectRental({ reference, status: 'Active', totalKopecks: 150_000 });
  await expect(page).toHaveURL(/\?rental=\d+#rental$/);

  // reload: дані приходять із backend/БД, а не зі стану сторінки
  const rentalId = await ui.currentRentalId();
  await page.reload();
  await expect(ui.resultId).toHaveText(String(rentalId));
  await ui.expectRental({ reference, status: 'Active', totalKopecks: 150_000 });
});

test('2. Бізнес-дія: повернення обладнання через UI змінює статус, після reload статус збережено', async ({ page }) => {
  const equipmentId = await api.createEquipment(10_000, 5);
  const rental = await api.createRental(equipmentId, 1, 2);             // 100 грн × 1 × 2 = 200 грн
  await ui.open(rental.id);
  await ui.expectRental({ reference: rental.reference, status: 'Active', totalKopecks: 20_000 });

  await ui.returnRental();

  await expect(ui.notice).toHaveText('Обладнання повернено.');
  await ui.expectRental({ reference: rental.reference, status: 'Returned', totalKopecks: 20_000 });

  await page.reload();
  await ui.expectRental({ reference: rental.reference, status: 'Returned', totalKopecks: 20_000 });
  expect((await api.getRental(rental.id)).status).toBe('Returned');      // фактичний стан у backend
});

test('3. Бізнес-відмова: повторне повернення — UI показує помилку backend, стан не змінюється', async ({ page }) => {
  const equipmentId = await api.createEquipment(10_000, 5);
  const rental = await api.createRental(equipmentId);
  await ui.open(rental.id);

  await ui.returnRental();
  await expect(ui.status).toHaveAttribute('data-status', 'Returned');

  await ui.returnRental();                                                // заборонена повторна дія

  await ui.expectError('Оренду вже повернено');                         // повідомлення з відповіді 409
  await expect(ui.notice).toHaveText('');
  await page.reload();
  await ui.expectRental({ reference: rental.reference, status: 'Returned', totalKopecks: rental.total });
});

test('3b. Бізнес-відмова: недостатній залишок — оренда не оформлюється', async () => {
  const equipmentId = await api.createEquipment(10_000, 2);
  await ui.open();

  await ui.submitRental({ reference: unique('NOSTOCK'), equipmentId, quantity: 3, days: 1, premium: false });

  await ui.expectError('Недостатньо обладнання');
  await expect(ui.result).toBeHidden();                                   // картки оренди немає — запис не створено
});

// 4. Персональне правило варіанта 17: від 500 грн/доба — лише преміальний клієнт і не більше 5 одиниць.
const personalRuleCases = [
  { title: 'правило не спрацьовує: 499,99 грн, звичайний клієнт, 20 од. → оформлено', rate: 49_999, quantity: 20, premium: false, allowed: true },
  { title: 'правило спрацьовує: 500 грн, звичайний клієнт → відмова', rate: 50_000, quantity: 1, premium: false, allowed: false },
  { title: 'правило виконано: 500 грн, преміальний клієнт, 5 од. → оформлено', rate: 50_000, quantity: 5, premium: true, allowed: true },
  { title: 'правило спрацьовує: 500 грн, преміальний клієнт, 6 од. → відмова', rate: 50_000, quantity: 6, premium: true, allowed: false },
];

for (const c of personalRuleCases) {
  test(`4. Персональне правило: ${c.title}`, async ({ page }) => {
    const equipmentId = await api.createEquipment(c.rate, 20);
    await ui.open();
    const reference = unique('RULE');
    const days = 2;

    await ui.submitRental({ reference, equipmentId, quantity: c.quantity, days, premium: c.premium });

    if (c.allowed) {
      const total = c.rate * c.quantity * days;
      await ui.expectRental({ reference, status: 'Active', totalKopecks: total });
      await expect(ui.result.getByText(c.premium ? 'Так' : 'Ні', { exact: true })).toBeVisible();
      await page.reload();                                                // правило зафіксоване в збереженій оренді
      await ui.expectRental({ reference, status: 'Active', totalKopecks: total });
    } else {
      await ui.expectError('Персональні умови оренди не виконані');
      await expect(ui.result).toBeHidden();
    }
  });
}

/**
 * Демонстрація діагностики (screenshot / trace / video при падінні).
 * Запускається лише з E2E_DEMO_FAILURE=1: навмисно очікує неправильну суму.
 */
test('@demo-failure навмисно невдалий сценарій для перевірки артефактів падіння', async () => {
  test.skip(!process.env.E2E_DEMO_FAILURE, 'вмикається змінною E2E_DEMO_FAILURE=1');
  const equipmentId = await api.createEquipment(10_000, 5);
  const rental = await api.createRental(equipmentId, 1, 2);
  await ui.open(rental.id);
  await expect(ui.total, 'сума має бути 200 грн, тест навмисно очікує 201 грн')
    .toHaveAttribute('data-kopecks', '20100', { timeout: 2_000 });
});
