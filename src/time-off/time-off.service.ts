import { Injectable, BadRequestException, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, In } from 'typeorm';
import { TimeOffRequest, RequestStatus } from '../entities/time-off-request.entity';
import { BalanceService } from '../balance/balance.service';
import { HcmService } from '../hcm/hcm.service';
import { v4 as uuid } from 'uuid';


@Injectable()
export class TimeOffService {
  constructor(
    @InjectRepository(TimeOffRequest)
    private requestRepo: Repository<TimeOffRequest>,
    private balanceService: BalanceService,
    private hcmService: HcmService,
  ) {}

  /** Employee submits a time‑off request */
  async submit(
    employeeId: string,
    locationId: string,
    days: number,
    idempotencyKey?: string,
  ): Promise<TimeOffRequest> {
    // Idempotency check
    if (idempotencyKey) {
      const existing = await this.requestRepo.findOne({
        where: { idempotencyKey },
      });
      if (existing) return existing;
    }

    // 1. Fetch real‑time balance from HCM
    const hcmTotal = await this.hcmService.getBalance(employeeId, locationId);

    // 2. Reserve days atomically (with fresh HCM total)
    await this.balanceService.reserveDays(
      employeeId,
      locationId,
      days,
      hcmTotal,
    );

    // 3. Create request in PENDING_APPROVAL
    const request = this.requestRepo.create({
      employeeId,
      locationId,
      days,
      idempotencyKey: idempotencyKey ?? uuid(), // generate one if not given
      status: RequestStatus.PENDING_APPROVAL,
    });
    return this.requestRepo.save(request);
  }

  /** Manager approves request */
  async approve(requestId: string): Promise<TimeOffRequest> {
    const request = await this.requestRepo.findOne({ where: { id: requestId } });
    if (!request) throw new NotFoundException('Request not found');
    if (request.status !== RequestStatus.PENDING_APPROVAL)
      throw new BadRequestException('Request is not in pending approval state');

    // Call HCM deduction with idempotency key
    const result = await this.hcmService.deduct(
      request.employeeId,
      request.locationId,
      request.days,
      `approve-${request.idempotencyKey}`,
    );

    if (result.success) {
      // Deduction successful: finalize
      request.status = RequestStatus.APPROVED;
      request.hcmTransactionId = result.transactionId;
      await this.requestRepo.save(request);
      // Release reservation (days are now spent)
      await this.balanceService.releaseReservation(
        request.employeeId,
        request.locationId,
        request.days,
      );
      // Update local total to HCM's new balance
      await this.balanceService.updateTotal(
        request.employeeId,
        request.locationId,
        result.newBalance,
      );
      return request;
    } else {
      // HCM rejected (insufficient balance)
      request.status = RequestStatus.REJECTED;
      await this.requestRepo.save(request);
      // Release reservation and update total to reflect HCM's lower balance
      await this.balanceService.releaseReservation(
        request.employeeId,
        request.locationId,
        request.days,
      );
      await this.balanceService.updateTotal(
        request.employeeId,
        request.locationId,
        result.newBalance, // current HCM balance
      );
      throw new BadRequestException(
        `HCM declined: insufficient balance. Current balance: ${result.newBalance}`,
      );
    }
  }

  /** Manager rejects request */
  async reject(requestId: string): Promise<TimeOffRequest> {
    const request = await this.requestRepo.findOne({ where: { id: requestId } });
    if (!request) throw new NotFoundException();
    if (request.status !== RequestStatus.PENDING_APPROVAL)
      throw new BadRequestException('Invalid status');

    request.status = RequestStatus.REJECTED;
    await this.requestRepo.save(request);
    await this.balanceService.releaseReservation(
      request.employeeId,
      request.locationId,
      request.days,
    );
    return request;
  }

  /** Get all requests for an employee (for dashboard) */
  async getEmployeeRequests(employeeId: string): Promise<TimeOffRequest[]> {
    return this.requestRepo.find({ where: { employeeId } });
  }

  // For the batch sync: retry PENDING_HCM requests
  async retryPendingHcmRequests() {
    const pending = await this.requestRepo.find({
      where: { status: RequestStatus.PENDING_HCM },
    });
    for (const req of pending) {
      try {
        await this.approve(req.id); // idempotent deduction will handle it
      } catch (e) {
        // if still insufficient, it will be marked REJECTED
      }
    }
  }
}