/**
 * Calculates the expiration date for a subscription plan based on durationMonths and billingPeriod.
 * @param {object} plan - SubscriptionPlan object
 * @param {Date|string} fromDate - Starting date (defaults to now)
 * @returns {Date|null} - Expiry Date or null for lifetime subscriptions
 */
function calculatePlanExpiry(plan, fromDate = new Date()) {
    if (!plan) {
        const d = new Date(fromDate);
        d.setDate(d.getDate() + 30);
        return d;
    }
    
    // Check for lifetime
    if (plan.billingPeriod === 'lifetime') {
        return null;
    }

    if (plan.billingPeriod === '3_days' || plan.billingPeriod === 'three_days' || plan.durationMonths === -3) {
        const expiresAt = new Date(fromDate);
        expiresAt.setDate(expiresAt.getDate() + 3);
        return expiresAt;
    }

    if (plan.billingPeriod === 'weekly') {
        const expiresAt = new Date(fromDate);
        expiresAt.setDate(expiresAt.getDate() + 7);
        return expiresAt;
    }

    let months = 1;
    if (plan.durationMonths !== undefined && plan.durationMonths !== null && plan.durationMonths > 0) {
        months = parseInt(plan.durationMonths, 10);
    } else if (plan.billingPeriod === 'yearly') {
        months = 12;
    } else if (plan.billingPeriod === 'half_yearly') {
        months = 6;
    } else if (plan.billingPeriod === 'quarterly') {
        months = 3;
    }

    if (months === 0) {
        return null; // 0 months means lifetime / no expiration
    }

    const expiresAt = new Date(fromDate);
    expiresAt.setMonth(expiresAt.getMonth() + months);
    return expiresAt;
}

module.exports = { calculatePlanExpiry };
