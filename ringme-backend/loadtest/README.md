# Staging Load Test Kit (1-Lakh Peak Simulation)

> **CRITICAL:** Never run any script in this folder against production. All scripts enforce `STAGING_ONLY=true` and reject production URLs.

## Prerequisites
1. Provision an isolated **staging** stack matching your production target:
   - 1 always-on Node 22 backend instance (2 vCPU, 2–4 GB RAM) with `LOG_LEVEL=info`, `RUN_CRON=true`, `TRUST_PROXY_HOPS=2` (or `1` without Cloudflare).
   - Staging PostgreSQL with pooled `DATABASE_URL` (`?pgbouncer=true&connection_limit=10&pool_timeout=20`) + `DIRECT_URL` + all Prisma migrations applied (`npx prisma migrate deploy`).
   - Staging Redis (`REDIS_URL`).
2. Install [k6](https://k6.io/docs/get-started/installation/) on your load generator machine.

## Execution Order
1. **Seed synthetic staging users & JWT tokens:**
   ```bash
   cd ringme-backend
   STAGING_ONLY=true LOADTEST_USERS=500 node loadtest/seed-and-tokens.js
   ```
   *(Do not commit `loadtest/tokens.staging.json`.)*
2. **Run HTTP load test (k6):**
   ```bash
   k6 run -e BASE_URL=https://your-staging-api.example.com ringme-backend/loadtest/k6-http.js
   ```
3. **Run concurrent Socket.IO test (5,000–10,000 online owners):**
   ```bash
   npm install --no-save socket.io-client
   STAGING_ONLY=true BASE_URL=https://your-staging-api.example.com TARGET_SOCKETS=5000 node loadtest/socket-test.js
   ```
4. **Record results** in [`docs/LOADTEST_REPORT.md`](../../docs/LOADTEST_REPORT.md) and clean up synthetic `loadtest_*@staging.invalid` rows from staging DB.
