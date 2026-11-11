/**
 * Helper to determine whether a subscription plan includes a physical QR sticker.
 * Strictly obeys the admin switch (`hasPhysicalSticker === true`).
 */
function isPhysicalStickerPlan(plan) {
  if (!plan) return false;
  return plan.hasPhysicalSticker === true;
}

module.exports = {
  isPhysicalStickerPlan
};
