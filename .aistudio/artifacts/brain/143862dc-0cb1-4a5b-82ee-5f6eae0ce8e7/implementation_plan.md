# HookRelay — Production Webhook Infrastructure Platform

HookRelay is a multi-tenant webhook ingestion, signing, queuing, and delivery platform engineered for reliability, strict workspace isolation, and real-time operational visibility. It combines a live runnable full-stack application on port 3000 (immediately interactive in this preview) with the complete modular monorepo (`NestJS` API, `Nuxt 3` dashboard, `BullMQ` delivery worker, outbox dispatcher, Node/TypeScript SDK, Docker Compose stack, Nginx egress/ingress configuration, CI/CD workflows, automated test suites, and technical documentation).

## User Review & Critical Decisions

> [!IMPORTANT]
> The confirmed architectural choices from clarification establish how HookRelay operates both inside this single-container preview and in full multi-service production deployments.

- **Confirmed Layout (Runnable Preview + Full Monorepo)**: The root workspace serves the live full-stack HookRelay application on port 3000 (`Express` API + delivery engine + `React` developer console) while co-housing the complete `hookrelay/` multi-service monorepo (`NestJS` API, `Nuxt 3` dashboard, standalone `BullMQ` worker, standalone outbox dispatcher, `Docker Compose`, `Nginx`, `GitHub Actions`, SDK, tests, and documentation), plus a Node-based archive bundler for generating a clean source ZIP without `node_modules` or secrets.
- **Confirmed Persistence & Queue Mode (External URIs + Dev Fallback)**: When `MONGODB_URI` (replica set) and `REDIS_URL` are supplied in environment configuration, the platform runs against real MongoDB multi-document transactions and Redis/BullMQ queues. When omitted in the sandbox, the port-3000 server transparently activates an ACID-style local transaction & durable outbox/queue engine backed by local disk/in-memory state so every feature remains functional and testable, while explicitly surfacing the active runtime mode in health checks and operational docs.
- **Confirmed Visual Identity (Dark Developer Console + Light Mode Toggle)**: Default dark developer telemetry aesthetic (`#0B1120` canvas, `#131C2E` structural surfaces, crisp 1px borders, `#6366F1` primary action accent, and tabular monospace metrics) paired with a full dual-theme light mode (`#F8FAFC` canvas, `#FFFFFF` surfaces) wired via `@custom-variant dark`.
- **Confirmed Test Receiver**: Includes a built-in controlled HTTP webhook receiver (`/api/v1/test-receiver/:token`) with live payload capture, HMAC-SHA256 signature verification feedback, and configurable response simulation (200 OK, 429 rate-limit, 500 error, or artificial latency) for safe end-to-end delivery and retry testing.

---

## 1. Overview & Core Concept

- **What It Does**: HookRelay ingests application events over an authenticated REST API, atomically persists events, deliveries, and outbox records, dispatches jobs reliably to background workers, signs outbound HTTP payloads with HMAC-SHA256, enforces SSRF protections, captures immutable attempt histories, manages Dead Letter Queues (DLQ), and surfaces real database-driven analytics and audit logs across 25 dedicated views.
- **Target Audience / Persona**: Backend engineers, platform/DevOps teams, and SaaS builders integrating reliable customer-facing webhooks who need Stripe/Svix-grade delivery guarantees, secret rotation, and tenant isolation.
- **Key Value**: Eliminates silent webhook loss, dual-write race conditions between database and queue, and outbound SSRF exposure while giving operators instant inspection, replay, and signature verification tooling.

---

## 2. User Experience & Visual Design

### Key User Flows
1. **Onboarding & Account Security**: Visitors land on the product overview page, register or sign in, verify email via a one-time token (displayed in dev mode / sent via configurable mailer), and manage active sessions or password resets.
2. **Workspace & Key Provisioning**: Users create or switch workspaces, invite team members with RBAC roles (`Owner`, `Admin`, `Developer`, `Viewer`), and generate scoped API keys whose raw token is displayed once before server-side peppered hashing.
3. **Endpoint & Subscription Setup**: Developers register HTTPS webhook endpoints (or one-click create a built-in test receiver endpoint), select subscribed event types or wildcards, configure timeouts and rate limits, and receive the one-time encrypted signing secret.
4. **Event Ingestion, Delivery & Inspection**: Events sent via `POST /api/v1/events` (with `Idempotency-Key`) or the dashboard's manual event composer trigger atomic delivery scheduling. Operators watch deliveries progress (`queued -> processing -> succeeded / retrying / failed`), inspect immutable `DeliveryAttempt` headers, payloads, and latency, and verify HMAC signatures in the live test receiver.
5. **Failure Recovery, DLQ & Observability**: Permanently failed deliveries enter the Dead Letter Queue for single or bulk replay; real-time analytics compute P95 latency, success rates, and time-series volume; immutable audit logs record every workspace mutation.

