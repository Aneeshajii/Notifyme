/**
 * Helper to determine whether a subscription plan includes a physical QR sticker.
 * Strictly obeys the admin switch (`hasPhysicalSticker === true`).
 */
function isPhysicalStickerPlan(plan) {
  if (!plan) return false;
  return plan.hasPhysicalSticker === true;
}

function formatOrdinal(n) {
  const num = Number(n) || 1;
  const mod100 = num % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${num}th`;
  const mod10 = num % 10;
  if (mod10 === 1) return `${num}st`;
  if (mod10 === 2) return `${num}nd`;
  if (mod10 === 3) return `${num}rd`;
  return `${num}th`;
}

/**
 * Checks whether a user has already taken or received a physical QR sticker subscription previously.
 * Used to distinguish a first-time physical QR purchase (needs sticker dispatch + address) from a renewal.
 */
async function hasPriorPhysicalStickerFulfillment(prisma, userId, excludePaymentId = null) {
  if (!prisma || !userId) {
    return { isRenewal: false, hasExistingOrder: false, hasSentOrder: false, priorOrdersCount: 0 };
  }

  const [existingOrders, priorPayments, plans] = await Promise.all([
    prisma.physicalStickerOrder.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      select: { id: true, isSent: true, status: true, paymentId: true }
    }),
    prisma.payment.findMany({
      where: {
        userId,
        status: 'completed',
        ...(excludePaymentId ? { id: { not: excludePaymentId } } : {})
      },
      select: {
        id: true,
        subscriptionPlanId: true
      }
    }),
    prisma.subscriptionPlan.findMany({
      select: { id: true, hasPhysicalSticker: true }
    })
  ]);

  const planById = new Map(plans.map((pl) => [pl.id, pl]));
  const hasPriorPhysicalPayment = priorPayments.some((p) =>
    isPhysicalStickerPlan(planById.get(p.subscriptionPlanId))
  );
  const hasSentOrder = existingOrders.some(
    (o) => Boolean(o.isSent) || o.status === 'dispatched' || o.status === 'skipped'
  );

  return {
    isRenewal: Boolean(hasPriorPhysicalPayment || hasSentOrder),
    hasExistingOrder: existingOrders.length > 0,
    hasSentOrder,
    priorOrdersCount: existingOrders.length
  };
}

/**
 * Ensures a pending PhysicalStickerOrder exists for a newly activated or renewed
 * physical-sticker subscription (from payment, autopay renewal, IAP, or Master Admin grant).
 * - Never creates duplicates if an unsent/pending order already exists.
 * - Creates a fresh pending order on renewals (2nd, 3rd time, etc.) once the previous order was sent/skipped.
 */
async function ensurePhysicalStickerOrder(prisma, { user, plan, paymentId = null, source = 'payment' }) {
  if (!prisma || !user || !user.id || !isPhysicalStickerPlan(plan)) {
    return null;
  }

  const existingOrders = await prisma.physicalStickerOrder.findMany({
    where: { userId: user.id },
    orderBy: { createdAt: 'desc' }
  });

  // If there is already an open (unsent, not skipped) order, reuse/update it without duplicating
  const openOrder = existingOrders.find(
    (o) => !o.isSent && o.status !== 'dispatched' && o.status !== 'skipped'
  );
  if (openOrder) {
    const updatedOpen = await prisma.physicalStickerOrder.update({
      where: { id: openOrder.id },
      data: {
        subscriptionPlanId: plan.id || openOrder.subscriptionPlanId,
        ...(paymentId && !openOrder.paymentId ? { paymentId } : {})
      }
    });
    return {
      order: updatedOpen,
      created: false,
      subscriptionCount: existingOrders.length,
      isRenewal: existingOrders.length >= 2
    };
  }

  const subscriptionCount = existingOrders.length + 1;
  const isRenewal = subscriptionCount >= 2;

  // Prefer user's profile address, otherwise reuse last order's real address if available
  const hasUserAddr = Boolean(user.address && user.pincode && user.city);
  const lastValidOrder = existingOrders.find(
    (o) =>
      o.houseFlatBuilding &&
      o.houseFlatBuilding !== 'Address Pending' &&
      o.pincode &&
      o.pincode !== 'Pending' &&
      o.pincode !== '000000'
  );

  let houseFlatBuilding = 'Address Pending';
  let streetLocality = 'Waiting for customer delivery address';
  let landmark = null;
  let city = 'Pending';
  let district = 'Pending';
  let state = 'Pending';
  let country = 'India';
  let pincode = 'Pending';
  let deliveryStatus = 'Address Pending';

  if (hasUserAddr) {
    const parts = String(user.address).split(',');
    houseFlatBuilding = parts[0]?.trim() || String(user.address);
    streetLocality = parts.slice(1).join(',').trim() || 'Main Locality';
    city = user.city || 'N/A';
    district = user.district || user.city || 'N/A';
    state = user.state || 'N/A';
    country = user.country || 'India';
    pincode = user.pincode || 'Pending';
    deliveryStatus = 'Order Processing';
  } else if (lastValidOrder) {
    houseFlatBuilding = lastValidOrder.houseFlatBuilding;
    streetLocality = lastValidOrder.streetLocality;
    landmark = lastValidOrder.landmark || null;
    city = lastValidOrder.city;
    district = lastValidOrder.district;
    state = lastValidOrder.state;
    country = lastValidOrder.country || 'India';
    pincode = lastValidOrder.pincode;
    deliveryStatus = 'Order Processing';
  }

  const primaryTag =
    (Array.isArray(user.tags) && user.tags[0]) ||
    (await prisma.tag.findFirst({
      where: { ownerId: user.id, status: { not: 'deleted' } },
      orderBy: { createdAt: 'asc' },
      select: { tagId: true, name: true }
    }));

  const orderNumber = `STK-${user.id.substring(0, 4).toUpperCase()}-${Date.now().toString().slice(-5)}-${Math.floor(10 + Math.random() * 90)}`;
  const renewalNote = isRenewal
    ? `Renewing plan (${formatOrdinal(subscriptionCount)} time) — Ask customer if they want a new physical QR sticker.`
    : (source === 'admin_grant' ? 'Assigned via Master Admin Panel' : null);

  const created = await prisma.physicalStickerOrder.create({
    data: {
      orderNumber,
      userId: user.id,
      subscriptionPlanId: plan.id,
      paymentId: paymentId || null,
      fullName: `${user.name || ''} ${user.lastName || ''}`.trim() || user.email || 'Valued Customer',
      phone: user.phone || lastValidOrder?.phone || 'N/A',
      houseFlatBuilding,
      streetLocality,
      landmark,
      city,
      district,
      state,
      country,
      pincode,
      tagId: primaryTag?.tagId || lastValidOrder?.tagId || null,
      tagName: primaryTag?.name || lastValidOrder?.tagName || null,
      status: 'pending',
      deliveryStatus,
      isSent: false,
      notes: renewalNote
    }
  });

  return {
    order: created,
    created: true,
    subscriptionCount,
    isRenewal
  };
}

module.exports = {
  isPhysicalStickerPlan,
  formatOrdinal,
  hasPriorPhysicalStickerFulfillment,
  ensurePhysicalStickerOrder
};
