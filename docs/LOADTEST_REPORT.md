# GetNotifye Staging Load Test Report (1-Lakh Peak Readiness)

> **Execution Status:** **NOT RUN YET** — No isolated staging server URL or staging database was connected during the Task 1–20 engineering session. Per Rule 1 & Rule 5, nothing was executed against production. Run the kit in `ringme-backend/loadtest/` against an isolated staging stack and record the observed numbers below.

---

## 1. Test Environment

| Component | Target Staging Spec | Actual Tested |
|---|---|---|
| Backend Compute | 1 × Always-On Node 22 (2 vCPU, 2–4 GB RAM) | _TBD_ |
| PostgreSQL | Pooled `DATABASE_URL` (`connection_limit=10`) + `DIRECT_URL` | _TBD_ |
| Redis | Managed Redis (`REDIS_URL`) | _TBD_ |
| Edge / Proxy | Cloudflare (`TRUST_PROXY_HOPS=2`, `GLOBAL_RATE_LIMIT_MAX=2000`) | _TBD_ |
| Commit SHA | _Fill git SHA_ | _TBD_ |
| Test Date (UTC) | _YYYY-MM-DD_ | _TBD_ |

---

## 2. HTTP Load Test Results (`k6-http.js`)

| Endpoint | Target SLO | p50 (ms) | p95 (ms) | p99 (ms) | Error Rate (%) | Status |
|---|---|---|---|---|---|---|
| `GET /health` | p95 < 100ms, err < 0.1% | _TBD_ | _TBD_ | _TBD_ | _TBD_ | PENDING |
| `GET /api/tags/:uuid` (QR scan) | p95 < 300ms, err < 1% | _TBD_ | _TBD_ | _TBD_ | _TBD_ | PENDING |
| `GET /api/announcements/active` | p95 < 250ms, err < 1% | _TBD_ | _TBD_ | _TBD_ | _TBD_ | PENDING |
| `GET /api/notifications?limit=50` | p95 < 250ms, err < 1% | _TBD_ | _TBD_ | _TBD_ | _TBD_ | PENDING |
| `GET /api/messages/user/:userId?limit=50` | p95 < 400ms, err < 1% | _TBD_ | _TBD_ | _TBD_ | _TBD_ | PENDING |

---

## 3. Concurrent Socket.IO Test (`socket-test.js`)

| Target Concurrent Connections | Connected Peak | Connect Error Rate (%) | Hold Duration | Pass/Fail |
|---|---|---|---|---|
| 5,000 online owners | _TBD_ | _TBD_ | 60s | PENDING |
| 10,000 online owners | _TBD_ | _TBD_ | 60s | PENDING |

---

## 4. Infrastructure Telemetry During Peak

| Metric | Observed Peak | Safe Threshold |
|---|---|---|
| Backend Node CPU (%) | _TBD_ | < 75% |
| Backend Node RSS Memory (MB) | _TBD_ | < 75% of RAM |
| PostgreSQL CPU (%) | _TBD_ | < 70% |
| PostgreSQL Active Connections | _TBD_ | ≤ `connection_limit` (10/instance) |
| Redis Memory / Hit Ratio (`u:auth:*`) | _TBD_ | > 90% auth cache hit rate |

---

## 5. Bottlenecks Observed & Recommended Next Fixes

1. _Record any slow query (`EXPLAIN ANALYZE`) or endpoint exceeding p95 > 400ms._
2. _If Socket.IO RSS approaches RAM ceiling at 10k sockets, upgrade to 4 GB RAM or follow `docs/SCALING.md` Section 3 (`@socket.io/redis-adapter`)._
3. _If audio upload bursts hit 503 on `ffmpegQueue`, implement signed direct Cloudinary uploads per `docs/SCALING.md` Section 2._