### Visual Identity & Theme
- **Aesthetic Direction**: High-precision developer observability console—calm, geometric, dense yet airy, free of ornamental clutter, status-dot spam, or fake metrics.
- **Color Palette & Mood**:
  - *Dark Mode (Default)*: `--background: #0B1120`, `--surface: #131C2E`, `--border: #1E293B`, `--foreground: #F1F5F9`, `--muted: #94A3B8`, `--primary: #6366F1`.
  - *Light Mode*: `--background: #F8FAFC`, `--surface: #FFFFFF`, `--border: #E2E8F0`, `--foreground: #0F172A`, `--muted: #475569`, `--primary: #4F46E5`.
  - *Semantic States (always paired with explicit text labels)*: Emerald (`#16A34A`) for succeeded/healthy, Amber (`#D97706`) for retrying/warning, Crimson (`#DC2626`) for failed/DLQ/revoked.
- **Typography & Hierarchy**: `Plus Jakarta Sans` for crisp UI headings and navigation, `DM Sans` for scannable 13px–15px body copy, and `JetBrains Mono` (`tabular-nums`) for all IDs, timestamps, HTTP codes, latencies, and JSON payloads.
- **Component Styling & Layout**: Persistent 256px sidebar + clean breadcrumb top bar (`gap-8`, single-line `whitespace-nowrap` controls) + single-elevation flat surface panels with 1px hairline borders, unboxed inline metadata separated by `·`, and complete empty, loading-skeleton, and error states on every view.

### Interactive Feedback & Motion
- Snappy 150ms–200ms `cubic-bezier(0.16, 1, 0.3, 1)` transitions on drawers, tabs, and confirmation modals (`opacity` and `transform` only).
- Non-blocking toast notifications for key generation, secret rotation, manual retries, and bulk DLQ replays, plus explicit confirmation dialogs for destructive actions (workspace deletion, key revocation, ownership transfer).

---

## 3. Key Product Decisions & Trade-Offs

- **Transactional Outbox Over Direct Queue Enqueue**
  - *Chosen Approach*: Persist `Event`, `Delivery`, and `OutboxRecord` inside a single atomic transaction before an independent outbox dispatcher claims and enqueues BullMQ jobs.
  - *Why*: Eliminates dual-write failure where an event is saved in MongoDB but lost before hitting Redis, or queued before the database commits.
  - *Alternatives Considered*: Direct `queue.add()` inside the HTTP handler—rejected because Redis/process failures leave orphaned database records.

- **Dual-Mode Storage Adapter for Preview Parity**
  - *Chosen Approach*: Write canonical Mongoose schemas, transactions, and BullMQ processors for the NestJS/worker services while providing an automatic dev fallback engine in the port-3000 runtime when `MONGODB_URI` / `REDIS_URL` are unset.
  - *Why*: Ensures the user can immediately register, ingest events, test deliveries, inspect retries, and view real aggregated analytics in the live preview without external infrastructure, while deploying seamlessly to real MongoDB replica sets and Redis in Docker/production.
  - *Alternatives Considered*: Requiring external cloud DBs before the preview can boot—rejected per user preference for immediate usability with real DB support.

- **Application SSRF Guard + Documented Egress Proxy**
  - *Chosen Approach*: Enforce strict URL parsing, scheme/port restrictions, DNS pre-resolution, IP-range blocking (IPv4/IPv6 loopback, private, link-local, metadata), IP pinning with TLS SNI preservation, and zero redirects in app code, paired with an isolated Docker/Nginx egress network architecture.
  - *Why*: Application checks defend against DNS rebinding and malicious URLs; network-level egress rules prevent bypasses if a worker process is ever exposed.
  - *Alternatives Considered*: Regex URL filtering alone—rejected as vulnerable to IPv6 notation, DNS rebinding, and redirect chains.

