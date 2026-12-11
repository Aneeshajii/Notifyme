const axios = require('axios');
const defaultPrisma = require('../prismaClient');
const defaultRedis = require('../redisClient');
const { sendAppleVoIPPushDetailed } = require('./pushHelper');

const EXPO_SEND_URL = 'https://exp.host/--/api/v2/push/send';
const EXPO_RECEIPTS_URL = 'https://exp.host/--/api/v2/push/getReceipts';
const EXPO_TICKET_HASH_KEY = 'push:expo:tickets';

const PERMANENT_FCM_ERRORS = new Set([
  'messaging/registration-token-not-registered',
  'messaging/invalid-registration-token',
  'UNREGISTERED',
  'INVALID_ARGUMENT',
]);

const PERMANENT_APNS_REASONS = new Set([
  'BadDeviceToken',
  'Unregistered',
  'DeviceTokenNotForTopic',
]);

const FORBIDDEN_PAYLOAD_KEYS = new Set([
  'callerId',
  'scannerId',
  'signal',
  'signalData',
  'answerSignal',
  'email',
  'phone',
  'password',
  'accessToken',
  'refreshToken',
  'jwt',
  'mfaSecret',
]);

function stripForbiddenFields(obj) {
  const out = {};
  for (const [k, v] of Object.entries(obj || {})) {
    if (FORBIDDEN_PAYLOAD_KEYS.has(k)) continue;
    if (v === undefined || v === null) continue;
    out[k] = v;
  }
  return out;
}

/**
 * Rule C: Minimized FCM data-only call payload.
 * Contains ONLY { type, callId, tagName, sessionRef, expiresAt } (+ optional single-use declineRef).
 * Never contains callerId, scannerId, SDP, emails, phones, or long-lived tokens.
 */
function buildFcmCallPayload({ type = 'CALL', callId, tagName = 'Vehicle Tag', sessionRef = '', expiresAt = 0, declineRef = null }) {
  const data = {
    type: String(type),
    callId: String(callId || ''),
    tagName: String(tagName || 'Vehicle Tag'),
    sessionRef: String(sessionRef || ''),
    expiresAt: String(expiresAt || 0),
  };
  if (declineRef && type === 'CALL') {
    data.declineRef = String(declineRef);
  }
  return {
    android: {
      priority: 'high',
      ttl: type === 'CALL' ? 45000 : 15000,
    },
    data,
  };
}

/**
 * Rule C & Condition 4: Minimized APNs VoIP payload for iOS PushKit.
 * Strictly for incoming CALL only (never CALL_ENDED / CALL_CANCELLED / MISSED_CALL).
 */
function buildApnsVoipCallPayload({ callId, tagName = 'Vehicle Tag', sessionRef = '', expiresAt = 0 }) {
  return {
    type: 'CALL',
    callId: String(callId || ''),
    tagName: String(tagName || 'Vehicle Tag'),
    sessionRef: String(sessionRef || ''),
    expiresAt: Number(expiresAt || 0),
  };
}

/**
 * Rule C: Minimized Expo fallback payload (used for v1.0.9 devices or non-native tokens).
 */
