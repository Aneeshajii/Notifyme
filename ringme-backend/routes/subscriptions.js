const express = require('express');
const router = express.Router();
const prisma = require('../prismaClient');
const { verifyToken, requireRole, requireVerifiedEmail, invalidateUserAuthCache } = require('../middleware/auth');
const Razorpay = require('razorpay');
const crypto = require('crypto');
const { calculatePlanExpiry } = require('../utils/subscriptionUtils');
const { isPhysicalStickerPlan, hasPriorPhysicalStickerFulfillment, ensurePhysicalStickerOrder } = require('../utils/physicalStickerHelper');
const { verifyInAppPurchase } = require('../utils/iapVerifier');

const sanitizeKey = (k) => (k && typeof k === 'string' ? k.trim().replace(/^["']|["']$/g, '') : '');

const getRazorpayCredentials = () => {
  const key_id = sanitizeKey(process.env.RAZORPAY_KEY_ID);
  const key_secret = sanitizeKey(process.env.RAZORPAY_KEY_SECRET);
  if (!key_id || !key_secret || key_id.includes('mock') || key_secret.includes('mock')) {
    const err = new Error('Razorpay payment gateway is not configured on the server.');
    err.statusCode = 503;
    throw err;
  }
  return { key_id, key_secret };
};

const getRazorpayClient = () => new Razorpay(getRazorpayCredentials());

// GET /api/subscriptions
// Public route to view active subscriptions
router.get('/', async (req, res) => {
    try {
        res.set('Cache-Control', 'public, max-age=120, stale-while-revalidate=600');
        const plans = await prisma.subscriptionPlan.findMany({
            where: { isActive: true },
            orderBy: { price: 'asc' }
        });
        res.json(plans);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// POST /api/subscriptions/create-order
router.post('/create-order', verifyToken, requireVerifiedEmail, async (req, res) => {
    try {
        const { planId } = req.body;
        const plan = await prisma.subscriptionPlan.findUnique({ where: { id: planId } });
        
        if (!plan) {
            return res.status(404).json({ error: 'Subscription plan not found.' });
        }

        const options = {
            amount: Math.round(plan.price * 100), // amount in paisa
            currency: "INR",
            receipt: `rcpt_${req.user.id.substring(0, 8)}_${Date.now()}`
        };
        
        const razorpay = getRazorpayClient();
        const order = await razorpay.orders.create(options);
        
        await prisma.payment.create({
            data: {
                userId: req.user.id,
                amount: plan.price,
                method: "Razorpay",
                status: "pending",
                razorpayOrderId: order.id,
                subscriptionPlanId: plan.id
            }
        });
        
        res.json({ orderId: order.id, amount: plan.price, key: getRazorpayCredentials().key_id });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// POST /api/subscriptions/create-payment-link
router.post('/create-payment-link', verifyToken, requireVerifiedEmail, async (req, res) => {
    try {
        const { planId } = req.body;
        const plan = await prisma.subscriptionPlan.findUnique({ where: { id: planId } });
        
        if (!plan) {
            return res.status(404).json({ error: 'Subscription plan not found.' });
        }

        const user = await prisma.user.findUnique({ where: { id: req.user.id } });

        const options = {
            amount: Math.round(plan.price * 100),
            currency: "INR",
            description: `Subscription to ${plan.name}`,
            customer: {
                name: user.name || "Customer",
                email: user.email || "customer@example.com"
            },
            notify: {
                sms: false,
                email: false
            },
            reminder_enable: false,
            // Redirect back to the configured web portal subscriptions view
            callback_url: `${(process.env.FRONTEND_URL || 'https://getnotifye-web-portal.vercel.app').replace(/\/$/, '')}/account/subscriptions`,
            callback_method: "get"
        };
        
        const razorpay = getRazorpayClient();
        const paymentLink = await razorpay.paymentLink.create(options);
        
        // We still create a payment record but associate it with the payment link id
        await prisma.payment.create({
            data: {
                userId: req.user.id,
                amount: plan.price,
                method: "Razorpay_Link",
                status: "pending",
                razorpayOrderId: paymentLink.id, // storing link id here for now
                subscriptionPlanId: plan.id
            }
        });
        
        res.json({ url: paymentLink.short_url });
    } catch (error) {
        console.error(error);
        res.status(500).json({ error: error.message });
    }
});

// POST /api/subscriptions/verify-payment
router.post('/verify-payment', verifyToken, async (req, res) => {
    try {
        const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = req.body;
        
        const { key_secret } = getRazorpayCredentials();
        const expectedSig = crypto.createHmac('sha256', key_secret).update(razorpay_order_id + "|" + razorpay_payment_id).digest('hex');
        const sigA = Buffer.from(expectedSig, 'utf8');
        const sigB = Buffer.from(String(razorpay_signature || ''), 'utf8');
        const isSigValid = sigA.length === sigB.length && crypto.timingSafeEqual(sigA, sigB);

        if (!isSigValid) {
            return res.status(400).json({ error: 'Invalid payment signature.' });
        }
        
        const payment = await prisma.payment.findUnique({ where: { razorpayOrderId: razorpay_order_id } });
        if (!payment || payment.userId !== req.user.id) {
            return res.status(404).json({ error: 'Payment record not found or unauthorized.' });
        }

        // Replay protection: never reactivate/extend an already-completed payment
        if (payment.status === 'completed') {
            return res.status(409).json({ error: 'This payment has already been verified and processed.' });
        }

        // Prevent reusing the same Razorpay payment ID across different records
        const duplicatePay = await prisma.payment.findFirst({
            where: {
                razorpayPaymentId: razorpay_payment_id,
                status: 'completed',
                id: { not: payment.id }
            }
        });
        if (duplicatePay) {
            return res.status(409).json({ error: 'This Razorpay payment ID has already been redeemed.' });
        }

        // Authoritative verification with Razorpay API
        const razorpay = getRazorpayClient();
        let rzpPayment;
        try {
            rzpPayment = await razorpay.payments.fetch(razorpay_payment_id);
        } catch (fetchErr) {
            console.error('[Subscriptions Verify] Razorpay fetch failed:', fetchErr.message);
            return res.status(502).json({ error: 'Unable to confirm payment with Razorpay. Please retry shortly.' });
        }

        // Require captured payment; if only authorized, attempt explicit server-side capture first
        if (rzpPayment && rzpPayment.status === 'authorized') {
            try {
                rzpPayment = await razorpay.payments.capture(
                    razorpay_payment_id,
                    rzpPayment.amount,
                    rzpPayment.currency || 'INR'
                );
            } catch (captureErr) {
                console.error('[Subscriptions Verify] Explicit Razorpay capture failed:', captureErr.message);
                return res.status(400).json({ error: 'Payment was authorized but could not be captured. Please retry.' });
            }
        }

        if (!rzpPayment || rzpPayment.status !== 'captured') {
            return res.status(400).json({ error: `Payment not captured by Razorpay (status: ${rzpPayment?.status || 'unknown'}).` });
        }
        const expectedPaise = Math.round(Number(payment.amount || 0) * 100);
        if (expectedPaise > 0 && Number(rzpPayment.amount) < expectedPaise) {
            return res.status(400).json({ error: 'Payment amount mismatch with Razorpay.' });
        }
        if (rzpPayment.order_id && rzpPayment.order_id !== razorpay_order_id) {
            return res.status(400).json({ error: 'Payment order mismatch with Razorpay.' });
        }

        // Atomically claim the payment record before activating subscription
        const claimed = await prisma.payment.updateMany({
            where: { id: payment.id, status: { not: 'completed' } },
            data: {
                razorpayPaymentId: razorpay_payment_id,
                razorpaySignature: razorpay_signature,
                status: 'completed'
            }
        });
        if (claimed.count === 0) {
            return res.status(409).json({ error: 'This payment has already been verified and processed.' });
        }
        
        const plan = await prisma.subscriptionPlan.findUnique({ where: { id: payment.subscriptionPlanId } });
        const expiresAt = calculatePlanExpiry(plan);

        const existingUser = await prisma.user.findUnique({ where: { id: req.user.id } });
        const isMasterOrAdmin = existingUser?.role === 'MASTER_ADMIN' || existingUser?.role === 'ADMIN';

        const isPhysical = isPhysicalStickerPlan(plan);
        let requiresAddress = false;
        if (isPhysical) {
            const priorState = await hasPriorPhysicalStickerFulfillment(prisma, req.user.id, payment.id);
            const hasAddrOnFile = Boolean(
                existingUser?.physicalStickerAddressCompleted ||
                (existingUser?.address && existingUser?.pincode && existingUser?.city) ||
                priorState.hasExistingOrder
            );
            requiresAddress = !priorState.isRenewal && !hasAddrOnFile;
        }

        const updatedUser = await prisma.user.update({
            where: { id: req.user.id },
            data: {
                isPremium: true,
                premiumExpiresAt: expiresAt,
                subscriptionId: payment.subscriptionPlanId,
                premiumGrantType: plan ? plan.name : 'Subscription',
                role: isMasterOrAdmin ? existingUser.role : 'PREMIUM_USER',
                pendingSubscriptionId: null,
                ...(isPhysical && requiresAddress ? { physicalStickerAddressCompleted: false } : {})
            },
            include: { subscription: true }
        });
        await invalidateUserAuthCache(req.user.id);

        if (isPhysical) {
            try {
                await ensurePhysicalStickerOrder(prisma, {
                    user: updatedUser,
                    plan,
                    paymentId: payment.id,
                    source: 'razorpay_subscription_verify'
                });
            } catch (orderErr) {
                console.warn('Could not auto-create physical sticker order on verify-payment:', orderErr.message);
            }
        }

        const priorVerifyPayments = await prisma.payment.count({
            where: { userId: req.user.id, status: 'completed', id: { not: payment.id } }
        }).catch(() => 0);
        const isVerifyRenewal = priorVerifyPayments > 0 || Boolean(existingUser?.premiumExpiresAt);

        await prisma.auditLog.create({
            data: {
                adminId: req.user.id,
                action: isVerifyRenewal ? 'USER_RENEWED_SUBSCRIPTION' : 'USER_SUBSCRIBED',
                entityId: req.user.id,
                details: JSON.stringify({
                    planId: payment.subscriptionPlanId,
                    planName: plan?.name || 'Subscription',
                    amount: payment.amount,
                    method: 'Razorpay',
                    newExpiry: expiresAt,
                    isRenewal: isVerifyRenewal,
                    actedBy: 'USER'
                }),
                ipAddress: req.ip || req.socket.remoteAddress
            }
        });

        res.json({
            message: 'Payment verified and subscription activated successfully.',
            user: updatedUser,
            isPhysicalPlan: isPhysical,
            requiresAddress
        });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// POST /api/subscriptions/in-app-purchase (Apple StoreKit & Google Play Store Compliance)
router.post('/in-app-purchase', verifyToken, async (req, res) => {
    try {
        const {
            planId,
            productId,
            storeTransactionId,
            purchaseToken,
            receiptData,
            storePlatform,
            purchaseData,
            isOneTimeProduct,
            packageName
        } = req.body;

        if (!storeTransactionId || typeof storeTransactionId !== 'string' || !storeTransactionId.trim()) {
            return res.status(400).json({ error: 'Valid storeTransactionId is required.' });
        }
        const effectiveProductId = productId || purchaseData?.productId || null;
        const effectivePurchaseToken = purchaseToken || purchaseData?.purchaseToken || null;
        const cleanTxId = storeTransactionId.trim();

        let plan = null;
        if (planId) {
            plan = await prisma.subscriptionPlan.findUnique({ where: { id: planId } });
        }
        if (!plan && effectiveProductId) {
            plan = await prisma.subscriptionPlan.findFirst({
                where: { googlePlayProductId: String(effectiveProductId).trim(), isActive: true }
            });
        }
        if (!plan) {
            return res.status(404).json({ error: 'Subscription plan not found.' });
        }

        // Authoritative server-side verification with Google Play Developer API or Apple StoreKit
        // Fails closed whenever store credentials are missing or the receipt/token is invalid
        let storeVerification;
        try {
            storeVerification = await verifyInAppPurchase({
                storePlatform,
                purchaseToken: effectivePurchaseToken,
                receiptData,
                productId: effectiveProductId || plan.googlePlayProductId || undefined,
                storeTransactionId: cleanTxId,
                isOneTimeProduct: Boolean(isOneTimeProduct || plan.billingPeriod === '3_days'),
            });
        } catch (verifyErr) {
            const statusCode = verifyErr.statusCode || 403;
            console.warn('[IAP Verify] Rejected purchase verification:', verifyErr.message);
            return res.status(statusCode).json({ error: verifyErr.message });
        }

        const authoritativeTxId = storeVerification.orderId || cleanTxId;

        // Prevent replay or cross-account theft of an existing transaction ID
        const existingTx = await prisma.payment.findFirst({
            where: {
                razorpayOrderId: { in: [authoritativeTxId, cleanTxId] }
            }
        });
        if (existingTx) {
            if (existingTx.userId !== req.user.id) {
                return res.status(409).json({ error: 'This store transaction is already associated with another account.' });
            }
            const currentUser = await prisma.user.findUnique({
                where: { id: req.user.id },
                include: { subscription: true }
            });
            return res.json({
                message: 'In-app subscription already active for this transaction.',
                user: currentUser,
                isPhysicalPlan: isPhysicalStickerPlan(currentUser?.subscription),
                requiresAddress: false
            });
        }

        const existingUser = await prisma.user.findUnique({ where: { id: req.user.id } });
        const expiresAt = storeVerification.expiryTime || calculatePlanExpiry(plan);

        const isPhysical = isPhysicalStickerPlan(plan);
        let requiresAddress = false;
        if (isPhysical) {
            const priorState = await hasPriorPhysicalStickerFulfillment(prisma, req.user.id);
            const hasAddrOnFile = Boolean(
                existingUser?.physicalStickerAddressCompleted ||
                (existingUser?.address && existingUser?.pincode && existingUser?.city) ||
                priorState.hasExistingOrder
            );
            requiresAddress = !priorState.isRenewal && !hasAddrOnFile;
        }

        const updatedUser = await prisma.user.update({
            where: { id: req.user.id },
            data: {
                isPremium: true,
                premiumExpiresAt: expiresAt,
                subscriptionId: plan.id,
                premiumGrantType: `IAP_${storePlatform || 'MOBILE'}`,
                ...(isPhysical && requiresAddress ? { physicalStickerAddressCompleted: false } : {})
            },
            include: { subscription: true }
        });
        await invalidateUserAuthCache(req.user.id);

        const iapPayment = await prisma.payment.create({
            data: {
                userId: req.user.id,
                amount: plan.price,
                method: `In-App Purchase (${storePlatform || 'Mobile'})`,
                status: 'completed',
                razorpayOrderId: authoritativeTxId,
                subscriptionPlanId: plan.id
            }
        });

        if (isPhysical) {
            try {
                await ensurePhysicalStickerOrder(prisma, {
                    user: updatedUser,
                    plan,
                    paymentId: iapPayment.id,
                    source: 'iap'
                });
            } catch (orderErr) {
                console.warn('Could not auto-create physical sticker order on IAP:', orderErr.message);
            }
        }

        const priorIapPayments = await prisma.payment.count({
            where: { userId: req.user.id, status: 'completed', id: { not: iapPayment.id } }
        }).catch(() => 0);
        const isIapRenewal = priorIapPayments > 0 || Boolean(existingUser?.premiumExpiresAt);

        await prisma.auditLog.create({
            data: {
                adminId: req.user.id,
                action: isIapRenewal ? 'USER_RENEWED_SUBSCRIPTION' : 'USER_IAP_SUBSCRIBED',
                entityId: req.user.id,
                details: JSON.stringify({
                    planId: plan.id,
                    planName: plan.name,
                    price: plan.price,
                    method: `In-App Purchase (${storePlatform || 'Mobile'})`,
                    newExpiry: expiresAt,
                    isRenewal: isIapRenewal,
                    actedBy: 'USER'
                }),
                ipAddress: req.ip || req.socket.remoteAddress
            }
        });

        res.json({
            message: 'In-app subscription activated successfully!',
            user: updatedUser,
            isPhysicalPlan: isPhysical,
            requiresAddress
        });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// POST /api/subscriptions/activate
router.post('/activate', verifyToken, async (req, res) => {
    try {
        const user = await prisma.user.findUnique({ where: { id: req.user.id } });
        if (!user.phoneVerified) {
            return res.status(403).json({ error: 'Mobile number must be verified before activating a subscription.' });
        }

        const payment = await prisma.payment.findFirst({
            where: { userId: req.user.id, status: 'paid_unverified' },
            orderBy: { createdAt: 'desc' }
        });
        
        if (!payment) {
            return res.status(404).json({ error: 'No verified pending payment found.' });
        }
        
        const plan = await prisma.subscriptionPlan.findUnique({ where: { id: payment.subscriptionPlanId } });
        const expiresAt = calculatePlanExpiry(plan);
        
        const updatedUser = await prisma.user.update({
            where: { id: req.user.id },
            data: {
                isPremium: true,
                premiumExpiresAt: expiresAt,
                subscriptionId: payment.subscriptionPlanId,
                pendingSubscriptionId: null
            }
        });
        
        await prisma.payment.update({
            where: { id: payment.id },
            data: { status: 'completed' }
        });

        const priorVerifyPayments = await prisma.payment.count({
            where: { userId: req.user.id, status: 'completed', id: { not: payment.id } }
        }).catch(() => 0);
        const isVerifyRenewal = priorVerifyPayments > 0 || Boolean(user?.premiumExpiresAt);

        await prisma.auditLog.create({
            data: {
                adminId: req.user.id,
                action: isVerifyRenewal ? 'USER_RENEWED_SUBSCRIPTION' : 'USER_SUBSCRIBED',
                entityId: req.user.id,
                details: JSON.stringify({
                    planId: payment.subscriptionPlanId,
                    planName: plan?.name || 'Subscription',
                    amount: payment.amount,
                    method: 'Razorpay',
                    newExpiry: expiresAt,
                    isRenewal: isVerifyRenewal,
                    actedBy: 'USER'
                }),
                ipAddress: req.ip || req.socket.remoteAddress
            }
        });
        
        res.json({ message: 'Subscription activated successfully.', user: updatedUser });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// GET /api/subscriptions/admin/all
// Admin route to view ALL subscriptions
router.get('/admin/all', verifyToken, requireRole('MASTER_ADMIN', 'ADMIN'), async (req, res) => {
    try {
        const plans = await prisma.subscriptionPlan.findMany({
            orderBy: { price: 'asc' }
        });
        res.json(plans);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// GET /api/subscriptions/admin/revenue
// Admin route to view total subscription revenue and payments
router.get('/admin/revenue', verifyToken, requireRole('MASTER_ADMIN', 'ADMIN', 'admin'), async (req, res) => {
    try {
        const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 100, 1), 200);
        const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
        const skip = (page - 1) * limit;

        const [agg, completedPayments] = await Promise.all([
            prisma.payment.aggregate({
                where: { status: 'completed' },
                _sum: { amount: true },
                _count: { id: true }
            }),
            prisma.payment.findMany({
                where: { status: 'completed' },
                include: {
                    user: {
                        select: { id: true, name: true, lastName: true, email: true }
                    }
                },
                orderBy: { createdAt: 'desc' },
                skip,
                take: limit
            })
        ]);

        const totalRevenue = Number(agg._sum?.amount || 0);
        const totalCount = Number(agg._count?.id || 0);

        res.json({
            totalRevenue,
            totalCount,
            currency: 'INR',
            payments: completedPayments
        });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// POST /api/subscriptions
// Admin create a new plan
router.post('/', verifyToken, requireRole('MASTER_ADMIN', 'ADMIN', 'admin'), async (req, res) => {
    try {
        const { name, price, maxQrCodes, benefits, isActive, allowAudioCall, allowVideoCall, allowVoiceNotes, allowImageUpload, allowLocationShare, imageUrl, deliveryInfo, hasPhysicalSticker, durationMonths, billingPeriod } = req.body;
        
        let months = 1;
        if (billingPeriod === '3_days' || durationMonths === -3) {
            months = -3;
        } else if (durationMonths !== undefined && durationMonths !== null) {
            months = parseInt(durationMonths, 10);
        } else if (billingPeriod === 'yearly') {
            months = 12;
        }
        const period = billingPeriod || (months === -3 ? '3_days' : (months === 12 ? 'yearly' : (months === 0 ? 'lifetime' : 'monthly')));

        const newPlan = await prisma.subscriptionPlan.create({
            data: {
                name,
                price: parseFloat(price),
                maxQrCodes: parseInt(maxQrCodes, 10),
                durationMonths: months,
                billingPeriod: period,
                benefits: JSON.stringify(benefits || []),
                isActive: isActive ?? true,
                allowAudioCall: allowAudioCall ?? false,
                allowVideoCall: allowVideoCall ?? false,
                allowVoiceNotes: allowVoiceNotes ?? false,
                allowImageUpload: allowImageUpload ?? false,
                allowLocationShare: allowLocationShare ?? false,
                imageUrl: imageUrl || null,
                deliveryInfo: deliveryInfo || null,
                hasPhysicalSticker: Boolean(hasPhysicalSticker)
            }
        });

        // Automatically register plan with Razorpay API so it appears in Razorpay Dashboard
        if (parseFloat(price) > 0) {
            try {
                const rzpPeriod = period === 'yearly' ? 'yearly' : (period === 'weekly' ? 'weekly' : 'monthly');
                const razorpay = getRazorpayClient();
                const rzpPlan = await razorpay.plans.create({
                    period: rzpPeriod,
                    interval: 1,
                    item: {
                        name: `GetNotifye ${name} (${rzpPeriod})`,
                        amount: Math.round(parseFloat(price) * 100),
                        currency: 'INR',
                        description: `${name} recurring plan for vehicle safety & calling`
                    }
                });
                console.log(`[Auto-Razorpay Sync] Created Razorpay Plan ${rzpPlan.id} for "${name}"`);
            } catch (rzpErr) {
                console.warn('[Auto-Razorpay Sync Warning]:', rzpErr.message);
            }
        }

        res.status(201).json(newPlan);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// PUT /api/subscriptions/:id
// Admin edit plan
router.put('/:id', verifyToken, requireRole('MASTER_ADMIN', 'ADMIN', 'admin'), async (req, res) => {
    try {
        const { name, price, maxQrCodes, benefits, isActive, allowAudioCall, allowVideoCall, allowVoiceNotes, allowImageUpload, allowLocationShare, imageUrl, deliveryInfo, hasPhysicalSticker, durationMonths, billingPeriod } = req.body;
        
        const prevPlan = await prisma.subscriptionPlan.findUnique({ where: { id: req.params.id } });
        if (!prevPlan) return res.status(404).json({ error: 'Subscription plan not found.' });

        let months = durationMonths !== undefined ? parseInt(durationMonths, 10) : prevPlan.durationMonths;
        let period = billingPeriod !== undefined ? billingPeriod : prevPlan.billingPeriod;
        if (billingPeriod === '3_days' || durationMonths === -3) {
            months = -3;
            period = '3_days';
        } else if (billingPeriod === 'yearly' && durationMonths === undefined) {
            months = 12;
        } else if (durationMonths === 12 && billingPeriod === undefined) {
            period = 'yearly';
        }

        const updatedPlan = await prisma.subscriptionPlan.update({
            where: { id: req.params.id },
            data: {
                name,
                price: price !== undefined ? parseFloat(price) : undefined,
                maxQrCodes: maxQrCodes !== undefined ? parseInt(maxQrCodes, 10) : undefined,
                durationMonths: months,
                billingPeriod: period,
                benefits: benefits ? JSON.stringify(benefits) : undefined,
                isActive,
                allowAudioCall,
                allowVideoCall,
                allowVoiceNotes,
                allowImageUpload,
                allowLocationShare,
                imageUrl: imageUrl !== undefined ? imageUrl : undefined,
                deliveryInfo: deliveryInfo !== undefined ? deliveryInfo : undefined,
                hasPhysicalSticker: hasPhysicalSticker !== undefined ? Boolean(hasPhysicalSticker) : undefined
            }
        });

        // If duration or billing period changed, update active users currently on this plan
        if (prevPlan.durationMonths !== months || prevPlan.billingPeriod !== period) {
            const subscribedUsers = await prisma.user.findMany({
                where: { subscriptionId: req.params.id, isPremium: true }
            });
            for (const user of subscribedUsers) {
                const newExpiry = calculatePlanExpiry(updatedPlan, user.updatedAt || new Date());
                await prisma.user.update({
                    where: { id: user.id },
                    data: { premiumExpiresAt: newExpiry }
                });
            }
            console.log(`Updated expiration dates for ${subscribedUsers.length} subscribers of plan ${updatedPlan.name}`);
        }

        res.json(updatedPlan);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// DELETE /api/subscriptions/:id
// Admin delete plan
router.delete('/:id', verifyToken, requireRole('MASTER_ADMIN', 'ADMIN', 'admin'), async (req, res) => {
    try {
        await prisma.subscriptionPlan.delete({
            where: { id: req.params.id }
        });
        res.json({ message: 'Subscription Plan deleted successfully.' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// ==========================================
// Physical QR Sticker Delivery Address Management
// ==========================================

// GET /api/subscriptions/delivery-address
router.get('/delivery-address', verifyToken, async (req, res) => {
    try {
        const user = await prisma.user.findUnique({
            where: { id: req.user.id },
            include: { subscription: true }
        });

        if (!user) {
            return res.status(404).json({ error: 'User not found' });
        }

        const isPhysical = isPhysicalStickerPlan(user.subscription);

        // Fetch latest PhysicalStickerOrder if any
        const latestOrder = await prisma.physicalStickerOrder.findFirst({
            where: { userId: user.id },
            orderBy: { createdAt: 'desc' },
            include: { subscriptionPlan: true }
        });

        // Parse address parts
        let houseFlatBuilding = '';
        let streetLocality = '';
        if (latestOrder) {
            houseFlatBuilding = latestOrder.houseFlatBuilding;
            streetLocality = latestOrder.streetLocality;
        } else if (user.address) {
            const parts = user.address.split(',').map(s => s.trim());
            houseFlatBuilding = parts[0] || '';
            streetLocality = parts.slice(1).join(', ') || '';
        }

        const addressData = {
            fullName: latestOrder?.fullName || `${user.name || ''} ${user.lastName || ''}`.trim(),
            phone: latestOrder?.phone || user.phone || '',
            houseFlatBuilding,
            streetLocality,
            landmark: latestOrder?.landmark || '',
            city: latestOrder?.city || user.city || '',
            district: latestOrder?.district || user.district || '',
            state: latestOrder?.state || user.state || '',
            country: latestOrder?.country || user.country || 'India',
            pincode: latestOrder?.pincode || user.pincode || ''
        };

        const isComplete = Boolean(
            user.physicalStickerAddressCompleted ||
            (addressData.fullName && addressData.phone && addressData.houseFlatBuilding && addressData.streetLocality && addressData.city && addressData.district && addressData.state && addressData.pincode)
        );

        res.json({
            hasPhysicalSubscription: isPhysical,
            addressCompleted: isComplete,
            address: addressData,
            order: latestOrder || null
        });
    } catch (error) {
        console.error('Error fetching delivery address:', error);
        res.status(500).json({ error: error.message });
    }
});

// GET /api/subscriptions/my-sticker-order
// Customer endpoint to track their physical QR sticker order
router.get('/my-sticker-order', verifyToken, async (req, res) => {
    try {
        const user = await prisma.user.findUnique({
            where: { id: req.user.id },
            include: { subscription: true }
        });

        if (!user) {
            return res.status(404).json({ error: 'User not found' });
        }

        const isPhysical = isPhysicalStickerPlan(user.subscription);

        // Fetch latest PhysicalStickerOrder
        let order = await prisma.physicalStickerOrder.findFirst({
            where: { userId: user.id },
            orderBy: { createdAt: 'desc' },
            include: {
                subscriptionPlan: true,
                payment: true
            }
        });

        // If user is physical subscriber and completed address but order record doesn't exist yet, auto-create it
        if (!order && isPhysical && user.address && user.pincode && user.city) {
            const orderNumber = `STK-${user.id.substring(0, 4).toUpperCase()}-${Date.now().toString().slice(-4)}`;
            const primaryTag = await prisma.tag.findFirst({ where: { ownerId: user.id, status: { not: 'deleted' } } });
            const payment = await prisma.payment.findFirst({ where: { userId: user.id, status: 'completed' }, orderBy: { createdAt: 'desc' } });
            
            try {
                order = await prisma.physicalStickerOrder.create({
                    data: {
                        orderNumber,
                        userId: user.id,
                        subscriptionPlanId: user.subscriptionId,
                        paymentId: payment?.id || null,
                        fullName: `${user.name || ''} ${user.lastName || ''}`.trim() || 'Valued Customer',
                        phone: user.phone || 'N/A',
                        houseFlatBuilding: user.address.split(',')[0]?.trim() || user.address,
                        streetLocality: user.address.split(',').slice(1).join(',').trim() || 'Main Locality',
                        city: user.city || '',
                        district: user.district || user.city || '',
                        state: user.state || '',
                        country: user.country || 'India',
                        pincode: user.pincode || '',
                        tagId: primaryTag?.tagId || null,
                        tagName: primaryTag?.name || null,
                        status: 'pending',
                        deliveryStatus: 'Order Processing',
                        isSent: false
                    },
                    include: { subscriptionPlan: true, payment: true }
                });
            } catch (createErr) {
                console.warn('Auto-create physical sticker order notice:', createErr.message);
            }
        }

        if (!order) {
            return res.json({
                hasOrder: false,
                hasPhysicalSubscription: isPhysical,
                order: null
            });
        }

        const fullDeliveryAddress = [
            order.houseFlatBuilding,
            order.streetLocality,
            order.landmark ? `Landmark: ${order.landmark}` : '',
            order.city,
            order.district,
            order.state,
            order.country || 'India'
        ].filter(Boolean).join(', ');

        const courierName = order.courierCompany || order.courierPartner || '';
        const trackingNum = order.trackingNumber || '';
        const dispDate = order.dispatchDate || order.dispatchedAt || null;
        const currentDeliveryStatus = order.deliveryStatus || (order.isSent ? 'Dispatched' : 'Order Processing');

        res.json({
            hasOrder: true,
            hasPhysicalSubscription: isPhysical,
            order: {
                id: order.id,
                orderNumber: order.orderNumber,
                subscriptionPlan: order.subscriptionPlan?.name || user.subscription?.name || 'GetNotifye - Premium Plan',
                orderDate: order.createdAt,
                deliveryAddress: fullDeliveryAddress,
                addressDetails: {
                    fullName: order.fullName,
                    phone: order.phone,
                    houseFlatBuilding: order.houseFlatBuilding,
                    streetLocality: order.streetLocality,
                    landmark: order.landmark || '',
                    city: order.city,
                    district: order.district,
                    state: order.state,
                    pincode: order.pincode,
                    country: order.country || 'India'
                },
                deliveryStatus: currentDeliveryStatus,
                isSent: Boolean(order.isSent || order.status === 'dispatched'),
                courierCompany: courierName || (order.isSent ? 'Direct Courier Delivery' : 'To be assigned upon dispatch'),
                trackingNumber: trackingNum || (order.isSent ? 'Tracking will update shortly' : 'Pending dispatch'),
                trackingUrl: order.trackingUrl || '',
                dispatchDate: dispDate,
                deliveredAt: order.deliveredAt || null,
                isUntracked: Boolean(order.isUntracked),
                tagId: order.tagId,
                tagName: order.tagName,
                notes: order.notes || ''
            }
        });
    } catch (error) {
        console.error('Error fetching customer sticker order:', error);
        res.status(500).json({ error: error.message });
    }
});

// POST /api/subscriptions/delivery-address
router.post('/delivery-address', verifyToken, async (req, res) => {
    try {
        const {
            fullName,
            phone,
            houseFlatBuilding,
            streetLocality,
            landmark = '',
            city,
            district,
            state,
            country = 'India',
            pincode
        } = req.body;

        // Validation - 9 Mandatory Fields
        const errors = [];
        if (!fullName || typeof fullName !== 'string' || fullName.trim().length < 2) {
            errors.push('Full Name is required (minimum 2 characters).');
        }
        const cleanedPhone = (phone || '').replace(/\s+/g, '').replace(/^(\+91)/, '');
        if (!cleanedPhone || !/^\d{10}$/.test(cleanedPhone)) {
            errors.push('A valid 10-digit mobile number is required.');
        }
        if (!houseFlatBuilding || typeof houseFlatBuilding !== 'string' || !houseFlatBuilding.trim()) {
            errors.push('House Name / Flat / Building Name is required.');
        }
        if (!streetLocality || typeof streetLocality !== 'string' || !streetLocality.trim()) {
            errors.push('Street / Locality is required.');
        }
        if (!city || typeof city !== 'string' || !city.trim()) {
            errors.push('City / Town is required.');
        }
        if (!district || typeof district !== 'string' || !district.trim()) {
            errors.push('District is required.');
        }
        if (!state || typeof state !== 'string' || !state.trim()) {
            errors.push('State is required.');
        }
        if (!pincode || !/^\d{6}$/.test(String(pincode).trim())) {
            errors.push('A valid 6-digit PIN code is required.');
        }

        if (errors.length > 0) {
            return res.status(400).json({ error: errors.join(' ') });
        }

        const trimmedFullName = fullName.trim();
        const trimmedHouse = houseFlatBuilding.trim();
        const trimmedStreet = streetLocality.trim();
        const trimmedLandmark = typeof landmark === 'string' ? landmark.trim() : '';
        const trimmedCity = city.trim();
        const trimmedDistrict = district.trim();
        const trimmedState = state.trim();
        const trimmedCountry = (country || 'India').trim();
        const trimmedPincode = String(pincode).trim();

        // 1. Update user record
        const combinedAddress = [trimmedHouse, trimmedStreet, trimmedLandmark ? `Landmark: ${trimmedLandmark}` : ''].filter(Boolean).join(', ');
        const updatedUser = await prisma.user.update({
            where: { id: req.user.id },
            data: {
                address: combinedAddress,
                city: trimmedCity,
                district: trimmedDistrict,
                state: trimmedState,
                country: trimmedCountry,
                pincode: trimmedPincode,
                physicalStickerAddressCompleted: true,
                ...(cleanedPhone ? { phone: cleanedPhone } : {})
            },
            include: { subscription: true, tags: { select: { tagId: true, name: true } } }
        });

        // 2. Look for primary tag
        const primaryTag = updatedUser.tags && updatedUser.tags[0];

        // 3. Find latest completed payment
        const payment = await prisma.payment.findFirst({
            where: {
                userId: req.user.id,
                status: 'completed'
            },
            orderBy: { createdAt: 'desc' }
        });

        // 4. Upsert or update PhysicalStickerOrder for current subscription payment
        let order = await prisma.physicalStickerOrder.findFirst({
            where: { userId: req.user.id },
            orderBy: { createdAt: 'desc' }
        });

        const priorState = payment
            ? await hasPriorPhysicalStickerFulfillment(prisma, req.user.id, payment.id)
            : await hasPriorPhysicalStickerFulfillment(prisma, req.user.id);

        const shouldUpdateExisting = Boolean(
            order &&
            !order.isSent &&
            order.status !== 'dispatched' &&
            order.status !== 'skipped' &&
            (!payment || !order.paymentId || order.paymentId === payment.id)
        );
        const skipDuplicateRenewalOrder = Boolean(order && priorState.isRenewal);

        if (shouldUpdateExisting || skipDuplicateRenewalOrder) {
            // Update existing order address without creating a duplicate sticker dispatch on renewal
            order = await prisma.physicalStickerOrder.update({
                where: { id: order.id },
                data: {
                    fullName: trimmedFullName,
                    phone: cleanedPhone,
                    houseFlatBuilding: trimmedHouse,
                    streetLocality: trimmedStreet,
                    landmark: trimmedLandmark || null,
                    city: trimmedCity,
                    district: trimmedDistrict,
                    state: trimmedState,
                    country: trimmedCountry,
                    pincode: trimmedPincode,
                    tagId: primaryTag ? primaryTag.tagId : order.tagId,
                    tagName: primaryTag ? primaryTag.name : order.tagName,
                    subscriptionPlanId: updatedUser.subscriptionId || order.subscriptionPlanId,
                    ...(shouldUpdateExisting ? {
                        paymentId: payment ? payment.id : order.paymentId,
                        deliveryStatus: order.deliveryStatus === 'Address Pending' ? 'Order Processing' : (order.deliveryStatus || 'Order Processing')
                    } : {})
                }
            });
        } else {
            // Create new order
            const orderNumber = `STK-${Date.now().toString().slice(-6)}-${Math.floor(1000 + Math.random() * 9000)}`;
            order = await prisma.physicalStickerOrder.create({
                data: {
                    orderNumber,
                    userId: req.user.id,
                    subscriptionPlanId: updatedUser.subscriptionId,
                    paymentId: payment ? payment.id : null,
                    fullName: trimmedFullName,
                    phone: cleanedPhone,
                    houseFlatBuilding: trimmedHouse,
                    streetLocality: trimmedStreet,
                    landmark: trimmedLandmark || null,
                    city: trimmedCity,
                    district: trimmedDistrict,
                    state: trimmedState,
                    country: trimmedCountry,
                    pincode: trimmedPincode,
                    tagId: primaryTag ? primaryTag.tagId : null,
                    tagName: primaryTag ? primaryTag.name : null,
                    status: 'pending',
                    deliveryStatus: 'Order Processing',
                    isSent: false
                }
            });
        }

        // 5. In-app notification
        try {
            await prisma.notification.create({
                data: {
                    userId: req.user.id,
                    type: 'order',
                    title: 'QR Sticker Delivery Address Confirmed! 🚚',
                    message: `Your physical GetNotifye QR sticker will be delivered to: ${combinedAddress}, ${trimmedCity}, ${trimmedDistrict}, ${trimmedState} - ${trimmedPincode}. Order ID: ${order.orderNumber}. Our team will prepare and dispatch it shortly.`
                }
            });
        } catch (notifErr) {
            console.warn('Could not create delivery address notification:', notifErr.message);
        }

        await prisma.auditLog.create({
            data: {
                adminId: req.user.id,
                action: 'DELIVERY_ADDRESS_UPDATED',
                entityId: req.user.id,
                details: JSON.stringify({
                    city: trimmedCity,
                    pincode: trimmedPincode,
                    orderNumber: order?.orderNumber || null,
                    actedBy: 'USER'
                }),
                ipAddress: req.ip || req.socket?.remoteAddress
            }
        }).catch(() => {});

        res.json({
            success: true,
            message: 'Delivery address saved successfully! Your physical QR sticker will be prepared for dispatch.',
            order,
            user: updatedUser
        });
    } catch (error) {
        console.error('Error saving delivery address:', error);
        res.status(500).json({ error: error.message });
    }
});

module.exports = router;