- **At-Least-Once Delivery Semantics with BullMQ as Single Retry Scheduler**
  - *Chosen Approach*: Delegate exponential backoff + jitter scheduling exclusively to BullMQ (`attempts` + `backoff`), use deterministic job IDs (`deliveryId`) for idempotent worker processing, and maintain a DB-to-queue reconciler for missed jobs.
  - *Why*: Prevents competing retry loops, duplicate backoff drift, and stuck deliveries after worker crashes.
  - *Alternatives Considered*: Custom `setTimeout` or cron retry loops competing with BullMQ—rejected due to race conditions and duplicate attempts.

---

## 4. Technical Architecture & Data Strategy *(Technical Reference)*

### System Architecture Diagram

```
┌─────────────────────────────────────────────────────────────────────────┐
│  Browser Client (25-View Dashboard: Nuxt 3 Monorepo + Port-3000 App)    │
└───────────────────────────────────┬─────────────────────────────────────┘
                                    │ HTTPS / Cookie + Bearer + CSRF
                                    v
┌─────────────────────────────────────────────────────────────────────────┐
│  Nginx Reverse Proxy (TLS, Request Limits, Rate-Limit Headers)          │
└───────────────────────────────────┬─────────────────────────────────────┘
                                    │
                                    v
┌─────────────────────────────────────────────────────────────────────────┐
│  API Server (/api/v1/*)                                                 │
│  ├── Auth, Sessions & CSRF    ├── Tenant RBAC & Workspaces              │
│  ├── Peppered API Keys        ├── AES-256-GCM Encrypted Endpoints       │
│  ├── Event Ingestion + Idemp. ├── Real Analytics & Audit Logs           │
│  └── Built-in Test Receiver (Controlled Egress Test Target)             │
└───────────┬───────────────────────────────────────────┬─────────────────┘
            │ Atomic Transaction                        │ Distributed Limits
            v                                           v
┌─────────────────────────────┐             ┌─────────────────────────────┐
│  MongoDB Replica Set        │             │  Redis (AOF Persistence)    │
│  • Users / Tokens / Sessions│             │  • BullMQ Delivery Queues   │
│  • Workspaces / Members     │             │  • Per-IP / Workspace Limits│
│  • API Keys / Endpoints     │             │  • Circuit Breaker State    │
│  • Events / Deliveries      │             └───────────┬─────────────────┘
│  • DeliveryAttempts / DLQ   │                         ^
│  • OutboxRecords / AuditLogs│                         │ Claim & Enqueue
└───────────┬─────────────────┘                         │
            │ Poll Unpublished / Recover Stale Claims   │
            └───────────────► Outbox Dispatcher ────────┘
                                                        │
                                                        v
                                              ┌───────────────────────────┐
                                              │  Delivery Worker Pool     │
                                              │  • Endpoint Concurrency   │
                                              │  • HMAC-SHA256 Signing    │
                                              │  • SSRF DNS-Pinned Client │
                                              │  • Attempt History & DLQ  │
                                              └─────────────┬─────────────┘
                                                            │ HTTPS POST
                                                            v
                                              ┌───────────────────────────┐
                                              │  Customer Webhook /       │
                                              │  Controlled Test Receiver │
                                              └───────────────────────────┘
```