function buildExpoCallPayload({ to, type = 'CALL', callId, tagName = 'Vehicle Tag', sessionRef = '', expiresAt = 0, title, body, channelId = 'incoming_calls_v6', ttl }) {
  const isIncomingCall = type === 'CALL';
  const isCancellation = type === 'CALL_ENDED' || type === 'CALL_CANCELLED';
  const isMissed = type === 'MISSED_CALL';

  const resolvedTitle = title || (
    isIncomingCall
      ? 'Incoming Vehicle Call'
      : isMissed
        ? 'Missed Vehicle Call'
        : 'Call Ended'
  );
  const resolvedBody = body || (
    isIncomingCall
      ? `Someone scanned "${tagName}" and is calling you.`
      : isMissed
        ? `You missed a call on "${tagName}".`
        : `Call ended on "${tagName}".`
  );

  const msg = {
    to,
    title: resolvedTitle,
    body: resolvedBody,
    sound: isIncomingCall ? 'ringtone.wav' : (isCancellation ? null : 'default'),
    priority: 'high',
    channelId: isIncomingCall || isCancellation ? 'incoming_calls_v6' : (channelId || 'messages'),
    _displayInForeground: !isCancellation,
    ttl: ttl || (isIncomingCall ? 45 : (isCancellation ? 15 : 300)),
    data: stripForbiddenFields({
      type: String(type),
      callId: String(callId || ''),
      tagName: String(tagName || 'Vehicle Tag'),
      sessionRef: String(sessionRef || ''),
      expiresAt: Number(expiresAt || 0),
    }),
  };

  if (isIncomingCall) {
    msg.categoryId = 'call_actions';
  }
  return msg;
}

