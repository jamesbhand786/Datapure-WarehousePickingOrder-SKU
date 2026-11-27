# Warehouse Picking Service — Full-stack starter

A React picking console plus a Node.js/Express API, PostgreSQL, Redis and BullMQ worker.

## Run
1. Install Docker Desktop and start it.
2. Start the supplied mock marketplace on your host: `node database/mock-marketplace.js`.
3. From this directory run: `docker compose up --build`.
4. Open the UI at http://localhost:5173 and API at http://localhost:3000.

The mock marketplace is intentionally not included as a Compose service, per the assignment. On Linux, `host.docker.internal` is mapped to the host gateway in the worker service.

## Sample API
- `POST /orders/1/claim` with `X-User-Id: picker-1`
- `POST /orders/1/scan` with `X-User-Id: picker-1` and JSON `{ "code": "B1042-1" }`
- `GET /orders/1`
- `POST /orders/1/release`
- `POST /orders/13/report/retry` (only after a report has failed)

## Important implementation notes
- Redis Lua scripts make claim, renew and release ownership checks atomic.
- Scanning and marking the final order line are protected by a PostgreSQL transaction and order row lock.
- BullMQ performs marketplace reporting outside the scan request.
- A marketplace `409` is treated as success because it means that external order already has a report. This handles the ambiguous timeout case where the marketplace accepted a slow request but the worker did not receive the response.
- The mock marketplace de-duplicates by external order ID. Exactly-once acceptance depends on that marketplace-side idempotency behavior; a client alone cannot guarantee exactly-once delivery across network failures.
- This is a starter implementation. Review and add automated integration tests, transactional outbox recovery, and worker crash/restart reconciliation before production submission.
