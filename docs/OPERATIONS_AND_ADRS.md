# Operations Runbooks, Observability & ADRs

## 1. MongoDB Replica Set & Backup/Restore
- Transactions require a replica set (`rs0`). In Docker Compose, `mongo-init` runs `rs.initiate()`.
- **Backup**: `mongodump --uri="$MONGODB_URI" --oplog --archive=backup.gz --gzip`
- **Restore**: `mongorestore --uri="$MONGODB_URI" --oplogReplay --archive=backup.gz --gzip`
- **Redis Persistence**: Redis runs with `--appendonly yes` (AOF) on persistent volume `redis_data`.

## 2. Observability & Operational Alerts
- **Structured Logging**: Pino JSON logs with `correlationId` (`X-Request-Id`) and automated redaction of `authorization`, `cookie`, `x-api-key`, `passwordHash`, and `signingSecret`.
- **OpenTelemetry Strategy**: Attach `@opentelemetry/sdk-node` auto-instrumentation in `main.ts` across API, Outbox Dispatcher, and Worker, propagating `traceparent` via BullMQ job metadata.
- **Alert Thresholds**:
  - Outbox stuck records (`status=claimed` > 30s) > 0 for 2 minutes
  - Delivery failure rate > 15% over 5 minutes
  - BullMQ waiting/delayed backlog > 10,000 jobs
  - `/api/v1/health/ready` returning HTTP 503

## 3. Architecture Decision Records (ADRs)
- **ADR-001 (Transactional Outbox)**: Chosen over direct `queue.add()` inside HTTP handlers to eliminate dual-write data loss.
- **ADR-002 (Single Retry Scheduler via BullMQ)**: Chosen over custom DB polling retry loops to prevent duplicate attempt storms.
- **ADR-003 (MongoDB as Durable DLQ Source of Truth)**: Dead-letter deliveries remain queryable and auditable in MongoDB regardless of Redis eviction/retention.
- **ADR-004 (DNS-Pinned HTTP Client + Egress Network Isolation)**: Prevents DNS rebinding and internal metadata access across both app and container network boundaries.
