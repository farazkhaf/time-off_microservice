import {
  Controller,
  Get,
  Post,
  Param,
  Body,
  HttpCode,
} from '@nestjs/common';
import { TimeOffService } from './time-off/time-off.service';
import { BalanceService } from './balance/balance.service';

@Controller()
export class AppController {
  constructor(
    private readonly timeOffService: TimeOffService,
    private readonly balanceService: BalanceService,
  ) {}

  @Get('/balances/:employeeId/:locationId')
  async getBalance(
    @Param('employeeId') employeeId: string,
    @Param('locationId') locationId: string,
  ) {
    const available = await this.balanceService.getAvailable(employeeId, locationId);
    return { employeeId, locationId, available };
  }

  @Post('/requests')
  async submitRequest(
    @Body()
    body: {
      employeeId: string;
      locationId: string;
      days: number;
      idempotencyKey?: string;
    },
  ) {
    return this.timeOffService.submit(
      body.employeeId,
      body.locationId,
      body.days,
      body.idempotencyKey,
    );
  }

  @Post('/requests/:id/approve')
  @HttpCode(200)
  approveRequest(@Param('id') id: string) {
    return this.timeOffService.approve(id);
  }

  @Post('/requests/:id/reject')
  @HttpCode(200)
  rejectRequest(@Param('id') id: string) {
    return this.timeOffService.reject(id);
  }

  @Get('/requests/:employeeId')
  getEmployeeRequests(@Param('employeeId') employeeId: string) {
    return this.timeOffService.getEmployeeRequests(employeeId);
  }
}