function createPushDispatchService({
  prisma = defaultPrisma,
  redis = defaultRedis,
  fcmSender = null, // Plugged in by Phase 3 (utils/fcmService.js)
  apnsVoipSender = sendAppleVoIPPushDetailed,
  httpPost = (url, body, opts) => axios.post(url, body, opts),
  webpushSender = null,
  declineRefIssuer = null,
} = {}) {
  const localDedupe = new Map();       // key -> expiresAtMs
  const localExpoTickets = new Map();  // ticketId -> { token, userId, deviceId, createdAt }
  const localPushTraces = new Map();   // userId -> Array<maskedTrace> (max 25)

  function isRedisReady() {
    return Boolean(redis && redis.status === 'ready');
  }

  function maskDeviceKey(deviceKey) {
    if (!deviceKey) return 'unknown';
    const s = String(deviceKey);
    return s.length > 14 ? `${s.slice(0, 14)}...` : s;
  }

  function maskMessageId(messageId) {
    if (!messageId) return 'none';
    const s = String(messageId);
    const tail = s.length > 16 ? s.slice(-16) : s;
    return `...${tail}`;
  }

  async function recordPushTrace(userId, trace) {
    if (!userId || !trace) return;
    const uid = String(userId);
    const entry = {
      ts: new Date().toISOString(),
      callId: trace.callId || null,
      type: trace.type || 'CALL',
      targetCount: Number(trace.targetCount || 0),
      sent: Number(trace.sent || 0),
      failed: Number(trace.failed || 0),
      invalidated: Number(trace.invalidated || 0),
      deduped: Number(trace.deduped || 0),
      results: Array.isArray(trace.results) ? trace.results.slice(0, 10) : [],
    };
    const existing = localPushTraces.get(uid) || [];
    existing.unshift(entry);
    if (existing.length > 25) existing.length = 25;
    localPushTraces.set(uid, existing);

    if (isRedisReady() && typeof redis.lpush === 'function') {
      const key = `call:push:diag:${uid}`;
      try {
        await redis.lpush(key, JSON.stringify(entry));
        if (typeof redis.ltrim === 'function') await redis.ltrim(key, 0, 24);
        await redis.expire(key, 86400);
      } catch {}
    }
  }

  async function getPushTraces(userId) {
    if (!userId) return [];
    const uid = String(userId);
    if (isRedisReady() && typeof redis.lrange === 'function') {
      try {
        const raw = await redis.lrange(`call:push:diag:${uid}`, 0, 24);
        if (Array.isArray(raw) && raw.length > 0) {
          return raw.map((item) => {
            try { return JSON.parse(item); } catch { return null; }
          }).filter(Boolean);
        }
      } catch {}
    }
    return localPushTraces.get(uid) || [];
  }

  async function acquireDedupe(callId, deviceKey, eventType) {
    if (!callId || !deviceKey) return true;
    const key = `push:dedupe:${callId}:${deviceKey}:${eventType}`;
    if (isRedisReady()) {
      try {
        const res = await redis.set(key, '1', 'EX', 120, 'NX');
        return res === 'OK';
      } catch {}
    }
    const now = Date.now();
    for (const [k, exp] of localDedupe.entries()) {
      if (exp <= now) localDedupe.delete(k);
    }
    if (localDedupe.has(key)) return false;
    localDedupe.set(key, now + 120 * 1000);
    return true;
  }

  async function invalidateToken({ token, tokenType, userId, deactivateDevice = false }) {
    if (!token) return;
    try {
      if (prisma.device && typeof prisma.device.updateMany === 'function') {
        if (tokenType === 'fcm') {
          await prisma.device.updateMany({
            where: { fcmToken: token },
            data: deactivateDevice
              ? { fcmToken: null, expoPushToken: null, isActive: false }
              : { fcmToken: null }
          }).catch(() => {});
        } else if (tokenType === 'apns_voip') {
          await prisma.device.updateMany({ where: { apnsVoipToken: token }, data: { apnsVoipToken: null } }).catch(() => {});
        } else if (tokenType === 'expo') {
          await prisma.device.updateMany({
            where: { expoPushToken: token },
            data: deactivateDevice ? { expoPushToken: null, isActive: false } : { expoPushToken: null }
          }).catch(() => {});
        }
      }
      if (prisma.pushSubscription && typeof prisma.pushSubscription.deleteMany === 'function') {
        await prisma.pushSubscription.deleteMany({
          where: userId ? { userId, endpoint: token } : { endpoint: token }
        }).catch(() => {});
      }
    } catch {}
  }

  async function enqueueExpoTickets(tickets) {
    if (!Array.isArray(tickets) || tickets.length === 0) return;
    const now = Date.now();
    for (const item of tickets) {
      if (!item?.ticketId || !item?.token) continue;
      localExpoTickets.set(item.ticketId, { ...item, createdAt: now });
      if (isRedisReady()) {
        try {
          if (typeof redis.hset === 'function') {
            await redis.hset(EXPO_TICKET_HASH_KEY, item.ticketId, JSON.stringify({ ...item, createdAt: now }));
            await redis.expire(EXPO_TICKET_HASH_KEY, 3600);
          } else {
            await redis.set(`${EXPO_TICKET_HASH_KEY}:${item.ticketId}`, JSON.stringify({ ...item, createdAt: now }), 'EX', 3600);
          }
        } catch {}
      }
    }
  }

  async function pollExpoPushReceipts() {
    let entries = [];
    if (isRedisReady() && typeof redis.hgetall === 'function') {
      try {
        const all = await redis.hgetall(EXPO_TICKET_HASH_KEY);
        if (all && typeof all === 'object') {
          for (const [id, raw] of Object.entries(all)) {
            try { entries.push({ ticketId: id, ...JSON.parse(raw) }); } catch {}
          }
        }
      } catch {}
    }
    if (entries.length === 0 && localExpoTickets.size > 0) {
      for (const [id, val] of localExpoTickets.entries()) {
        entries.push({ ticketId: id, ...val });
      }
    }
    if (entries.length === 0) return { checked: 0, invalidated: 0 };

    const batch = entries.slice(0, 300);
    const ids = batch.map((e) => e.ticketId);
    const byId = new Map(batch.map((e) => [e.ticketId, e]));

    let invalidated = 0;
    try {
      const response = await httpPost(
        EXPO_RECEIPTS_URL,
        { ids },
        {
          headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
          timeout: 5000,
        }
      );
      const receipts = response?.data?.data || {};
      const resolvedIds = [];

      for (const [id, receipt] of Object.entries(receipts)) {
        resolvedIds.push(id);
        if (receipt?.status === 'error') {
          const errCode = receipt?.details?.error;
          if (errCode === 'DeviceNotRegistered') {
            const meta = byId.get(id);
            if (meta?.token) {
              await invalidateToken({ token: meta.token, tokenType: 'expo', userId: meta.userId });
              invalidated += 1;
            }
          }
        }
      }

      // Prune resolved or >30min-old tickets
      const cutoff = Date.now() - 30 * 60 * 1000;
      const toRemove = new Set(resolvedIds);
      for (const item of batch) {
        if ((item.createdAt || 0) < cutoff) toRemove.add(item.ticketId);
      }
      for (const id of toRemove) {
        localExpoTickets.delete(id);
        if (isRedisReady() && typeof redis.hdel === 'function') {
          await redis.hdel(EXPO_TICKET_HASH_KEY, id).catch(() => {});
        }
      }

      return { checked: ids.length, invalidated };
    } catch (err) {
      console.warn('[PushDispatch] Expo receipt poll failed:', err.message);
      return { checked: 0, invalidated: 0, error: err.message };
    }
  }

  async function withRetryAndDeadline(fn, { maxRetries = 1, deadlineMs = 5000 } = {}) {
    const started = Date.now();
    let lastResult = null;
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      if (Date.now() - started >= deadlineMs) break;
      lastResult = await fn();
      if (lastResult?.ok || !lastResult?.retryable) return lastResult;
      if (attempt < maxRetries && Date.now() - started + 150 < deadlineMs) {
        await new Promise((r) => setTimeout(r, 150));
      }
    }
    return lastResult || { ok: false, reason: 'deadline_exceeded' };
  }

  /**
   * Resolves all target devices for a user (new Device table + legacy PushSubscription fallback)
   * ensuring ZERO duplicate deliveries to any physical device (Rule A).
   */
  async function resolveDeviceTargets(userId, eventType) {
    const isIncomingCall = eventType === 'CALL';
    const [devices, legacySubs] = await Promise.all([
      prisma.device && typeof prisma.device.findMany === 'function'
        ? prisma.device.findMany({ where: { userId, isActive: true, isAvailable: true } }).catch(() => [])
        : [],
      prisma.pushSubscription && typeof prisma.pushSubscription.findMany === 'function'
        ? prisma.pushSubscription.findMany({ where: { userId } }).catch(() => [])
        : [],
    ]);

    const coveredTokens = new Set();
    const targets = [];
    const fcmReady = Boolean(fcmSender && typeof fcmSender.isConfigured === 'function' && fcmSender.isConfigured());

    for (const dev of devices) {
      if (dev.fcmToken) coveredTokens.add(dev.fcmToken);
      if (dev.apnsVoipToken) coveredTokens.add(dev.apnsVoipToken);
      if (dev.expoPushToken) coveredTokens.add(dev.expoPushToken);

      const platform = String(dev.platform || '').toLowerCase();

      // Rule A + Condition 4: strictly one optimal channel per physical device
      if (platform === 'android' && dev.fcmToken && fcmReady) {
        targets.push({
          deviceKey: dev.deviceId,
          deviceId: dev.deviceId,
          platform: 'android',
          channel: 'fcm',
          path: 'direct_fcm',
          fallbackReason: null,
          token: dev.fcmToken,
          source: 'device',
        });
      } else if (platform === 'ios' && dev.apnsVoipToken && isIncomingCall) {
        // Condition 4: APNs VoIP is ONLY for incoming CALL — NEVER for CALL_ENDED / CALL_CANCELLED / MISSED_CALL
        targets.push({
          deviceKey: dev.deviceId,
          deviceId: dev.deviceId,
          platform: 'ios',
          channel: 'apns_voip',
          path: 'apns_voip',
          fallbackReason: null,
          token: dev.apnsVoipToken,
          source: 'device',
        });
      } else if (dev.expoPushToken) {
        let fallbackReason = 'platform_expo_default';
        if (platform === 'android') {
          fallbackReason = !dev.fcmToken
            ? 'no_fcm_token'
            : (!fcmReady ? 'fcm_service_not_configured' : 'fcm_unavailable');
        } else if (platform === 'ios') {
          fallbackReason = !isIncomingCall ? 'ios_non_call_event' : 'no_apns_voip_token';
        }
        targets.push({
          deviceKey: dev.deviceId,
          deviceId: dev.deviceId,
          platform: platform || 'unknown',
          channel: 'expo',
          path: 'expo_fallback',
          fallbackReason,
          token: dev.expoPushToken,
          source: 'device',
        });
      } else if (platform === 'android' && dev.fcmToken && !fcmReady) {
        targets.push({
          deviceKey: dev.deviceId,
          deviceId: dev.deviceId,
          platform: 'android',
          channel: 'unroutable',
          path: 'none',
          fallbackReason: 'fcm_service_not_configured_no_expo_token',
          token: null,
          source: 'device',
        });
      }
    }

    // Legacy fallback for released v1.0.9 clients (PushSubscription rows not yet in Device table)
    for (const sub of legacySubs) {
      if (!sub?.endpoint || coveredTokens.has(sub.endpoint)) continue;
      if (sub.auth === 'voip') {
        if (!isIncomingCall) continue; // Condition 4
        targets.push({
          deviceKey: `legacy-voip:${sub.endpoint.slice(0, 24)}`,
          deviceId: null,
          platform: 'ios',
          channel: 'apns_voip',
          path: 'apns_voip',
          fallbackReason: null,
          token: sub.endpoint,
          source: 'legacy',
        });
      } else if (sub.auth === 'expo' || sub.endpoint.includes('PushToken') || !sub.p256dh) {
        targets.push({
          deviceKey: `legacy-expo:${sub.endpoint}`,
          deviceId: null,
          platform: sub.p256dh || 'unknown',
          channel: 'expo',
          path: 'expo_fallback',
          fallbackReason: 'legacy_push_subscription',
          token: sub.endpoint,
          source: 'legacy',
        });
      } else if (sub.p256dh && sub.auth) {
        targets.push({
          deviceKey: `web:${sub.endpoint.slice(-24)}`,
          deviceId: null,
          platform: 'web',
          channel: 'webpush',
          path: 'webpush',
          fallbackReason: null,
          subscription: sub,
          source: 'legacy',
        });
      }
    }

    return targets;
  }

  /**
   * Dispatch a call lifecycle event (CALL, CALL_ENDED, CALL_CANCELLED, MISSED_CALL)
   * across all active devices for userId with strict dedupe, minimized payloads, and token cleanup.
   */
  async function dispatchCallPush(userId, {
    type = 'CALL',
    callId,
    tagName = 'Vehicle Tag',
    sessionRef = '',
    expiresAt = 0,
    title,
    body,
    deadlineMs = 6000,
  }) {
    const targets = await resolveDeviceTargets(userId, type);
    const summary = { sent: 0, deduped: 0, failed: 0, invalidated: 0, channels: {} };
    const traceResults = [];

    const expoBatch = [];
    const promises = [];

    const dedupeResults = await Promise.all(
      targets.map((target) => acquireDedupe(callId, target.deviceKey, type))
    );

    for (let i = 0; i < targets.length; i++) {
      const target = targets[i];
      const allowed = dedupeResults[i];
      if (!allowed) {
        summary.deduped += 1;
        traceResults.push({
          device: maskDeviceKey(target.deviceKey),
          channel: target.channel,
          path: target.path || target.channel,
          fallbackReason: target.fallbackReason || null,
          ok: false,
          errorCode: 'deduped',
        });
        continue;
      }

      if (target.channel === 'fcm') {
        promises.push((async () => {
          let declineRef = null;
          if (type === 'CALL' && declineRefIssuer && target.deviceId) {
            declineRef = await declineRefIssuer({ callId, deviceId: target.deviceId, userId }).catch(() => null);
          }
          const payload = buildFcmCallPayload({ type, callId, tagName, sessionRef, expiresAt, declineRef });
          const res = await withRetryAndDeadline(
            () => fcmSender.sendDataMessage(target.token, payload),
            { maxRetries: 1, deadlineMs }
          );
          if (res.ok) {
            summary.sent += 1;
            summary.channels.fcm = (summary.channels.fcm || 0) + 1;
            const maskedMsgId = res.messageId ? maskMessageId(res.messageId) : 'none';
            traceResults.push({
              device: maskDeviceKey(target.deviceKey),
              channel: 'fcm',
              path: 'direct_fcm',
              fallbackReason: null,
              ok: true,
              messageId: res.messageId ? String(res.messageId).slice(-24) : null,
            });
            console.log(
              `[PushDispatch] CALL_PUSH callId=${callId} type=${type} device=${maskDeviceKey(target.deviceKey)} platform=${target.platform} path=direct_fcm fcmOk=true messageId=${maskedMsgId} errorCode=none fallbackReason=none`
            );
          } else {
            summary.failed += 1;
            const errCode = res.errorCode || 'unknown';
            const isTokenStale = Boolean(res.invalidToken || PERMANENT_FCM_ERRORS.has(errCode));
            const failureReason = isTokenStale ? 'token_stale' : 'fcm_send_failed';
            traceResults.push({
              device: maskDeviceKey(target.deviceKey),
              channel: 'fcm',
              path: 'direct_fcm',
              fallbackReason: failureReason,
              ok: false,
              errorCode: errCode,
            });
            console.warn(`[PushDispatch] FCM ${type} failed callId=${callId} device=${maskDeviceKey(target.deviceKey)} code=${errCode}`);
            console.warn(
              `[PushDispatch] CALL_PUSH callId=${callId} type=${type} device=${maskDeviceKey(target.deviceKey)} platform=${target.platform} path=direct_fcm fcmOk=false messageId=none errorCode=${errCode} fallbackReason=${failureReason}`
            );
            if (isTokenStale) {
              const isUninstalled = errCode === 'messaging/registration-token-not-registered' || errCode === 'UNREGISTERED';
              await invalidateToken({ token: target.token, tokenType: 'fcm', userId, deactivateDevice: isUninstalled });
              summary.invalidated += 1;
            }
          }
        })());
      } else if (target.channel === 'apns_voip') {
        promises.push((async () => {
          const voipPayload = buildApnsVoipCallPayload({ callId, tagName, sessionRef, expiresAt });
          const res = await withRetryAndDeadline(
            () => apnsVoipSender(target.token, voipPayload),
            { maxRetries: 1, deadlineMs }
          );
          if (res.ok) {
            summary.sent += 1;
            summary.channels.apns_voip = (summary.channels.apns_voip || 0) + 1;
            traceResults.push({ device: maskDeviceKey(target.deviceKey), channel: 'apns_voip', path: 'apns_voip', fallbackReason: null, ok: true });
            console.log(
              `[PushDispatch] CALL_PUSH callId=${callId} type=${type} device=${maskDeviceKey(target.deviceKey)} platform=ios path=apns_voip fcmOk=n/a ok=true messageId=none errorCode=none fallbackReason=none`
            );
          } else {
            summary.failed += 1;
            const apnsErr = res.reason || String(res.status || 'err');
            traceResults.push({ device: maskDeviceKey(target.deviceKey), channel: 'apns_voip', path: 'apns_voip', fallbackReason: 'apns_send_failed', ok: false, errorCode: apnsErr });
            console.warn(
              `[PushDispatch] CALL_PUSH callId=${callId} type=${type} device=${maskDeviceKey(target.deviceKey)} platform=ios path=apns_voip fcmOk=n/a ok=false messageId=none errorCode=${apnsErr} fallbackReason=apns_send_failed`
            );
            if (res.invalidToken || res.status === 410 || PERMANENT_APNS_REASONS.has(res.reason)) {
              await invalidateToken({ token: target.token, tokenType: 'apns_voip', userId });
              summary.invalidated += 1;
            }
          }
        })());
      } else if (target.channel === 'expo') {
        expoBatch.push({
          target,
          message: buildExpoCallPayload({
            to: target.token,
            type,
            callId,
            tagName,
            sessionRef,
            expiresAt,
            title,
            body,
          }),
        });
      } else if (target.channel === 'webpush' && webpushSender) {
        promises.push((async () => {
          const webPayload = JSON.stringify({
            title: title || (type === 'CALL' ? 'Incoming Vehicle Call' : 'Call Update'),
            body: body || `Call activity on "${tagName}"`,
            data: stripForbiddenFields({ type, callId, tagName, sessionRef, expiresAt }),
          });
          try {
            await webpushSender(target.subscription, webPayload);
            summary.sent += 1;
            summary.channels.webpush = (summary.channels.webpush || 0) + 1;
            traceResults.push({ device: maskDeviceKey(target.deviceKey), channel: 'webpush', path: 'webpush', fallbackReason: null, ok: true });
            console.log(
              `[PushDispatch] CALL_PUSH callId=${callId} type=${type} device=${maskDeviceKey(target.deviceKey)} platform=web path=webpush fcmOk=n/a ok=true messageId=none errorCode=none fallbackReason=none`
            );
          } catch (err) {
            summary.failed += 1;
            const webErr = String(err?.statusCode || 'webpush_err');
            traceResults.push({ device: maskDeviceKey(target.deviceKey), channel: 'webpush', path: 'webpush', fallbackReason: 'webpush_send_failed', ok: false, errorCode: webErr });
            console.warn(
              `[PushDispatch] CALL_PUSH callId=${callId} type=${type} device=${maskDeviceKey(target.deviceKey)} platform=web path=webpush fcmOk=n/a ok=false messageId=none errorCode=${webErr} fallbackReason=webpush_send_failed`
            );
            if (err?.statusCode === 410 || err?.statusCode === 404) {
              await invalidateToken({ token: target.subscription.endpoint, tokenType: 'webpush', userId });
              summary.invalidated += 1;
            }
          }
        })());
      } else if (target.channel === 'unroutable') {
        summary.failed += 1;
        traceResults.push({
          device: maskDeviceKey(target.deviceKey),
          channel: 'none',
          path: 'none',
          fallbackReason: target.fallbackReason || 'fcm_service_not_configured_no_expo_token',
          ok: false,
          errorCode: 'not_configured',
        });
        console.warn(
          `[PushDispatch] CALL_PUSH callId=${callId} type=${type} device=${maskDeviceKey(target.deviceKey)} platform=${target.platform} path=none fcmOk=false messageId=none errorCode=not_configured fallbackReason=${target.fallbackReason || 'fcm_service_not_configured_no_expo_token'}`
        );
      }
    }

    // Batch-send Expo messages with ticket inspection + receipt queue registration
    if (expoBatch.length > 0) {
      promises.push((async () => {
        const messages = expoBatch.map((b) => b.message);
        try {
          const res = await httpPost(EXPO_SEND_URL, messages, {
            headers: {
              Accept: 'application/json',
              'Accept-Encoding': 'gzip, deflate',
              'Content-Type': 'application/json',
            },
            timeout: Math.min(5000, deadlineMs),
          });
          const tickets = Array.isArray(res?.data?.data) ? res.data.data : [];
          const pendingReceipts = [];
          for (let i = 0; i < expoBatch.length; i++) {
            const ticket = tickets[i];
            const item = expoBatch[i];
            const fallbackReason = item.target.fallbackReason || 'no_fcm_token';
            const fcmStatusCode = fallbackReason === 'fcm_service_not_configured' ? 'not_configured' : 'no_fcm_token';
            if (ticket?.status === 'ok') {
              summary.sent += 1;
              summary.channels.expo = (summary.channels.expo || 0) + 1;
              traceResults.push({
                device: maskDeviceKey(item.target.deviceKey),
                channel: 'expo',
                path: 'expo_fallback',
                fallbackReason,
                ok: true,
                messageId: ticket.id || null,
              });
              console.log(
                `[PushDispatch] CALL_PUSH callId=${callId} type=${type} device=${maskDeviceKey(item.target.deviceKey)} platform=${item.target.platform} path=expo_fallback fcmOk=false messageId=${ticket.id ? maskMessageId(ticket.id) : 'none'} errorCode=${fcmStatusCode} fallbackReason=${fallbackReason}`
              );
              if (ticket.id) {
                pendingReceipts.push({
                  ticketId: ticket.id,
                  token: item.target.token,
                  userId,
                  deviceId: item.target.deviceId,
                });
              }
            } else {
              summary.failed += 1;
              const errCode = ticket?.details?.error || 'expo_ticket_err';
              traceResults.push({
                device: maskDeviceKey(item.target.deviceKey),
                channel: 'expo',
                path: 'expo_fallback',
                fallbackReason,
                ok: false,
                errorCode: errCode,
              });
              console.warn(
                `[PushDispatch] CALL_PUSH callId=${callId} type=${type} device=${maskDeviceKey(item.target.deviceKey)} platform=${item.target.platform} path=expo_fallback fcmOk=false messageId=none errorCode=${errCode} fallbackReason=${fallbackReason}`
              );
              if (errCode === 'DeviceNotRegistered') {
                await invalidateToken({ token: item.target.token, tokenType: 'expo', userId, deactivateDevice: true });
                summary.invalidated += 1;
              }
            }
          }
          if (pendingReceipts.length > 0) {
            await enqueueExpoTickets(pendingReceipts);
          }
        } catch (err) {
          summary.failed += expoBatch.length;
          for (const item of expoBatch) {
            const fallbackReason = item.target.fallbackReason || 'no_fcm_token';
            traceResults.push({
              device: maskDeviceKey(item.target.deviceKey),
              channel: 'expo',
              path: 'expo_fallback',
              fallbackReason,
              ok: false,
              errorCode: err.message,
            });
            console.warn(
              `[PushDispatch] CALL_PUSH callId=${callId} type=${type} device=${maskDeviceKey(item.target.deviceKey)} platform=${item.target.platform} path=expo_fallback fcmOk=false messageId=none errorCode=${err.message} fallbackReason=${fallbackReason}`
            );
          }
          console.warn('[PushDispatch] Expo batch send error:', err.message);
        }
      })());
    }

    await Promise.all(promises);
    await recordPushTrace(userId, {
      callId,
      type,
      targetCount: targets.length,
      sent: summary.sent,
      failed: summary.failed,
      invalidated: summary.invalidated,
      deduped: summary.deduped,
      results: traceResults,
    });
    if (targets.length === 0) {
      console.warn(`[PushDispatch] ${type} callId=${callId} found 0 active available target devices for user=${userId}`);
    } else if (type === 'CALL') {
      console.log(`[PushDispatch] CALL callId=${callId} targets=${targets.length} sent=${summary.sent} failed=${summary.failed} invalidated=${summary.invalidated}`);
    }
    return summary;
  }

  return {
    resolveDeviceTargets,
    dispatchCallPush,
    pollExpoPushReceipts,
    enqueueExpoTickets,
    invalidateToken,
    acquireDedupe,
    recordPushTrace,
    getPushTraces,
  };
}

module.exports = {
  createPushDispatchService,
  buildFcmCallPayload,
  buildApnsVoipCallPayload,
  buildExpoCallPayload,
  stripForbiddenFields,
  FORBIDDEN_PAYLOAD_KEYS,
  PERMANENT_FCM_ERRORS,
  PERMANENT_APNS_REASONS,
};
