import { Injectable, ConflictException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, EntityManager } from 'typeorm';
import { Balance } from '../entities/balance.entity';

@Injectable()
export class BalanceService {
  constructor(
    @InjectRepository(Balance)
    private balanceRepo: Repository<Balance>,
  ) {}

  /** Get current availability (non‑blocking) */
  async getAvailable(employeeId: string, locationId: string): Promise<number> {
    const balance = await this.balanceRepo.findOne({
      where: { employeeId, locationId },
    });
    if (!balance) return 0;
    return balance.total - balance.reserved;
  }

  /**
   * Reserve days atomically, given the latest HCM total.
   * Uses optimistic locking (version column) to prevent race conditions.
   */
  async reserveDays(
    employeeId: string,
    locationId: string,
    days: number,
    freshTotalFromHcm: number,
    entityManager?: EntityManager, // pass in transaction if needed
  ): Promise<Balance> {
    const repo = entityManager
      ? entityManager.getRepository(Balance)
      : this.balanceRepo;

    return await repo.manager.transaction(async (transactionalEM) => {
      const transactionalRepo = transactionalEM.getRepository(Balance);

      // Ensure balance row exists
      let balance = await transactionalRepo.findOne({
        where: { employeeId, locationId },
      });
      if (!balance) {
        balance = transactionalRepo.create({
          employeeId,
          locationId,
          total: 0,
          reserved: 0,
        });
      }

      // Use the higher of the cached total and fresh HCM total (never lose a bonus)
      balance.total = Math.max(balance.total, freshTotalFromHcm);

      const available = balance.total - balance.reserved;
      if (available < days) {
        throw new ConflictException('Insufficient balance');
      }

      balance.reserved += days;
      try {
        // optimistic lock: version is auto-incremented on save
        return await transactionalRepo.save(balance);
      } catch (err) {
        // If version conflict, TypeORM throws QueryFailedError for SQLITE_BUSY or similar.
        // We rethrow a ConflictException to signal retry.
        if (err.message.includes('SQLITE_BUSY') || err.message.includes('optimistic')) {
          throw new ConflictException('Concurrent update detected, retry');
        }
        throw err;
      }
    });
  }

  async releaseReservation(
    employeeId: string,
    locationId: string,
    days: number,
    entityManager?: EntityManager,
  ) {
    const repo = entityManager
      ? entityManager.getRepository(Balance)
      : this.balanceRepo;
    const balance = await repo.findOne({ where: { employeeId, locationId } });
    if (!balance) return;
    balance.reserved = Math.max(0, balance.reserved - days);
    await repo.save(balance);
  }

  /** Update total from batch sync without touching reserved */
  async updateTotal(
    employeeId: string,
    locationId: string,
    newTotal: number,
  ) {
    let balance = await this.balanceRepo.findOne({
      where: { employeeId, locationId },
    });
    if (!balance) {
      balance = this.balanceRepo.create({
        employeeId,
        locationId,
        total: newTotal,
        reserved: 0,
      });
    } else {
      balance.total = newTotal;
    }
    return this.balanceRepo.save(balance);
  }
}