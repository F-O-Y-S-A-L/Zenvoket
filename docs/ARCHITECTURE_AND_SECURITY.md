# Architecture, Security & SSRF Threat Model

## 1. Transactional Outbox & Single Retry Scheduler
1. `POST /api/v1/events` validates the API key (`HMAC-SHA256(pepper, rawKey)`) and JSON payload.
2. Within a MongoDB replica-set transaction (`session.withTransaction`), HookRelay inserts:
   - `Event` (enforcing unique partial index on `(workspaceId, idempotencyKey)`)
   - `Delivery` records for all enabled endpoints matching the event type (exact or `*` / `prefix.*`)
   - `OutboxRecord` rows (`status: 'pending'`)
3. `apps/outbox-dispatcher` atomically claims records (`findOneAndUpdate`), recovers claims older than 30s, publishes to BullMQ with deterministic `jobId`, and marks `published`.
4. BullMQ is the **single retry scheduler** (`attempts` + exponential backoff + jitter). Worker error handlers never schedule competing timers.

## 2. Authentication & Session Security
- Short-lived JWT access tokens (15m).
- Refresh tokens stored as SHA-256 hashes with `familyId`.
- Refresh rotation revokes the previous token and issues a successor. Reuse of any revoked token revokes the entire `familyId`.
- Cookie-based refresh enforces `HttpOnly; Secure; SameSite=None; Partitioned` and CSRF `Origin` / `X-Requested-With` checks.

## 3. Signing & Secret Encryption
- Endpoint secrets (`whsec_...`) are encrypted at rest with AES-256-GCM using versioned keys derived from `SIGNING_MASTER_KEY`.
- Canonical signed string: `${timestamp}.${eventId}.${eventType}.${rawBody}`.
- Header format: `X-HookRelay-Signature: t=${timestamp},v1=${hmacHex}` (with optional `v1_prev` during rotation).

## 4. SSRF Threat Model & Network Egress Enforcement
Application layer (`packages/shared`):
- Rejects non-HTTPS schemes (unless `ALLOW_HTTP_WEBHOOKS=true` in dev), embedded URL credentials, restricted ports, loopback, RFC1918 private CIDRs, CGNAT, link-local / cloud metadata (`169.254.169.254`), IPv6 loopback/ULA/link-local/IPv4-mapped (`::ffff:127.0.0.1`), and multicast.
- Resolves DNS before connecting, checks every A/AAAA record, pins the validated IP in `http.request` / `https.request` while preserving TLS `servername` SNI, and disables HTTP redirects.

Network layer (`docker-compose.yml`):
- `mongodb` and `redis` reside strictly on `hookrelay_internal` (`internal: true` bridge with no internet or host exposure in production).
- Only `worker` attaches to `hookrelay_egress`, which in production should route through a dedicated egress proxy (e.g. Smokescreen or Squid ACL) blocking RFC1918/metadata CIDRs at the firewall layer.
