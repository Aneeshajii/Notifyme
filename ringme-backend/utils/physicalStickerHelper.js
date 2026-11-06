/**
 * Helper to determine whether a subscription plan includes a physical QR sticker.
 * Inspects explicit flag, deliveryInfo, plan name, and benefit descriptions.
 */
function isPhysicalStickerPlan(plan) {
  if (!plan) return false;
  if (plan.hasPhysicalSticker === true) return true;
  
  const delivery = (plan.deliveryInfo || '').toLowerCase();
  if (delivery.includes('sticker') || delivery.includes('physical') || delivery.includes('delivery')) {
    return true;
  }
  
  const name = (plan.name || '').toLowerCase();
  // "GetNotifye - Premium Plan" (₹299/yr) is the designated physical vehicle sticker plan
  if (name.includes('premium') || name.includes('sticker')) {
    return true;
  }
  
  const benefits = typeof plan.benefits === 'string' 
    ? plan.benefits.toLowerCase() 
    : JSON.stringify(plan.benefits || '').toLowerCase();
    
  if (
    benefits.includes('physical sticker') || 
    benefits.includes('sticker delivery') || 
    benefits.includes('doorstep courier') ||
    benefits.includes('delivery included')
  ) {
    return true;
  }
  
  return false;
}

module.exports = {
  isPhysicalStickerPlan
};
