const express = require('express');
const router = express.Router();
const prisma = require('../prismaClient');
const { verifyToken, requireRole, requireVerifiedEmail } = require('../middleware/auth');
const Razorpay = require('razorpay');
const crypto = require('crypto');
const { calculatePlanExpiry } = require('../utils/subscriptionUtils');

const DEFAULT_KEY_ID = 'rzp_live_TqH9sW94JjVoux';
const DEFAULT_KEY_SECRET = 'bnaQKx8K7a0O6PYbZoZ3vpQN';

const sanitizeKey = (k) => (k && typeof k === 'string' ? k.trim().replace(/^["']|["']$/g, '') : '');

const getRazorpayCredentials = () => {
  let key_id = sanitizeKey(process.env.RAZORPAY_KEY_ID);
  let key_secret = sanitizeKey(process.env.RAZORPAY_KEY_SECRET);
  if (!key_id || key_id.includes('mock')) key_id = DEFAULT_KEY_ID;
  if (!key_secret || key_secret.includes('mock')) key_secret = DEFAULT_KEY_SECRET;
  return { key_id, key_secret };
};

const razorpay = new Razorpay(getRazorpayCredentials());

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
            // You can optionally redirect them back to a deep link or the web portal
            callback_url: "http://localhost:5173/account/subscriptions",
            callback_method: "get"
        };
        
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
        const computeSig = (sec) => crypto.createHmac('sha256', sec).update(razorpay_order_id + "|" + razorpay_payment_id).digest('hex');
        let isSigValid = computeSig(key_secret) === razorpay_signature;
        if (!isSigValid && key_secret !== DEFAULT_KEY_SECRET) {
            isSigValid = computeSig(DEFAULT_KEY_SECRET) === razorpay_signature;
        }

        if (!isSigValid) {
            return res.status(400).json({ error: 'Invalid payment signature.' });
        }
        
        const payment = await prisma.payment.findUnique({ where: { razorpayOrderId: razorpay_order_id } });
        if (!payment || payment.userId !== req.user.id) {
            return res.status(404).json({ error: 'Payment record not found or unauthorized.' });
        }
        
        const plan = await prisma.subscriptionPlan.findUnique({ where: { id: payment.subscriptionPlanId } });
        const expiresAt = calculatePlanExpiry(plan);

        const existingUser = await prisma.user.findUnique({ where: { id: req.user.id } });
        const isMasterOrAdmin = existingUser?.role === 'MASTER_ADMIN' || existingUser?.role === 'ADMIN';

        const updatedUser = await prisma.user.update({
            where: { id: req.user.id },
            data: {
                isPremium: true,
                premiumExpiresAt: expiresAt,
                subscriptionId: payment.subscriptionPlanId,
                premiumGrantType: plan ? plan.name : 'Subscription',
                role: isMasterOrAdmin ? existingUser.role : 'PREMIUM_USER',
                pendingSubscriptionId: null
            },
            include: { subscription: true }
        });

        await prisma.payment.update({
            where: { razorpayOrderId: razorpay_order_id },
            data: {
                razorpayPaymentId: razorpay_payment_id,
                razorpaySignature: razorpay_signature,
                status: 'completed' // Jump straight to completed instead of paid_unverified
            }
        });

        await prisma.auditLog.create({
            data: {
                adminId: req.user.id,
                action: 'USER_SUBSCRIBED',
                entityId: req.user.id,
                details: JSON.stringify({ planId: payment.subscriptionPlanId }),
                ipAddress: req.ip || req.socket.remoteAddress
            }
        });
        
        res.json({ message: 'Payment verified and subscription activated successfully.', user: updatedUser });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// POST /api/subscriptions/in-app-purchase (Apple StoreKit & Google Play Store Compliance)
router.post('/in-app-purchase', verifyToken, async (req, res) => {
    try {
        const { planId, storeTransactionId, storePlatform } = req.body;
        const plan = await prisma.subscriptionPlan.findUnique({ where: { id: planId } });
        if (!plan) {
            return res.status(404).json({ error: 'Subscription plan not found.' });
        }

        const expiresAt = calculatePlanExpiry(plan);

        const updatedUser = await prisma.user.update({
            where: { id: req.user.id },
            data: {
                isPremium: true,
                premiumExpiresAt: expiresAt,
                subscriptionId: plan.id,
                premiumGrantType: `IAP_${storePlatform || 'MOBILE'}`
            }
        });

        await prisma.payment.create({
            data: {
                userId: req.user.id,
                amount: plan.price,
                method: `In-App Purchase (${storePlatform || 'Mobile'})`,
                status: 'completed',
                razorpayOrderId: storeTransactionId || `iap_${Date.now()}`,
                subscriptionPlanId: plan.id
            }
        });

        await prisma.auditLog.create({
            data: {
                adminId: req.user.id,
                action: 'USER_IAP_SUBSCRIBED',
                entityId: req.user.id,
                details: JSON.stringify({ planId: plan.id, price: plan.price }),
                ipAddress: req.ip || req.socket.remoteAddress
            }
        });

        res.json({ message: 'In-app subscription activated successfully!', user: updatedUser });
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

        await prisma.auditLog.create({
            data: {
                adminId: req.user.id,
                action: 'USER_SUBSCRIBED',
                entityId: req.user.id,
                details: JSON.stringify({ planId: payment.subscriptionPlanId }),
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
        const completedPayments = await prisma.payment.findMany({
            where: { status: 'completed' },
            include: {
                user: {
                    select: { id: true, name: true, lastName: true, email: true }
                }
            },
            orderBy: { createdAt: 'desc' }
        });

        const totalRevenue = completedPayments.reduce((acc, p) => acc + (Number(p.amount) || 0), 0);

        res.json({
            totalRevenue,
            totalCount: completedPayments.length,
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
        const { name, price, maxQrCodes, benefits, isActive, allowAudioCall, allowVideoCall, allowVoiceNotes, allowImageUpload, allowLocationShare, imageUrl, deliveryInfo, durationMonths, billingPeriod } = req.body;
        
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
                deliveryInfo: deliveryInfo || null
            }
        });

        // Automatically register plan with Razorpay API so it appears in Razorpay Dashboard
        if (parseFloat(price) > 0) {
            try {
                const rzpPeriod = period === 'yearly' ? 'yearly' : (period === 'weekly' ? 'weekly' : 'monthly');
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
        const { name, price, maxQrCodes, benefits, isActive, allowAudioCall, allowVideoCall, allowVoiceNotes, allowImageUpload, allowLocationShare, imageUrl, deliveryInfo, durationMonths, billingPeriod } = req.body;
        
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
                deliveryInfo: deliveryInfo !== undefined ? deliveryInfo : undefined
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

module.exports = router;

