/**
 * Helper to determine whether a subscription plan includes a physical QR sticker.
 * Strictly obeys the admin switch (`hasPhysicalSticker === true`).
 */
function isPhysicalStickerPlan(plan) {
  if (!plan) return false;
  return plan.hasPhysicalSticker === true;
}

/**
 * Checks whether a user has already taken or received a physical QR sticker subscription previously.
 * Used to distinguish a first-time physical QR purchase (needs sticker dispatch + address) from a renewal.
 */
async function hasPriorPhysicalStickerFulfillment(prisma, userId, excludePaymentId = null) {
  if (!prisma || !userId) {
    return { isRenewal: false, hasExistingOrder: false, hasSentOrder: false };
  }

  const [existingOrder, priorPayments, plans] = await Promise.all([
    prisma.physicalStickerOrder.findFirst({
      where: { userId },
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

  return {
    isRenewal: Boolean(hasPriorPhysicalPayment || (existingOrder && (existingOrder.isSent || existingOrder.status === 'dispatched'))),
    hasExistingOrder: Boolean(existingOrder),
    hasSentOrder: Boolean(existingOrder && (existingOrder.isSent || existingOrder.status === 'dispatched'))
  };
}

module.exports = {
  isPhysicalStickerPlan,
  hasPriorPhysicalStickerFulfillment
};
