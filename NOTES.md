# Notes

## Run
- `node database/mock-marketplace.js` on the host.
- `docker compose up --build`.
- UI: http://localhost:5173; API: http://localhost:3000.

## Decisions
- PostgreSQL stores orders, products and pick lines.
- Redis Lua scripts provide atomic lock ownership and TTL handling.
- PostgreSQL row locking serializes scans/completion for an order.
- BullMQ retries temporary marketplace failures with exponential backoff.
- Marketplace 200 and 409 are treated as successful report outcomes.

## Known limitations
- Add a transactional outbox/reconciliation process so a process crash between committing order completion and enqueueing the BullMQ job cannot strand a PENDING report.
- Add comprehensive automated integration and concurrency tests.
- Add request validation, structured logging, graceful shutdown, and security hardening.
- A marketplace that does not deduplicate by external order ID cannot provide a strict exactly-once guarantee over an unreliable network.

## Next steps
- Add a database-backed outbox written in the same transaction as order completion.
- Add a scheduler that re-enqueues pending outbox events.
- Test simultaneous claim/scan requests and worker restart/timeout scenarios.
