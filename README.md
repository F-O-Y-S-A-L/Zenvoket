# HookRelay — Production Webhook Infrastructure Platform

HookRelay is a multi-tenant webhook ingestion, signing, queuing, and delivery platform engineered around MongoDB replica-set transactions, the Transactional Outbox pattern, BullMQ retry scheduling, HMAC-SHA256 signing, and DNS-pinned SSRF defenses.

## Monorepo Layout

- `apps/dashboard-react`: React 19 + Vite + Tailwind CSS developer console (served directly on port 3000 with the Express API).
- `apps/legacy-express`: Express runtime (`server.ts` + `server/`) with MongoDB + Redis support and local ACID/queue fallback for single-process preview.
- `apps/api`: NestJS REST API (`/api/v1/*`) with Swagger OpenAPI (`/api/docs`), Pino structured logging, Argon2id password hashing, JWT + rotating refresh token families, workspace RBAC, and MongoDB replica-set transactions.
- `apps/outbox-dispatcher`: Standalone outbox dispatcher claiming pending records atomically, recovering stale locks, publishing idempotent jobs to BullMQ, and running DB-to-queue reconciliation.
- `apps/worker`: Standalone BullMQ delivery worker executing DNS-pinned HTTP POSTs, HMAC-SHA256 payload signing, circuit breaking, immutable `DeliveryAttempt` capture, and DLQ routing.
- `apps/dashboard-nuxt`: Nuxt 3 + Vue 3 + Tailwind CSS + Pinia developer console.
- `packages/config`: Typed environment & policy loader (`@hookrelay/config`).
- `packages/shared`: AES-256-GCM envelope encryption, canonical HMAC signing, and SSRF IP/DNS validation (`@hookrelay/shared`).
- `packages/sdk-node`: Official `@hookrelay/sdk-node` verification SDK (`constructEvent`, `verifyWebhookSignature`).
- `infrastructure/`: Multi-stage non-root Dockerfiles (`infrastructure/docker/`) and Nginx reverse proxy config (`infrastructure/nginx/`).
- `tests/`: Vitest E2E/unit suites (`tests/e2e/`, `tests/unit/security-and-sdk.test.ts`) and Jest unit tests (`tests/unit/sdk-and-ssrf.test.ts`).
- `scripts/`: Zip export, load-test, and MongoDB index migration utilities.
- `docs/`: Architecture, database design, SSRF threat model, operational runbooks, and ADRs.

## Quick Start (Docker Compose)

1. Copy `.env.example` to `.env` and populate 32+ byte random secrets (`JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `API_KEY_PEPPER`, `SIGNING_MASTER_KEY`).
2. Start the full stack (MongoDB single-node replica set `rs0`, Redis AOF, API, Outbox Dispatcher, Worker, Nuxt Dashboard, Nginx):
   ```bash
   docker compose up -d --build
   ```
3. Verify readiness:
   ```bash
   curl -s http://localhost/api/v1/health/ready
   ```

## Local Development

Single-process Express + React console (port 3000):

```bash
npm run dev
```

Full monorepo services:

```bash
npm run build:packages
npm run dev:api
npm run dev:outbox
npm run dev:worker
npm run dev:dashboard
```

## Verification & Testing

```bash
npm run lint
npm test
npm run build
```

## Delivery Guarantees & Semantics

HookRelay guarantees **at-least-once** HTTP delivery. Exactly-once HTTP delivery across untrusted networks is impossible; webhook receivers must deduplicate using `X-HookRelay-Event-Id` (exposed as `event.id` in `@hookrelay/sdk-node`).
