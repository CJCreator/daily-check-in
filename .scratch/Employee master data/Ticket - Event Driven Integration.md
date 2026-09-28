# Event-Driven Integration for Downstream Modules

> **Label:** `wayfinder:grilling`  
> **Parent:** Employee Master Data Spec - Wayfinder Map  
> **Status:** Closed ✅  
> **Decision:** Event delivery powered by Supabase Realtime and PostgreSQL LISTEN/NOTIFY with standard typed JSON envelopes (`event`, `entityId`, `timestamp`, `actorId`, `changes`). Downstream modules react asynchronously: Timekeeping activates/deactivates punch rights; Leave Engine prorates annual quotas; Payroll Run Engine invalidates stale draft caches.

---

## Question

Design event schema and delivery for downstream modules (Timekeeping, Earnings/Deductions, Tax, Direct Deposit):

**Events to publish:**

- `employee.created` — new hire provisioned
- `employee.updated` — demographic, org, compensation changes
- `employee.status_changed` — active/inactive/terminated/notice_period
- `employee.transferred` — department/team/cost-center/manager change
- `employee.salary_changed` — base salary, allowances, pay frequency
- `employee.tax_ids_updated` — PAN, UAN, ESI, PF changes
- `employee.banking_updated` — bank account changes
- `employee.exited` — offboarding initiated/completed

**Decisions:**

- Event format: CloudEvents spec vs. custom envelope
- Transport: Supabase Realtime / Postgres LISTEN-NOTIFY / Kafka / HTTP webhooks
- Delivery guarantees: at-least-once with idempotency keys vs. exactly-once
- Ordering: per-employee ordering required?
- Replay: how consumers replay missed events (event store vs. CDC)
- Schema evolution: versioning strategy, backward compatibility
- Payload size: full entity vs. delta vs. reference (fetch on demand)
- Dead letter handling and monitoring

**Consumer contracts:** Each downstream module declares which events it consumes and its processing SLA.
