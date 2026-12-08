import { expect, type APIRequestContext } from '@playwright/test';

/** Унікальні дані для кожного тесту: тести незалежні від порядку й від інших запусків. */
export const unique = (prefix: string) =>
  `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`.toUpperCase();

/**
 * Підготовка даних через реальний REST API (дозволено завданням).
 * Перевірювана дія в тестах виконується через UI.
 */
export class Api {
  constructor(private readonly request: APIRequestContext) {}

  async createEquipment(dailyRateKopecks: number, stock: number): Promise<number> {
    const response = await this.request.post('/equipment', {
      data: { code: unique('EQ'), dailyRate: dailyRateKopecks, stock },
    });
    expect(response.status()).toBe(201);
    return (await response.json()).id;
  }

  async createRental(equipmentId: number, quantity = 1, days = 2, premium = false): Promise<{ id: number; reference: string; total: number }> {
    const reference = unique('RENT');
    const response = await this.request.post('/rentals', { data: { reference, equipmentId, quantity, days, premium } });
    expect(response.status()).toBe(201);
    return response.json();
  }

  async getRental(id: number) {
    const response = await this.request.get(`/rentals/${id}`);
    expect(response.status()).toBe(200);
    return response.json();
  }
}
