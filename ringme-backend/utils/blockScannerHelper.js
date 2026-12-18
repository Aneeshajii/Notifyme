/**
 * Shared scanner-blocking service used by both web (/api/messages/block)
 * and mobile (/api/auth/blocked) so blocking consistently:
 *  1. Persists the blockedScanner record
 *  2. Evicts the blocked scanner from all Socket.IO scanner & conversation rooms for this owner
 *  3. Terminates any active VoIP call involving this owner and blocked scanner
 */
async function clearBlockCache({ redis, invalidateBlockCache, ownerId, scannerId }) {
  if (typeof invalidateBlockCache === 'function') {
    try {
      await invalidateBlockCache(String(ownerId), scannerId ? String(scannerId) : null);
    } catch {}
  }
  if (redis && redis.status === 'ready' && ownerId && scannerId) {
    try {
      await redis.del(`block:${String(ownerId)}:${String(scannerId)}`);
    } catch {}
  }
}

async function blockScannerForOwner({ prisma, io, activeCalls, removeCallFromRedis, redis, invalidateBlockCache, ownerId, scannerId }) {
  if (!ownerId || !scannerId) {
    const err = new Error('ownerId and scannerId are required');
    err.statusCode = 400;
    throw err;
  }
  const cleanScannerId = String(scannerId).trim();
  if (!cleanScannerId) {
    const err = new Error('Valid scannerId is required');
    err.statusCode = 400;
    throw err;
  }
  if (cleanScannerId.toUpperCase() === 'ADMIN') {
    const err = new Error('Cannot block Master Admin');
    err.statusCode = 403;
    throw err;
  }

  // 1. Persist block record idempotently
  await prisma.blockedScanner.upsert({
    where: { ownerId_scannerId: { ownerId: String(ownerId), scannerId: cleanScannerId } },
    update: {},
    create: { ownerId: String(ownerId), scannerId: cleanScannerId }
  });

  // 2. Evict live Socket.IO rooms across all tags & conversations belonging to this owner
  if (io) {
    try {
      const ownerTags = await prisma.tag.findMany({
        where: { ownerId: String(ownerId) },
        select: { id: true }
      });
      const tagIds = ownerTags.map((t) => t.id);

      for (const tId of tagIds) {
        const sRoom = `scanner-room-${tId}-${cleanScannerId}`;
        io.in(sRoom).emit('scanner-blocked', { tagId: tId, scannerId: cleanScannerId });
        io.in(sRoom).socketsLeave(sRoom);
      }

      if (tagIds.length > 0) {
        const convs = await prisma.conversation.findMany({
          where: { tagId: { in: tagIds }, scannerId: cleanScannerId },
          select: { id: true }
        });
        for (const c of convs) {
          const cRoom = `conv-room-${c.id}`;
          const socketsInRoom = await io.in(cRoom).fetchSockets();
          for (const s of socketsInRoom) {
            const isOwnerOrStaff = s.userId && (
              String(s.userId) === String(ownerId) ||
              ['MASTER_ADMIN', 'ADMIN', 'MODERATOR'].includes(s.userRole)
            );
            if (!isOwnerOrStaff) {
              s.emit('scanner-blocked', { conversationId: c.id, scannerId: cleanScannerId });
              s.leave(cRoom);
            }
          }
        }
      }
    } catch (evictErr) {
      console.warn('[BlockScanner] Failed to evict scanner sockets:', evictErr.message);
    }
  }

  // 3. Terminate any active VoIP call between this owner and the blocked scanner
  let terminatedCalls = 0;
  if (activeCalls && typeof activeCalls.entries === 'function') {
    for (const [sockKey, session] of [...activeCalls.entries()]) {
      if (
        session &&
        String(session.ownerId) === String(ownerId) &&
        String(session.scannerId) === cleanScannerId
      ) {
        if (session.ringingTimer) {
          clearTimeout(session.ringingTimer);
          session.ringingTimer = null;
        }
        session.logged = true;
        session.status = 'ended';
        if (io) {
          const ownerStr = String(ownerId);
          io.to(session.callerSocketId).emit('call-ended', { callId: session.callId, reason: 'blocked' });
          io.to(ownerStr).to(`user-room-${ownerStr}`).emit('call-ended', { callId: session.callId, reason: 'blocked' });
        }
        activeCalls.delete(sockKey);
        if (typeof removeCallFromRedis === 'function') {
          try {
            removeCallFromRedis(session);
          } catch {}
        }
        terminatedCalls++;
      }
    }
  }

  await clearBlockCache({ redis, invalidateBlockCache, ownerId: String(ownerId), scannerId: cleanScannerId });

  return { blocked: true, scannerId: cleanScannerId, terminatedCalls };
}

async function unblockScannerForOwner({ prisma, redis, invalidateBlockCache, ownerId, scannerId }) {
  if (!ownerId || !scannerId) {
    const err = new Error('ownerId and scannerId are required');
    err.statusCode = 400;
    throw err;
  }
  const cleanScannerId = String(scannerId).trim();
  if (!cleanScannerId) {
    const err = new Error('Valid scannerId is required');
    err.statusCode = 400;
    throw err;
  }

  await prisma.blockedScanner.deleteMany({
    where: { ownerId: String(ownerId), scannerId: cleanScannerId }
  });

  await clearBlockCache({ redis, invalidateBlockCache, ownerId: String(ownerId), scannerId: cleanScannerId });

  return { blocked: false, scannerId: cleanScannerId };
}

module.exports = { blockScannerForOwner, unblockScannerForOwner };