### Data Model & Security Boundaries
- **Identity & Sessions**: `User` (Argon2id/scrypt password hash, verification status), `RefreshToken` (hashed token, `familyId`, `revokedAt`, reuse detection), `EmailVerificationToken`, and `PasswordResetToken` (one-time hashed with TTL). Access tokens remain short-lived JWTs; cookie-based refresh flows validate `Origin`/`Host` and CSRF headers and use `HttpOnly; Secure; SameSite=None; Partitioned` in embedded iframe contexts.
- **Tenant & Access Control**: `Workspace`, `WorkspaceMembership` (`Owner`, `Admin`, `Developer`, `Viewer`), and `WorkspaceInvitation`. Every tenant query resolves `workspaceId` strictly from authenticated session membership or validated API key—never trusting request-body/query `workspaceId` values—backed by compound workspace indexes.
- **API Keys & Secrets**: `ApiKey` stores only a server-peppered SHA-256/HMAC digest (`keyHash`), prefix, creator, scopes, `expiresAt`, and `lastUsedAt`. `Endpoint` encrypts signing secrets via AES-256-GCM with `keyVersion` for zero-downtime key rotation; raw keys and signing secrets are revealed once and never logged.
- **Event & Delivery Ledger**: `Event` enforces `(workspaceId, idempotencyKey)` uniqueness; `Delivery` tracks lifecycle (`queued`, `processing`, `retrying`, `succeeded`, `failed`, `dlq`, `cancelled`) and circuit-breaker metadata; `DeliveryAttempt` stores immutable per-attempt timestamps, HTTP status, duration, redacted headers, and bounded body previews; `OutboxRecord` tracks `status`, `lockedAt`, `lockOwner`, and `attempts`; `AuditLog` records immutable non-sensitive security and mutation events with correlation IDs.
- **Security Safeguards**: Every backend route validates inputs with strict schemas/DTOs to prevent NoSQL operator injection, checks role permissions server-side, redacts sensitive headers/tokens from logs and attempt previews, enforces per-IP/user/key/workspace Redis rate limits and workspace quotas, and runs outbound deliveries through DNS-pinned SSRF verification.

### Interactive Component & State Mapping
- **Auth & Session Views (`/login`, `/register`, `/verify-email`, `/forgot-password`, `/reset-password`, `/settings/security`)**: Form state validates email/password complexity, submits to `/api/v1/auth/*`, manages active refresh-token sessions, and supports single-session or all-device revocation.
- **Workspace Switcher & Team Views (`/workspaces/settings`, `/workspaces/members`)**: Loads workspaces from `/api/v1/workspaces`, enforces role gates in UI while verifying permissions on server, and handles invitations, role updates, ownership transfer, and deletion confirmations.
- **API Keys & Endpoints Views (`/api-keys`, `/endpoints`, `/endpoints/new`, `/endpoints/:id`)**: Creation drawers display the newly minted raw key or signing secret once in a copyable reveal modal; endpoint controls support live enable/disable, test ping, secret rotation, rate-limit/timeout tuning, and event-type subscription chips.
- **Events, Deliveries & DLQ (`/events`, `/events/:id`, `/deliveries`, `/deliveries/:id`, `/dlq`)**: Cursor-paginated tables with live search, status/event-type filters, manual event ingestion modal, delivery attempt timeline drawers, single retry/replay/cancel actions, and bounded bulk DLQ replay.
- **Analytics, Audit Logs, Test Receiver & Docs (`/analytics`, `/audit-logs`, `/test-receiver`, `/docs`)**: Date/endpoint/event-type filter bars drive real backend aggregation queries for throughput, success rate, average and P95 latency charts; the built-in test receiver streams incoming deliveries, checks `X-HookRelay-Signature`, and toggles simulated response codes; the API docs view provides interactive curl/Node SDK snippets.

### Monorepo & Verification Strategy
- **Monorepo Deliverables**: Complete `hookrelay/` workspace containing `apps/api` (NestJS), `apps/dashboard` (Nuxt 3 + Pinia + Chart.js/ECharts), `apps/worker` (BullMQ consumer + SSRF HTTP client), `apps/outbox-dispatcher`, `packages/shared`, `packages/sdk-node` (canonical HMAC verification + timestamp replay protection + examples), `packages/config`, `infrastructure/docker` & `infrastructure/nginx`, `.github/workflows` CI/CD, `docs/` (architecture, ADR, security/SSRF threat model, runbooks, replica set/backup guides), `tests/` (unit, integration, E2E, SSRF, load test script), and a Node script to bundle the clean ZIP archive.
- **End-to-End Verification**: Run TypeScript checks, ESLint, production builds, unit/integration/E2E tests (exercising auth, refresh rotation & reuse detection, tenant isolation, idempotency, transactional outbox, BullMQ/dev delivery retries, attempt history, DLQ replay, HMAC SDK verification, SSRF rejection of private/metadata/IPv6/redirect targets, rate limits, and real analytics aggregation), and explicitly report exact execution coverage for both the port-3000 runtime and the monorepo packages.
