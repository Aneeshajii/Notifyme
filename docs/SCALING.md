# GetNotifye Scaling & Architecture Guide (1 Lakh → 5 Lakh+ Users)

This document describes the production architecture for **100,000 registered users (5,000–10,000 peak online)** already implemented in Tasks 1–19, and the roadmap for **500,000+ users** and multi-instance horizontal scaling.

---

## 1. Current 1-Lakh Production Baseline (Single Always-On Instance)

- **Compute:** 1 always-on Node 22 instance with **2 vCPU and 2–4 GB RAM** (no sleeping free tier; WebSocket connections remain stable).
- **Database:** PostgreSQL (Neon/RDS) with:
  - **Pooled `DATABASE_URL`** (`?pgbouncer=true&connection_limit=10&pool_timeout=20`) for application queries.
  - **Direct `DIRECT_URL`** for `prisma migrate deploy` (never `prisma db push` in production).
  - Scaling indexes on `User`, `Session`, `AuditLog`, `Payment`, `SupportTicket`, `ScanHistory`, and `OtpVerification`.
- **Redis:** Single managed Redis instance (`REDIS_URL`) backing:
  - All `express-rate-limit` stores (`rl:*`), OTP failure counters, login brute-force lockouts, and handoff/MFA JTI replay guards.
  - 30-second user auth cache (`u:auth:<id>`) inside `verifyToken` and Socket.IO room joins, invalidated immediately on block, password reset, logout-all, email change, or role/subscription updates.
  - Distributed cron locks (`lock:cron:*`) for batched expiry, media cleanup, retention pruning, and announcement transitions.
- **Edge / Proxy:** Cloudflare in front of the API with `TRUST_PROXY_HOPS=2` (or `1` if only behind Render/single reverse proxy) and `GLOBAL_RATE_LIMIT_MAX=2000` (safe for Indian mobile carrier CGNAT pools).
- **Media:** In-process `ffmpeg` concurrency capped to `2` simultaneous jobs (`utils/concurrencyQueue.js`) with 30s timeout and guaranteed temp-file cleanup.

---

## 2. Eliminating Backend Media Bandwidth: Signed Direct Cloudinary Uploads

Currently `POST /api/messages/upload` buffers uploads through Node (`multer` + `ffmpeg` + Cloudinary SDK). As voice note and image volume grows past 1 lakh users, move uploads off the API server completely:

1. **Client requests an upload signature:** `POST /api/messages/upload-signature` (authenticated owner or authorized QR scanner, Redis rate-limited).
2. **Backend returns short-lived signed parameters:**
   - Generates `timestamp`, `folder: 'notifyme_chat'`, `allowed_formats: 'jpg,jpeg,png,webp,mp3,m4a,ogg,webm'`, `max_file_size`, and `signature = cloudinary.utils.api_sign_request(params, CLOUDINARY_API_SECRET)`.
   - Never exposes `CLOUDINARY_API_SECRET` to the client.
3. **Client uploads directly to Cloudinary:** `POST https://api.cloudinary.com/v1_1/<cloud_name>/<resource_type>/upload` with the signed fields.
   - Cloudinary automatically transcodes audio (`format: 'mp3'` via eager transformation) on Cloudinary's servers instead of Node CPU.
4. **Client sends message with verified URL:** Backend validates that `mediaUrl` begins with `https://res.cloudinary.com/<CLOUDINARY_CLOUD_NAME>/` before persisting.
5. **Backward compatibility:** Keep `POST /api/messages/upload` intact for published mobile app v1.0.9 until older builds are phased out.

---

## 3. Scaling Beyond 5 Lakh Users (Horizontal Multi-Instance Architecture)

When a single 2–4 vCPU Node instance reaches >65% sustained CPU or >15,000 concurrent Socket.IO connections, scale horizontally across multiple API replicas:

### A. Socket.IO Redis Adapter (`@socket.io/redis-adapter`)
- Today, `io.to(userId)` and `io.to('user-room-' + userId)` only deliver to sockets connected to the **same** Node process.
- Add `@socket.io/redis-adapter` (using a dedicated pub/sub ioredis pair from `REDIS_URL`) so `io.to(...)` broadcasts seamlessly across all API instances.
- Configure the load balancer (Cloudflare/AWS ALB/Render) for **sticky sessions** (or `transports: ['websocket']` once polling fallback is no longer needed) so Engine.IO handshakes always land on the same replica.

### B. Move In-Memory `activeCalls` Map Fully to Redis
- Currently `activeCalls` in `ringme-backend/index.js` is an in-process `Map` mirrored to Redis.
- For multi-instance VoIP signaling, make **Redis the source of truth** (`call:active:<callId>` hash with TTL, `call:owner:<ownerId>` set, and Redis pub/sub or Socket.IO adapter rooms for `call-ringing`, `call-accepted`, `ice-candidate`, and `call-ended`).
- Keep `RUN_CRON=true` on **exactly one** dedicated worker instance (the distributed `withLock` guard already prevents duplicate runs even if multiple instances run crons).

### C. PostgreSQL Read Replicas & Connection Pooling
- Route heavy admin analytics (`GET /api/admin/revenue`, `GET /api/auth/users`, CSV report exports) to a PostgreSQL **read replica** using Prisma's `@prisma/extension-read-replicas`.
- Keep PgBouncer in **transaction pooling mode** and tune `connection_limit` per Node replica so `replicas × connection_limit < 80% of pooler max_client_conn`.
- Partition or archive `Message`, `ScanHistory`, and `AuditLog` tables by month once row counts exceed 10M+.

### D. Cloudflare TURN / WebRTC Relay Capacity Planning
- Direct P2P succeeds for ~70–80% of calls; ~20–30% (symmetric NAT / strict enterprise firewalls / Indian carrier CGNAT) traverse TURN.
- Estimate bandwidth at ~40–64 kbps per audio call (~0.4 MB/min per relayed call):
  - 500 concurrent relayed calls ≈ **30 Mbps** (~12 GB/hour).
- Monitor Cloudflare TURN quota/egress alerts, keep TURN credential TTL at `<= 3600s` (`CF_TURN_TTL_SECONDS=3600`), and cache ICE server responses in Redis (`ice:servers:cached`) to avoid hitting Cloudflare's credential API on every call.
