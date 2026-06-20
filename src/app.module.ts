import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ScheduleModule } from '@nestjs/schedule';
import { AppController } from './app.controller';
import { BalanceService } from './balance/balance.service';
import { TimeOffService } from './time-off/time-off.service';
import { HcmService } from './hcm/hcm.service';
import { SyncSchedulerService } from './sync/sync-scheduler.service';
import { Balance } from './entities/balance.entity';
import { TimeOffRequest } from './entities/time-off-request.entity';

@Module({
  imports: [
    ScheduleModule.forRoot(),
    TypeOrmModule.forRoot({
  type: 'better-sqlite3',
  database: 'timeoff.db',
  entities: [Balance, TimeOffRequest],
  synchronize: true,
}),
    TypeOrmModule.forFeature([Balance, TimeOffRequest]),
  ],
  controllers: [AppController],
  providers: [BalanceService, TimeOffService, HcmService, SyncSchedulerService],
})
export class AppModule {}