# Time‑Off Microservice

A backend microservice for managing employee time‑off requests with strong balance integrity guarantees, built with NestJS and SQLite. Designed to synchronise with an external Human Capital Management (HCM) system that acts as the authoritative source of truth.

## Problem Addressed

When two systems can independently change time‑off balances, keeping a local view consistent is error‑prone. This service demonstrates:

- How to prevent double‑spending of leave days via local reservations and optimistic locking.
- How to gracefully handle external balance changes (e.g., work‑anniversary bonuses) that occur while a request is pending.
- How to recover from partial failures when writing to the HCM, using idempotency and retry mechanisms.

## Architecture

The service treats the HCM as the ultimate authority but caches balances locally for fast reads. A reservation mechanism locks days as soon as a request is submitted, ensuring concurrent requests cannot overspend.

### Key Design Decisions

- **Validate at submission, not only at approval** – a real‑time HCM balance check is performed when the employee creates the request, preventing doomed approvals.
- **Local reservations with optimistic locking** – prevents double‑spend within the service even under concurrent load.
- **Idempotent HCM deduction on approval** – safe to retry without double‑deducting.
- **Batch reconciliation** – a periodic job pulls the full balance snapshot from the HCM to correct any drift (e.g., bonuses added externally).
- **PENDING_HCM state** – requests that encounter a transient HCM failure are parked and automatically retried.

### Request Lifecycle

1. Employee views available balance: `cached HCM total – reserved days`.
2. Employee submits request:
   - HCM real‑time balance is fetched.
   - Transaction atomically checks availability and increments `reserved`.
   - Request created with status `PENDING_APPROVAL`.
3. Manager approves:
   - Service calls HCM deduction endpoint with idempotency key.
   - On success: request becomes `APPROVED`, reservation released, local balance updated.
   - On failure: request rejected, reservation released, error returned.
4. Manager rejects:
   - Reservation released, status `REJECTED`, no HCM call.
5. Background sync:
   - Every 5 minutes, the batch HCM endpoint updates cached totals.
   - Any `PENDING_HCM` requests are retried.

## Tech Stack

- **Framework**: NestJS (Node.js, TypeScript)
- **Database**: SQLite via TypeORM (better‑sqlite3 driver)
- **Testing**: Jest, Supertest (in‑memory SQLite for isolation)
- **Mock HCM**: In‑memory service that simulates real‑time and batch endpoints

## Getting Started

### Prerequisites

- Node.js >= 18
- npm

### Installation

```bash
git clone <repo-url>
cd timeoff-service
npm install
```

### Running the Service

```bash
npm run start:dev
```

The server starts on http://localhost:3000.

### Running Tests

```bash
npm run test:e2e
```

All tests use an in‑memory database and a mocked HCM. No external dependencies required.

## Test Coverage

The e2e suite verifies:

- Basic balance display  
- Successful and rejected submissions  
- Double‑spend prevention via concurrent submissions  
- Idempotency of duplicate requests  
- Approval path and balance reflection  
- HCM deduction failure after submission (external balance drop)  
- Concurrent approvals with optimistic locking  
- Batch sync updating local totals  

## API Endpoints

| Method | Path                          | Description                         |
|--------|-------------------------------|-------------------------------------|
| GET    | /balances/:employeeId/:locationId | Get available balance               |
| POST   | /requests                     | Submit a time‑off request           |
| POST   | /requests/:id/approve         | Approve a request (manager)         |
| POST   | /requests/:id/reject          | Reject a request (manager)          |
| GET    | /requests/:employeeId         | Get employee’s requests             |

### Example Request (submit)

```json
POST /requests
Content-Type: application/json

{
  "employeeId": "emp1",
  "locationId": "loc1",
  "days": 2,
  "idempotencyKey": "optional-client-key"
}
```

## Future Enhancements

- Webhook‑driven balance updates: If the HCM provides push notifications, the batch sync can be replaced with an event‑driven invalidation mechanism.
- Configurable database: Switch to PostgreSQL for production via environment variables.
- Docker support: Containerise the service for easier deployment.

## License

MIT