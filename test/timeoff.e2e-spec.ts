import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { ScheduleModule } from '@nestjs/schedule';
import { AppController } from '../src/app.controller';
import { TimeOffService } from '../src/time-off/time-off.service';
import { BalanceService } from '../src/balance/balance.service';
import { HcmService } from '../src/hcm/hcm.service';
import { SyncSchedulerService } from '../src/sync/sync-scheduler.service';
import { Balance } from '../src/entities/balance.entity';
import { TimeOffRequest } from '../src/entities/time-off-request.entity';

describe('TimeOff e2e', () => {
  let app: INestApplication;
  let hcm: HcmService;
  let dataSource: DataSource;
  let balanceRepo: Repository<Balance>;
  let requestRepo: Repository<TimeOffRequest>;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [
        ScheduleModule.forRoot(),
        TypeOrmModule.forRoot({
          type: 'better-sqlite3',
          database: ':memory:',
          entities: [Balance, TimeOffRequest],
          synchronize: true,
        }),
        TypeOrmModule.forFeature([Balance, TimeOffRequest]),
      ],
      controllers: [AppController],
      providers: [TimeOffService, BalanceService, HcmService, SyncSchedulerService],
    }).compile();

    app = moduleFixture.createNestApplication();
    await app.init();

    hcm = app.get(HcmService);
    dataSource = app.get(DataSource);
    balanceRepo = dataSource.getRepository(Balance);
    requestRepo = dataSource.getRepository(TimeOffRequest);
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    // Clear tables between tests
    await requestRepo.clear();
    await balanceRepo.clear();
    // Reset HCM state (in‑memory mock)
    (hcm as any).balances = {};
    (hcm as any).processedKeys.clear();
  });

  const EMP = 'emp1';
  const LOC = 'loc1';

  it('should show available balance as 0 when no data', async () => {
    const res = await request(app.getHttpServer())
      .get(`/balances/${EMP}/${LOC}`)
      .expect(200);
    expect(res.body.available).toBe(0);
  });

  it('should allow submission when HCM balance is sufficient', async () => {
    hcm.setBalance(EMP, LOC, 10);
    const res = await request(app.getHttpServer())
      .post('/requests')
      .send({ employeeId: EMP, locationId: LOC, days: 2 })
      .expect(201);
    expect(res.body.status).toBe('PENDING_APPROVAL');
    const bal = await request(app.getHttpServer())
      .get(`/balances/${EMP}/${LOC}`)
      .expect(200);
    expect(bal.body.available).toBe(8);
  });



  it('should reject submission if HCM balance too low', async () => {
    hcm.setBalance(EMP, LOC, 1);
    const res = await request(app.getHttpServer())
      .post('/requests')
      .send({ employeeId: EMP, locationId: LOC, days: 2 })
      .expect(409);
  });

  it('should prevent double spend via reservation (concurrent submissions)', async () => {
    hcm.setBalance(EMP, LOC, 3);
    // Send two requests quickly (same employee & location)
    const [res1, res2] = await Promise.all([
      request(app.getHttpServer())
        .post('/requests')
        .send({ employeeId: EMP, locationId: LOC, days: 2 }),
      request(app.getHttpServer())
        .post('/requests')
        .send({ employeeId: EMP, locationId: LOC, days: 2 }),
    ]);
    // One should be 201, the other 409
    const statuses = [res1.status, res2.status];
    expect(statuses).toContain(201);
    expect(statuses).toContain(409);
  });

  it('should handle idempotency keys to prevent duplicate submissions', async () => {
    hcm.setBalance(EMP, LOC, 10);
    const key = 'idem-123';
    const res1 = await request(app.getHttpServer())
      .post('/requests')
      .send({ employeeId: EMP, locationId: LOC, days: 1, idempotencyKey: key })
      .expect(201);
    const res2 = await request(app.getHttpServer())
      .post('/requests')
      .send({ employeeId: EMP, locationId: LOC, days: 1, idempotencyKey: key })
      .expect(201);
    // Should be the same request ID
    expect(res2.body.id).toBe(res1.body.id);
  });

  it('should approve request and reflect new balance', async () => {
    hcm.setBalance(EMP, LOC, 10);
    const submit = await request(app.getHttpServer())
      .post('/requests')
      .send({ employeeId: EMP, locationId: LOC, days: 2 })
      .expect(201);
    // Approve
    await request(app.getHttpServer())
      .post(`/requests/${submit.body.id}/approve`)
      .expect(200);
    // Check balance: now 10-2 = 8 total, reserved 0
    const bal = await request(app.getHttpServer())
      .get(`/balances/${EMP}/${LOC}`)
      .expect(200);
    expect(bal.body.available).toBe(8);
  });

  it('should reject request if HCM refuses deduction', async () => {
    // Artificially lower HCM balance after submission (simulate external change)
    hcm.setBalance(EMP, LOC, 10);
    const submit = await request(app.getHttpServer())
      .post('/requests')
      .send({ employeeId: EMP, locationId: LOC, days: 3 })
      .expect(201);
    // Before approval, drop HCM balance to 2 (external correction)
    hcm.setBalance(EMP, LOC, 2);
    const approveRes = await request(app.getHttpServer())
      .post(`/requests/${submit.body.id}/approve`)
      .expect(400); // Bad Request because HCM refuses
    // Reservation should be released, available now = 2 (HCM balance)
    const bal = await request(app.getHttpServer())
      .get(`/balances/${EMP}/${LOC}`)
      .expect(200);
    expect(bal.body.available).toBe(2);
  });

  it('should handle concurrent approvals gracefully (optimistic lock on balance)', async () => {
    // Two requests from same employee, approve both quickly
    hcm.setBalance(EMP, LOC, 5);
    const req1 = await request(app.getHttpServer())
      .post('/requests')
      .send({ employeeId: EMP, locationId: LOC, days: 2 });
    const req2 = await request(app.getHttpServer())
      .post('/requests')
      .send({ employeeId: EMP, locationId: LOC, days: 2 });
    expect(req1.status).toBe(201);
    expect(req2.status).toBe(201); // both should be created because 5-2-2=1 available

    const [ap1, ap2] = await Promise.all([
      request(app.getHttpServer()).post(`/requests/${req1.body.id}/approve`),
      request(app.getHttpServer()).post(`/requests/${req2.body.id}/approve`),
    ]);
    // Both should succeed because HCM had 5, now 1
    expect(ap1.status).toBe(200);
    expect(ap2.status).toBe(200);
    const finBal = await request(app.getHttpServer())
      .get(`/balances/${EMP}/${LOC}`);
    expect(finBal.body.available).toBe(1);
  });

  it('batch sync updates local totals', async () => {
    hcm.setBalance(EMP, LOC, 10);
    // No requests yet; local total may be 0 because we haven't fetched.
    // The batch sync will bring it up to date.
    const resBefore = await request(app.getHttpServer())
      .get(`/balances/${EMP}/${LOC}`);
    // Initially there's no local row, available = 0
    expect(resBefore.body.available).toBe(0);

    // Trigger sync manually by calling the service (not through cron, but direct)
    const syncService = app.get(SyncSchedulerService);
    await syncService.handleCron();

    const resAfter = await request(app.getHttpServer())
      .get(`/balances/${EMP}/${LOC}`);
    expect(resAfter.body.available).toBe(10);
  });
});