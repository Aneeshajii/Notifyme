const express = require('express');
const router = express.Router();
const Razorpay = require('razorpay');
const crypto = require('crypto');
const prisma = require('../prismaClient');

// Initialize Razorpay client with environment variables
const getRazorpayInstance = () => {
  const key_id = process.env.RAZORPAY_KEY_ID;
  const key_secret = process.env.RAZORPAY_KEY_SECRET;
  
  if (!key_id || !key_secret) {
    throw new Error('Razorpay credentials not configured in environment variables');
  }

  return new Razorpay({
    key_id,
    key_secret,
  });
};

/**
 * STEP 1: BACKEND - Create Order
 * Endpoint: POST /api/create-order
 * Request: { amount (paise), currency, receipt, planId }
 * Return: { order_id, amount, currency, key }
 * Minimum amount: 100 paise
 */
router.post(['/create-order', '/subscriptions/create-order'], async (req, res) => {
  try {
    let { amount, currency = 'INR', receipt, planId } = req.body;

    // If planId provided, resolve amount from database
    if (!amount && planId) {
      const plan = await prisma.subscriptionPlan.findUnique({ where: { id: planId } });
      if (!plan) {
        return res.status(404).json({ error: 'Subscription plan not found.' });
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

    const razorpay = getRazorpayInstance();

    const options = {
      amount,
      currency: currency.toUpperCase(),
      receipt: receipt || `rcpt_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
    };

    const order = await razorpay.orders.create(options);

    // If authenticated user created order, track payment in database
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      try {
        const jwt = require('jsonwebtoken');
        const { JWT_SECRET } = require('../middleware/auth');
        const token = authHeader.split(' ')[1];
        const decoded = jwt.verify(token, JWT_SECRET);

        await prisma.payment.create({
          data: {
            userId: decoded.id,
            amount: amount / 100, // store in rupees
            method: 'Razorpay',
            status: 'pending',
            razorpayOrderId: order.id,
            subscriptionPlanId: planId || null,
          },
        });
      } catch (authErr) {
        // Optional tracking, proceed with order return
        console.warn('Order created without user tracking:', authErr.message);
      }
    }

    return res.status(200).json({
      order_id: order.id,
      orderId: order.id, // compatibility with existing frontend
      amount: order.amount,
      currency: order.currency,
      key: process.env.RAZORPAY_KEY_ID,
    });
  } catch (error) {
    console.error('Razorpay Create Order Error:', error);
    if (error.statusCode === 401 || (error.error && error.error.code === 'BAD_REQUEST_ERROR' && error.error.description && error.error.description.toLowerCase().includes('auth'))) {
      return res.status(401).json({ error: 'Authentication failed with Razorpay' });
    }
    return res.status(error.statusCode || 500).json({
      error: error.message || 'Failed to create Razorpay order',
    });
  }
});

/**
 * STEP 3: BACKEND - Verify Signature
 * Endpoint: POST /api/verify-payment or /api/subscriptions/verify-payment
 * Algorithm: HMAC-SHA256(order_id + "|" + payment_id, KEY_SECRET)
 * Compare generated signature with razorpay_signature
 */
router.post(['/verify-payment', '/subscriptions/verify-payment'], async (req, res) => {
  try {
    const order_id = req.body.razorpay_order_id || req.body.order_id;
    const payment_id = req.body.razorpay_payment_id || req.body.payment_id;
    const signature = req.body.razorpay_signature || req.body.signature;

    // Missing fields check
    if (!order_id || !payment_id || !signature) {
      return res.status(400).json({
        success: false,
        error: 'Missing required fields: order_id, payment_id, and signature are all required.',
      });
    }

    const key_secret = process.env.RAZORPAY_KEY_SECRET;
    if (!key_secret) {
      return res.status(500).json({
        success: false,
        error: 'Razorpay secret key not configured on server.',
      });
    }

    // Compute HMAC-SHA256 signature
    const generated_signature = crypto
      .createHmac('sha256', key_secret)
      .update(`${order_id}|${payment_id}`)
      .digest('hex');

    // Signature mismatch
    if (generated_signature !== signature) {
      console.warn(`Payment signature mismatch for order ${order_id}`);
      return res.status(400).json({
        success: false,
        message: 'Invalid payment signature. Verification failed.',
      });
    }

    // Signature matched: Payment is authentic
    // Update payment and user records if tracked in database
    try {
      const payment = await prisma.payment.findUnique({
        where: { razorpayOrderId: order_id },
      });

      if (payment) {
        await prisma.payment.update({
          where: { razorpayOrderId: order_id },
          data: {
            razorpayPaymentId: payment_id,
            razorpaySignature: signature,
            status: 'completed',
          },
        });

        if (payment.userId && payment.subscriptionPlanId) {
          const expiresAt = new Date();
          expiresAt.setDate(expiresAt.getDate() + 30); // 30-day subscription cycle

          await prisma.user.update({
            where: { id: payment.userId },
            data: {
              isPremium: true,
              premiumExpiresAt: expiresAt,
              subscriptionId: payment.subscriptionPlanId,
            },
          });
        }
      }
    } catch (dbErr) {
      console.warn('Database record update after payment skipped:', dbErr.message);
    }

    return res.status(200).json({
      success: true,
      message: 'Payment verified successfully.',
      order_id,
      payment_id,
    });
  } catch (error) {
    console.error('Razorpay Verify Payment Error:', error);
    return res.status(500).json({
      success: false,
      error: error.message || 'Server error during payment verification',
    });
  }
});

module.exports = router;
