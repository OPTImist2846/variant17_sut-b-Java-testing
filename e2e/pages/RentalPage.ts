import { expect, type Locator, type Page } from '@playwright/test';

export type RentalForm = { reference: string; equipmentId: number; quantity: number; days: number; premium: boolean };

/**
 * Page Object для єдиної сторінки SUT C (index.html).
 * Локатори: data-testid, ролі (button / status / alert) та підписи полів (label) —
 * вони не залежать від CSS-класів і верстки.
 */
export class RentalPage {
  readonly notice: Locator;
  readonly error: Locator;

  // 01 — Нова оренда
  readonly rentalForm: Locator;
  // 02 — Перегляд оренди
  readonly result: Locator;
  readonly resultId: Locator;
  readonly resultReference: Locator;
  readonly status: Locator;
  readonly total: Locator;
  readonly lateFee: Locator;
  readonly returnButton: Locator;
  // 03 — Обладнання
  readonly equipmentSection: Locator;
  readonly equipmentResult: Locator;

  constructor(readonly page: Page) {
    // порожній live-region не потрапляє в дерево доступності, тому id + роль, а не getByRole
    this.notice = page.locator('#notice[role="status"]');
    this.error = page.getByRole('alert');

    this.rentalForm = page.getByTestId('rental-form');

    this.result = page.getByTestId('rental-result');
    this.resultId = page.getByTestId('rental-id');
    this.resultReference = this.result.getByRole('heading', { level: 3 });
    this.status = page.getByTestId('rental-status');
    this.total = page.getByTestId('rental-total');
    this.lateFee = page.getByTestId('rental-late-fee');
    this.returnButton = page.getByRole('button', { name: 'Повернути обладнання' });

    this.equipmentSection = page.locator('section#equipment');
    this.equipmentResult = page.getByTestId('equipment-result');
  }

  async open(rentalId?: number) {
    await this.page.goto(rentalId ? `/index.html?rental=${rentalId}#rental` : '/index.html');
    if (rentalId) await expect(this.resultId).toHaveText(String(rentalId));
  }

  /** Створює обладнання через форму UI і повертає id, показаний у картці. */
  async createEquipment(code: string, priceUah: number, stock: number): Promise<number> {
    const form = this.equipmentSection;
    await form.getByLabel('Код обладнання').fill(code);
    await form.getByLabel('Добова ціна, грн').fill(String(priceUah));
    await form.getByLabel('Залишок').fill(String(stock));
    await form.getByRole('button', { name: 'Створити обладнання' }).click();
    await expect(this.notice).toHaveText('Обладнання створено. Ідентифікатор підставлено у форму оренди.');
    await expect(this.equipmentResult.getByRole('heading')).toHaveText(code);
    const info = await this.equipmentResult.locator('#equipment-info').textContent();
    return Number(/ID: (\d+)/.exec(info ?? '')?.[1]);
  }

  /** Заповнює й відправляє форму «Нова оренда». Результат (успіх / відмову) перевіряє тест. */
  async submitRental(data: Partial<RentalForm> & { reference: string }) {
    const form = this.rentalForm;
    await form.getByLabel('Код оренди').fill(data.reference);
    if (data.equipmentId !== undefined) await form.getByLabel('Ідентифікатор обладнання').fill(String(data.equipmentId));
    if (data.quantity !== undefined) await form.getByLabel('Кількість', { exact: true }).fill(String(data.quantity));
    if (data.days !== undefined) await form.getByLabel('Кількість днів').fill(String(data.days));
    if (data.premium !== undefined) await form.getByLabel('Преміальний клієнт').setChecked(data.premium);
    await form.getByRole('button', { name: 'Оформити оренду' }).click();
  }

  async returnRental() {
    await this.returnButton.click();
  }

  /** Перевіряє картку оренди: статус, суму (у копійках з data-kopecks) та код. */
  async expectRental(expected: { reference: string; status: 'Active' | 'Returned'; totalKopecks: number }) {
    await expect(this.result).toBeVisible();
    await expect(this.resultReference).toHaveText(expected.reference);
    await expect(this.status).toHaveAttribute('data-status', expected.status);
    await expect(this.status).toHaveText(expected.status === 'Active' ? 'Активна' : 'Повернено');
    await expect(this.total).toHaveAttribute('data-kopecks', String(expected.totalKopecks));
    await expect(this.lateFee).toHaveAttribute('data-kopecks', '0');
  }

  async expectError(message: string | RegExp) {
    await expect(this.error).toBeVisible();
    await expect(this.error).toHaveText(message);
  }

  async currentRentalId(): Promise<number> {
    return Number(await this.resultId.textContent());
  }
}
