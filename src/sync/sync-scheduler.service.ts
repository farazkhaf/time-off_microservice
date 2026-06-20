import { Injectable } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { HcmService } from '../hcm/hcm.service';
import { BalanceService } from '../balance/balance.service';
import { TimeOffService } from '../time-off/time-off.service';

@Injectable()
export class SyncSchedulerService {
  constructor(
    private readonly hcmService: HcmService,
    private readonly balanceService: BalanceService,
    private readonly timeOffService: TimeOffService,
  ) {}

  @Cron('0 */5 * * * *') // every 5 minutes
  async handleCron() {
    // 1. Refresh all balances from batch endpoint
    const allBalances = await this.hcmService.getAllBalances();
    for (const b of allBalances) {
      await this.balanceService.updateTotal(b.employeeId, b.locationId, b.total);
    }

    // 2. Retry any PENDING_HCM requests
    await this.timeOffService.retryPendingHcmRequests();
  }
}