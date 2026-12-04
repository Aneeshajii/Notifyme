const express = require('express');
const router = express.Router();
const Razorpay = require('razorpay');
const crypto = require('crypto');
const prisma = require('../prismaClient');
const { createRedisLimiter, ipKeyGenerator } = require('../utils/rateLimitHelper');
const { verifyToken, invalidateUserAuthCache } = require('../middleware/auth');
const { safeErrorMessage } = require('../utils/safeError');

const paymentOrderLimiter = createRedisLimiter({
  prefix: 'rl:pay:order:',
  windowMs: 15 * 60 * 1000,
  max: 20,
  keyGenerator: (req) => (req.user?.id ? `pay:order:${req.user.id}` : ipKeyGenerator(req.ip || '')),
  message: { error: 'Too many checkout attempts. Please wait a few minutes before retrying.' }
});
const { calculatePlanExpiry } = require('../utils/subscriptionUtils');
const { isPhysicalStickerPlan, hasPriorPhysicalStickerFulfillment, ensurePhysicalStickerOrder } = require('../utils/physicalStickerHelper');

const safeSigEqual = (expected, actual) => {
  if (!expected || !actual || typeof expected !== 'string' || typeof actual !== 'string') return false;
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(actual, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};

const sanitizeKey = (k) => {
  if (!k || typeof k !== 'string') return '';
  return k.trim().replace(/^["']|["']$/g, '');
};

const getRazorpayCredentials = () => {
  const key_id = sanitizeKey(process.env.RAZORPAY_KEY_ID);
  const key_secret = sanitizeKey(process.env.RAZORPAY_KEY_SECRET);

  if (!key_id || !key_secret || key_id.includes('mock') || key_secret.includes('mock') || key_id.includes('your_') || key_secret.includes('your_')) {
    const err = new Error('Razorpay payment gateway is not configured on the server.');
    err.statusCode = 503;
    throw err;
  }

  return { key_id, key_secret };
};

// Initialize Razorpay client strictly from server environment credentials
const getRazorpayInstance = (customCreds) => {
  const { key_id, key_secret } = customCreds || getRazorpayCredentials();
  return new Razorpay({ key_id, key_secret });
};

// Preconfigured Razorpay Plan IDs from Dashboard
const KNOWN_RZP_PLANS = {
  'GetNotifye - Golden Plan': 'plan_Tu2MXagrhR3t35', // Monthly (₹19/mo)
  'GetNotifye - Premium Plan': 'plan_Tud4VADDlU5R5X', // Official Yearly (₹299/yr)
  'GetNotifye - Weekly Demo Plan': 'plan_TvJwE5PucYEo2Q', // Demo Weekly (₹5/wk)
  'Weekly Demo Plan': 'plan_TvJwE5PucYEo2Q',
  'Golden Plan': 'plan_Tu2MXagrhR3t35',
  'Gold': 'plan_Tu2MXagrhR3t35',
  'Premium Plan': 'plan_Tud4VADDlU5R5X',
};

// Cache for Razorpay Plan IDs so we reuse them instead of creating duplicates
const rzpPlanCache = new Map();

async function getOrCreateRazorpayPlan(razorpay, plan, key_id) {
  if (KNOWN_RZP_PLANS[plan.name]) {
    return KNOWN_RZP_PLANS[plan.name];
  }

  const period = plan.billingPeriod === 'yearly' ? 'yearly' : (plan.billingPeriod === 'weekly' ? 'weekly' : 'monthly');
  const interval = 1;
  const cacheKey = `${key_id}_${plan.id}_${plan.price}_${period}`;
  
  if (rzpPlanCache.has(cacheKey)) {
    return rzpPlanCache.get(cacheKey);
  }

  const planData = {
    period,
    interval,
    item: {
      name: `GetNotifye ${plan.name} (${period})`,
      amount: Math.round(plan.price * 100),
      currency: 'INR',
      description: `Recurring ${plan.name} plan for vehicle safety & calling`
    }
  };

  const createdPlan = await razorpay.plans.create(planData);
  rzpPlanCache.set(cacheKey, createdPlan.id);
  return createdPlan.id;
}

/**
 * STEP 1: BACKEND - Create Order or Recurring Subscription
 * Endpoint: POST /api/create-order or /api/create-subscription
 * Request: { amount (paise), currency, receipt, planId, isAutopay }
 * Return: { order_id, subscriptionId, isSubscription, amount, currency, key }
 */
router.post(['/create-order', '/subscriptions/create-order', '/create-subscription'], verifyToken, paymentOrderLimiter, async (req, res) => {
  try {
    let { amount, currency = 'INR', receipt, planId, isAutopay = true } = req.body;
    let plan = null;

    // If planId provided, ALWAYS resolve authoritative amount from database (never trust client amount)
    if (planId) {
      plan = await prisma.subscriptionPlan.findUnique({ where: { id: planId } });
      if (!plan) {
        return res.status(404).json({ error: 'Subscription plan not found.' });
      }
      if (!plan.price || plan.price <= 0) {
        return res.status(400).json({ error: 'Free plans do not require checkout.' });
      }
      amount = Math.round(plan.price * 100); // convert rupees to paise
    }

    // Amount validation
    if (!amount || isNaN(amount)) {
      return res.status(400).json({ error: 'Amount is required and must be a valid number in paise.' });
    }

    amount = parseInt(amount, 10);

    // Minimum amount check: 100 paise (₹1)
    if (amount < 100) {
      return res.status(400).json({ error: 'Minimum order amount is 100 paise (₹1).' });
    }

    const { key_id, key_secret } = getRazorpayCredentials();
    let razorpay = getRazorpayInstance({ key_id, key_secret });
    let activeKey = key_id;

    // Always bind payment to the authenticated user
    const authUserId = req.user.id;

    // Attempt Recurring Subscription (Autopay) if requested and plan is available
    if (isAutopay && plan && plan.price > 0 && plan.billingPeriod !== '3_days') {
      try {
        const rzpPlanId = await getOrCreateRazorpayPlan(razorpay, plan, activeKey);
        const totalCount = plan.billingPeriod === 'yearly' 
          ? 3   // 3 years maximum (3 yearly debits)
          : (plan.billingPeriod === 'weekly' ? 4 : 24); // 4 weeks for demo, 24 months (2 years) for monthly

        const subOptions = {
          plan_id: rzpPlanId,
          total_count: totalCount,
          quantity: 1,
          customer_notify: 1,
          notes: {
            userId: authUserId || '',
            planId: plan.id,
            planName: plan.name
          }
        };

        const subscription = await razorpay.subscriptions.create(subOptions);

        if (authUserId) {
          await prisma.payment.create({
            data: {
              userId: authUserId,
              amount: amount / 100,
              method: 'Razorpay_Autopay',
              status: 'pending',
              razorpayOrderId: subscription.id,
              subscriptionPlanId: plan.id,
            },
          });
        }

        return res.status(200).json({
          order_id: subscription.id,
          orderId: subscription.id,
          subscriptionId: subscription.id,
          isSubscription: true,
          amount,
          currency: 'INR',
          key: activeKey,
        });
      } catch (subErr) {
        console.warn('Razorpay Subscriptions (Autopay) creation fallback to standard order:', subErr.message);
        // Seamless fallback to standard order below if Subscriptions mandate isn't enabled yet
      }
    }

    // Standard One-Time Order Creation
    const options = {
      amount,
      currency: currency.toUpperCase(),
      receipt: receipt || `rcpt_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
    };

    const order = await razorpay.orders.create(options);

    // If authenticated user created order, track payment in database
    if (authUserId) {
      try {
        await prisma.payment.create({
          data: {
            userId: authUserId,
            amount: amount / 100, // store in rupees
            method: 'Razorpay',
            status: 'pending',
            razorpayOrderId: order.id,
            subscriptionPlanId: planId || null,
          },
        });
      } catch (trackErr) {
        console.warn('Order created without user tracking:', trackErr.message);
      }
    }

    return res.status(200).json({
      order_id: order.id,
      orderId: order.id,
      subscriptionId: null,
      isSubscription: false,
      amount: order.amount,
      currency: order.currency,
      key: activeKey,
    });
  } catch (error) {
    console.error('Razorpay Create Order/Subscription Error:', error);
    if (
      error.statusCode === 401 ||
      (error.error &&
        error.error.code === 'BAD_REQUEST_ERROR' &&
        error.error.description &&
        error.error.description.toLowerCase().includes('auth'))
    ) {
      return res.status(401).json({ error: 'Authentication failed with Razorpay' });
    }
    return res.status(error.statusCode || 500).json({
      error: error.message || 'Failed to create Razorpay order or subscription',
    });
  }
});

/**
 * STEP 2: BACKEND - Verify Signature (Standard Orders & Recurring Subscriptions)
 * Endpoint: POST /api/verify-payment or /api/subscriptions/verify-payment
 * Algorithm:
 *  - Subscriptions: HMAC-SHA256(payment_id + "|" + subscription_id, KEY_SECRET)
 *  - Standard Orders: HMAC-SHA256(order_id + "|" + payment_id, KEY_SECRET)
 */
router.post(['/verify-payment', '/subscriptions/verify-payment'], verifyToken, async (req, res) => {
  try {
    const order_id = req.body.razorpay_order_id || req.body.order_id;
    const subscription_id = req.body.razorpay_subscription_id || req.body.subscriptionId;
    const payment_id = req.body.razorpay_payment_id || req.body.payment_id;
    const signature = req.body.razorpay_signature || req.body.signature;

    const isSubscription = Boolean(subscription_id || (order_id && order_id.startsWith('sub_')));
    const effectiveSubId = subscription_id || (order_id && order_id.startsWith('sub_') ? order_id : null);

    // Missing fields check
    if ((!order_id && !effectiveSubId) || !payment_id || !signature) {
      return res.status(400).json({
        success: false,
        error: 'Missing required fields: payment_id, signature, and order_id/subscription_id are required.',
      });
    }

    const { key_secret } = getRazorpayCredentials();

    let isValid = false;

    if (isSubscription && effectiveSubId) {
      // Razorpay Subscription signature verification: HMAC(payment_id + "|" + subscription_id, secret)
      const expectedSubSig = crypto
        .createHmac('sha256', key_secret)
        .update(`${payment_id}|${effectiveSubId}`)
        .digest('hex');

      isValid = safeSigEqual(expectedSubSig, signature);
    } else {
      // Standard Razorpay Order signature verification: HMAC(order_id + "|" + payment_id, secret)
      const expectedOrderSig = crypto
        .createHmac('sha256', key_secret)
        .update(`${order_id}|${payment_id}`)
        .digest('hex');

      isValid = safeSigEqual(expectedOrderSig, signature);
    }

    // Signature mismatch
    if (!isValid) {
      console.warn(`Payment signature mismatch for ${isSubscription ? effectiveSubId : order_id}`);
      return res.status(400).json({
        success: false,
        message: 'Invalid payment signature. Verification failed.',
      });
    }

    let isPhysical = false;
    let requiresAddress = false;

    // Signature matched: Payment is authentic
    // Update payment and user records in database
    const searchId = isSubscription ? effectiveSubId : order_id;
    const lookupIds = [searchId, order_id].filter((v) => typeof v === 'string' && v.trim().length > 0);
    if (lookupIds.length === 0) {
      return res.status(400).json({ success: false, error: 'Invalid order or subscription identifier.' });
    }

    const payment = await prisma.payment.findFirst({
      where: {
        razorpayOrderId: { in: lookupIds },
        userId: req.user.id,
      },
    });

    if (!payment) {
      return res.status(404).json({
        success: false,
        error: 'Matching payment record not found for your account.',
      });
    }

    // Replay protection: never reactivate or extend a subscription for an already-completed payment
    if (payment.status === 'completed') {
      return res.status(409).json({
        success: false,
        alreadyProcessed: true,
        error: 'This payment has already been verified and processed.',
      });
    }

    // Prevent reusing the same Razorpay payment ID across different payment records
    const duplicatePaymentId = await prisma.payment.findFirst({
      where: {
        razorpayPaymentId: payment_id,
        status: 'completed',
        id: { not: payment.id },
      },
    });
    if (duplicatePaymentId) {
      return res.status(409).json({
        success: false,
        error: 'This payment transaction has already been redeemed.',
      });
    }

    // Authoritative server-side confirmation with Razorpay API
    const razorpay = getRazorpayInstance();
    let rzpPayment;
    try {
      rzpPayment = await razorpay.payments.fetch(payment_id);
    } catch (fetchErr) {
      console.error('[VerifyPayment] Failed to fetch authoritative payment from Razorpay:', fetchErr.message);
      return res.status(502).json({
        success: false,
        error: 'Unable to confirm payment status with Razorpay. Please retry shortly.',
      });
    }

    // Require captured payment; if only authorized, attempt explicit server-side capture and verify resulting status
    if (rzpPayment && rzpPayment.status === 'authorized') {
      try {
        rzpPayment = await razorpay.payments.capture(
          payment_id,
          rzpPayment.amount,
          rzpPayment.currency || 'INR'
        );
      } catch (captureErr) {
        console.error('[VerifyPayment] Explicit Razorpay capture failed:', captureErr.message);
        return res.status(400).json({
          success: false,
          error: 'Payment was authorized but could not be captured. Please retry or contact support.',
        });
      }
    }

    if (!rzpPayment || rzpPayment.status !== 'captured') {
      return res.status(400).json({
        success: false,
        error: `Payment is not captured by Razorpay (status: ${rzpPayment?.status || 'unknown'}).`,
      });
    }

    const expectedPaise = Math.round(Number(payment.amount || 0) * 100);
    if (expectedPaise > 0 && Number(rzpPayment.amount) < expectedPaise) {
      return res.status(400).json({
        success: false,
        error: 'Verified Razorpay payment amount does not match the plan amount.',
      });
    }

    if (!isSubscription && order_id && rzpPayment.order_id && rzpPayment.order_id !== order_id) {
      return res.status(400).json({
        success: false,
        error: 'Razorpay payment does not match the specified order.',
      });
    }

    if (isSubscription && effectiveSubId) {
      try {
        const rzpSub = await razorpay.subscriptions.fetch(effectiveSubId);
        const validSubStatuses = new Set(['active', 'authenticated', 'pending', 'completed']);
        if (!rzpSub || !validSubStatuses.has(rzpSub.status)) {
          return res.status(400).json({
            success: false,
            error: `Razorpay subscription is not active (status: ${rzpSub?.status || 'unknown'}).`,
          });
        }
      } catch (subFetchErr) {
        console.error('[VerifyPayment] Failed to fetch Razorpay subscription:', subFetchErr.message);
        return res.status(502).json({
          success: false,
          error: 'Unable to confirm subscription status with Razorpay.',
        });
      }
    }

    // Atomically mark payment completed only if still not completed (prevents race-condition replay)
    const claimResult = await prisma.payment.updateMany({
      where: { id: payment.id, status: { not: 'completed' } },
      data: {
        razorpayPaymentId: payment_id,
        razorpaySignature: signature,
        status: 'completed',
        method: isSubscription ? 'Razorpay_Autopay' : 'Razorpay'
      },
    });
    if (claimResult.count === 0) {
      return res.status(409).json({
        success: false,
        alreadyProcessed: true,
        error: 'This payment has already been verified and processed.',
      });
    }

    if (payment.userId && payment.subscriptionPlanId) {
      const plan = await prisma.subscriptionPlan.findUnique({
        where: { id: payment.subscriptionPlanId }
      });
      const expiresAt = calculatePlanExpiry(plan);

      const existingUser = await prisma.user.findUnique({
        where: { id: payment.userId }
      });
      const isMasterOrAdmin = existingUser?.role === 'MASTER_ADMIN' || existingUser?.role === 'ADMIN';

      if (plan) {
        isPhysical = isPhysicalStickerPlan(plan);
        if (isPhysical) {
          const priorState = await hasPriorPhysicalStickerFulfillment(prisma, payment.userId, payment.id);
          const hasAddrOnFile = Boolean(
            existingUser?.physicalStickerAddressCompleted ||
            (existingUser?.address && existingUser?.pincode && existingUser?.city) ||
            priorState.hasExistingOrder
          );
          // Do not re-request address or treat physical renewals as needing a new sticker
          requiresAddress = !priorState.isRenewal && !hasAddrOnFile;
        }
      }

      const updatedPaidUser = await prisma.user.update({
        where: { id: payment.userId },
        data: {
          isPremium: true,
          premiumExpiresAt: expiresAt,
          subscriptionId: payment.subscriptionPlanId,
          premiumGrantType: isSubscription ? `Autopay:${effectiveSubId}` : (plan ? plan.name : 'Subscription'),
          role: isMasterOrAdmin ? existingUser.role : 'PREMIUM_USER',
          ...(isPhysical && requiresAddress ? { physicalStickerAddressCompleted: false } : {}),
        },
        include: { tags: true }
      });
      await invalidateUserAuthCache(payment.userId);

      if (isPhysical && plan) {
        await ensurePhysicalStickerOrder(prisma, {
          user: updatedPaidUser,
          plan,
          paymentId: payment.id,
          source: isSubscription ? 'autopay' : 'payment'
        }).catch((err) => console.warn('[VerifyPayment] Physical sticker order sync skipped:', err.message));
      }

      // Automatically unpause any tags that were previously paused due to plan limits
      try {
        const allowedLimit = plan?.maxQrCodes || 1;
        const userTags = await prisma.tag.findMany({
          where: { ownerId: payment.userId, status: { not: 'deleted' } },
          orderBy: { createdAt: 'asc' },
          take: allowedLimit
        });
        for (const tag of userTags) {
          if (tag.status === 'paused' && tag.adminReason && tag.adminReason.includes('Plan tag limit exceeded')) {
            await prisma.tag.update({
              where: { id: tag.id },
              data: { status: 'active', isActive: true, adminReason: null }
            });
          }
        }
      } catch (tagErr) {
        console.warn('Auto-unpause tags after payment skipped:', tagErr.message);
      }

      const io = req.app.get('io');
      if (io) io.to(`user-room-${payment.userId}`).emit('account-updated');

      try {
        const priorCompletedCount = await prisma.payment.count({
          where: { userId: payment.userId, status: 'completed', id: { not: payment.id } }
        });
        const isRenewalPayment = priorCompletedCount > 0 || Boolean(existingUser?.premiumExpiresAt);
        await prisma.auditLog.create({
          data: {
            adminId: payment.userId,
            action: isRenewalPayment ? 'USER_RENEWED_SUBSCRIPTION' : 'USER_SUBSCRIBED',
            entityId: payment.userId,
            details: JSON.stringify({
              planId: plan?.id || payment.subscriptionPlanId,
              planName: plan?.name || 'Subscription',
              amount: payment.amount,
              method: isSubscription ? 'Razorpay Autopay' : 'Razorpay',
              newExpiry: expiresAt,
              isRenewal: isRenewalPayment,
              actedBy: 'USER'
            }),
            ipAddress: req.ip || req.socket?.remoteAddress
          }
        });
      } catch (auditErr) {
        console.warn('[VerifyPayment] AuditLog write skipped:', auditErr.message);
      }
    }

    return res.status(200).json({
      success: true,
      message: 'Payment verified successfully! Your subscription is active.',
      order_id: isSubscription ? effectiveSubId : order_id,
      subscription_id: effectiveSubId,
      payment_id,
      isAutopay: isSubscription,
      isPhysicalPlan: isPhysical,
      requiresAddress
    });
  } catch (error) {
    console.error('Razorpay Verify Payment Error:', error);
    return res.status(500).json({
      success: false,
      error: safeErrorMessage(error, 'Server error during payment verification'),
    });
  }
});

/**
 * STEP 3: BACKEND - Razorpay Automated Renewal Webhook
 * Endpoint: POST /api/payment/webhook or /api/webhook/razorpay
 * Handles:
 *  - subscription.charged: recurring auto-debit success -> extends premiumExpiresAt automatically
 *  - subscription.cancelled / subscription.halted: alerts the user to update their payment method
 */
router.post(['/payment/webhook', '/webhook/razorpay', '/subscriptions/webhook'], async (req, res) => {
  try {
    const webhookSignature = req.headers['x-razorpay-signature'];
    const { key_secret } = getRazorpayCredentials();
    const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET || key_secret;

    if (!webhookSignature || !req.rawBody) {
      return res.status(400).json({ error: 'Missing webhook signature or payload.' });
    }
    const expectedWebhookSig = crypto.createHmac('sha256', webhookSecret).update(req.rawBody).digest('hex');
    if (!safeSigEqual(expectedWebhookSig, webhookSignature)) {
      console.warn('Razorpay webhook signature verification failed.');
      return res.status(400).json({ error: 'Invalid webhook signature.' });
    }

    const event = req.body?.event;
    console.log(`[Razorpay Webhook Event Received]: ${event}`);

    if (event === 'subscription.charged') {
      const subEntity = req.body.payload?.subscription?.entity;
      const paymentEntity = req.body.payload?.payment?.entity;
      const subId = subEntity?.id;
      const paymentId = paymentEntity?.id;
      const amount = (paymentEntity?.amount || 0) / 100;

      if (paymentEntity?.status && paymentEntity.status !== 'captured') {
        console.warn(`[Razorpay Webhook] Ignoring non-captured subscription.charged payment ${paymentId} (status: ${paymentEntity.status})`);
        return res.status(200).json({ status: 'ignored', reason: 'payment_not_captured' });
      }

      if (subId && paymentId) {
        // Find existing payment or user associated with this subscription
        const existingPayment = await prisma.payment.findFirst({
          where: { razorpayOrderId: subId },
          include: { user: { include: { subscription: true } } }
        });

        let targetUser = existingPayment?.user;
        let plan = existingPayment?.user?.subscription;

        if (!targetUser) {
          targetUser = await prisma.user.findFirst({
            where: { premiumGrantType: { contains: subId } },
            include: { subscription: true }
          });
          plan = targetUser?.subscription;
        }

        if (targetUser) {
          // Atomically claim the unique paymentId BEFORE extending subscription expiry (prevents webhook replay double-extension)
          let txResult;
          try {
            txResult = await prisma.$transaction(async (tx) => {
              const alreadyProcessed = await tx.payment.findFirst({
                where: { razorpayPaymentId: paymentId },
                select: { id: true }
              });
              if (alreadyProcessed) {
                return { duplicate: true };
              }

              const renewalPayment = await tx.payment.create({
                data: {
                  userId: targetUser.id,
                  amount: amount || plan?.price || 0,
                  method: 'Razorpay_Autopay',
                  status: 'completed',
                  razorpayOrderId: `${subId}_${paymentId}`,
                  razorpayPaymentId: paymentId,
                  subscriptionPlanId: plan?.id || targetUser.subscriptionId,
                }
              });

              const freshUser = await tx.user.findUnique({ where: { id: targetUser.id } });
              const currentExpiry = (freshUser?.premiumExpiresAt && new Date(freshUser.premiumExpiresAt) > new Date())
                ? new Date(freshUser.premiumExpiresAt)
                : new Date();
              const newExpiry = new Date(currentExpiry);
              if (plan?.billingPeriod === 'weekly') {
                newExpiry.setDate(newExpiry.getDate() + 7);
              } else {
                const monthsToAdd = plan?.durationMonths || (plan?.billingPeriod === 'yearly' ? 12 : 1);
                newExpiry.setMonth(newExpiry.getMonth() + monthsToAdd);
              }

              await tx.user.update({
                where: { id: targetUser.id },
                data: {
                  isPremium: true,
                  premiumExpiresAt: newExpiry,
                  role: (freshUser?.role === 'MASTER_ADMIN' || freshUser?.role === 'ADMIN') ? freshUser.role : 'PREMIUM_USER',
                }
              });

              return { duplicate: false, renewalPayment, newExpiry };
            });
          } catch (txErr) {
            if (txErr && txErr.code === 'P2002') {
              console.log(`[Razorpay Webhook] Duplicate subscription.charged ignored for paymentId=${paymentId}`);
              return res.status(200).json({ status: 'ok', duplicate: true });
            }
            throw txErr;
          }

          if (txResult.duplicate) {
            console.log(`[Razorpay Webhook] Duplicate subscription.charged ignored for paymentId=${paymentId}`);
            return res.status(200).json({ status: 'ok', duplicate: true });
          }

          const { renewalPayment, newExpiry } = txResult;

          // Automatically unpause any tags that were previously paused due to plan limits
          try {
            const allowedLimit = plan?.maxQrCodes || 1;
            const userTags = await prisma.tag.findMany({
              where: { ownerId: targetUser.id, status: { not: 'deleted' } },
              orderBy: { createdAt: 'asc' },
              take: allowedLimit
            });
            for (const tag of userTags) {
              if (tag.status === 'paused' && tag.adminReason && tag.adminReason.includes('Plan tag limit exceeded')) {
                await prisma.tag.update({
                  where: { id: tag.id },
                  data: { status: 'active', isActive: true, adminReason: null }
                });
              }
            }
          } catch (tagErr) {
            console.warn('Auto-unpause tags after autopay skipped:', tagErr.message);
          }

          if (plan && isPhysicalStickerPlan(plan)) {
            await ensurePhysicalStickerOrder(prisma, {
              user: targetUser,
              plan,
              paymentId: renewalPayment.id,
              source: 'autopay_renewal'
            }).catch((err) => console.warn('[AutopayRenewal] Physical sticker order sync skipped:', err.message));
          }

          // Send notification to user
          await prisma.notification.create({
            data: {
              userId: targetUser.id,
              title: 'Subscription Auto-Renewed',
              message: `Your GetNotifye ${plan?.name || ''} plan has automatically renewed. Your windshield tag calling & protection are active until ${newExpiry.toLocaleDateString()}.`,
              type: 'system'
            }
          });

          const io = req.app.get('io');
          if (io) io.to(`user-room-${targetUser.id}`).emit('account-updated');

          await prisma.auditLog.create({
            data: {
              adminId: targetUser.id,
              action: 'USER_RENEWED_SUBSCRIPTION',
              entityId: targetUser.id,
              details: JSON.stringify({
                planId: plan?.id || targetUser.subscriptionId,
                planName: plan?.name || 'Subscription',
                amount: renewalPayment.amount,
                method: 'Razorpay Autopay',
                newExpiry: newExpiry,
                isRenewal: true,
                actedBy: 'USER'
              }),
              ipAddress: req.ip || req.socket?.remoteAddress
            }
          }).catch(() => {});

          console.log(`[Autopay Renewal Successful] User ${targetUser.email} extended to ${newExpiry.toISOString()}`);
        }
      }
    } else if (event === 'subscription.cancelled' || event === 'subscription.halted') {
      const subEntity = req.body.payload?.subscription?.entity;
      const subId = subEntity?.id;
      if (subId) {
        const user = await prisma.user.findFirst({
          where: {
            OR: [
              { premiumGrantType: { contains: subId } },
              { payments: { some: { razorpayOrderId: subId } } }
            ]
          }
        });
        if (user) {
          await prisma.notification.create({
            data: {
              userId: user.id,
              title: 'Autopay Notice',
              message: 'Your subscription autopay was halted or canceled. Please update your payment method to ensure uninterrupted vehicle calling protection.',
              type: 'alert'
            }
          });
        }
      }
    }

    return res.status(200).json({ status: 'ok', received: true });
  } catch (err) {
    console.error('Webhook Processing Error:', err);
    return res.status(500).json({ error: safeErrorMessage(err, 'Webhook processing failed.') });
  }
});

module.exports = router;
