import { Injectable } from '@nestjs/common';

@Injectable()
export class HcmService {
  // In-memory store to simulate HCM database
  private balances: Record<string, Record<string, number>> = {};

  /** Real-time get balance */
  async getBalance(employeeId: string, locationId: string): Promise<number> {
    return this.balances[employeeId]?.[locationId] ?? 0;
  }

  /** Real-time deduct */
  async deduct(
    employeeId: string,
    locationId: string,
    days: number,
    idempotencyKey: string,
  ): Promise<{ success: boolean; newBalance: number; transactionId?: string }> {
    const current = await this.getBalance(employeeId, locationId);
    if (current < days) {
      return { success: false, newBalance: current };
    }
    // Idempotency: if we've already processed this key, return the same result
    // (simulated via an in-memory map for testing)
    if (this.processedKeys.has(idempotencyKey)) {
      return this.processedKeys.get(idempotencyKey)!;
    }
    if (!this.balances[employeeId]) this.balances[employeeId] = {};
    this.balances[employeeId][locationId] = current - days;
    const result = {
      success: true,
      newBalance: current - days,
      transactionId: `hcm-${Date.now()}`,
    };
    this.processedKeys.set(idempotencyKey, result);
    return result;
  }

  /** Batch endpoint: return all balances */
  async getAllBalances(): Promise<
    { employeeId: string; locationId: string; total: number }[]
  > {
    const results = [];
    for (const emp of Object.keys(this.balances)) {
      for (const loc of Object.keys(this.balances[emp])) {
        results.push({
          employeeId: emp,
          locationId: loc,
          total: this.balances[emp][loc],
        });
      }
    }
    return results;
  }

  // Helper to set initial balances for tests
  setBalance(employeeId: string, locationId: string, total: number) {
    if (!this.balances[employeeId]) this.balances[employeeId] = {};
    this.balances[employeeId][locationId] = total;
  }

  private processedKeys = new Map<
    string,
    { success: boolean; newBalance: number; transactionId?: string }
  >();
}