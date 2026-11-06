const express = require('express');
const router = express.Router();
const prisma = require('../prismaClient');
const { verifyToken, requireRole } = require('../middleware/auth');
const { isPhysicalStickerPlan } = require('../utils/physicalStickerHelper');

const verifyMasterAdmin = [verifyToken, requireRole('MASTER_ADMIN', 'ADMIN')];

// GET /api/admin/security-alerts
router.get('/security-alerts', verifyMasterAdmin, async (req, res) => {
    try {
        const alerts = await prisma.securityAlert.findMany({
            include: { user: true },
            orderBy: { createdAt: 'desc' }
        });
        res.json(alerts);
    } catch (error) {
        console.error('Error fetching alerts:', error);
        res.status(500).json({ error: 'Failed to fetch security alerts' });
    }
});

// PUT /api/admin/security-alerts/:id/status
router.put('/security-alerts/:id/status', verifyMasterAdmin, async (req, res) => {
    try {
        const { id } = req.params;
        const { status } = req.body;
        
        const updated = await prisma.securityAlert.update({
            where: { id },
            data: { status }
        });
        
        // Log action
        await prisma.auditLog.create({
            data: {
                adminId: req.user.id,
                action: 'SECURITY_ALERT_STATUS_UPDATED',
                entityId: id,
                details: JSON.stringify({ newStatus: status }),
                ipAddress: req.ip || req.socket.remoteAddress
            }
        });
        
        res.json(updated);
    } catch (error) {
        console.error('Error updating alert status:', error);
        res.status(500).json({ error: 'Failed to update status' });
    }
});

// GET /api/admin/revenue
router.get('/revenue', verifyMasterAdmin, async (req, res) => {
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
        console.error('Error fetching admin revenue:', error);
        res.status(500).json({ error: 'Failed to calculate revenue' });
    }
});

// ========================================================
// PHYSICAL QR STICKER ORDERS (MASTER ADMIN)
// ========================================================

// GET /api/admin/physical-sticker-orders
router.get('/physical-sticker-orders', verifyMasterAdmin, async (req, res) => {
    try {
        const { status, search } = req.query;

        // 1. Fetch all existing physical sticker orders with relations
        let orders = await prisma.physicalStickerOrder.findMany({
            include: {
                user: {
                    select: {
                        id: true,
                        name: true,
                        lastName: true,
                        email: true,
                        phone: true,
                        isPremium: true,
                        tags: { select: { tagId: true, name: true } }
                    }
                },
                subscriptionPlan: true,
                payment: true
            },
            orderBy: { createdAt: 'desc' }
        });

        // 2. Cross-reference users who purchased an active physical sticker subscription
        const physicalUsers = await prisma.user.findMany({
            where: {
                isPremium: true,
                subscription: {
                    isActive: true
                }
            },
            include: {
                subscription: true,
                tags: { select: { tagId: true, name: true } },
                payments: {
                    where: { status: 'completed' },
                    orderBy: { createdAt: 'desc' },
                    take: 1
                }
            }
        });

        const existingUserOrderMap = new Set(orders.map(o => o.userId));

        for (const u of physicalUsers) {
            if (isPhysicalStickerPlan(u.subscription) && !existingUserOrderMap.has(u.id)) {
                const hasAddr = Boolean(u.address && u.pincode && u.city);
                const orderNumber = `STK-${u.id.substring(0, 4).toUpperCase()}-${Date.now().toString().slice(-4)}`;
                const primaryTag = u.tags && u.tags[0];
                const payment = u.payments && u.payments[0];

                if (hasAddr) {
                    try {
                        const newOrder = await prisma.physicalStickerOrder.create({
                            data: {
                                orderNumber,
                                userId: u.id,
                                subscriptionPlanId: u.subscriptionId,
                                paymentId: payment ? payment.id : null,
                                fullName: `${u.name || ''} ${u.lastName || ''}`.trim() || 'Valued Customer',
                                phone: u.phone || 'N/A',
                                houseFlatBuilding: u.address.split(',')[0]?.trim() || u.address,
                                streetLocality: u.address.split(',').slice(1).join(',').trim() || 'Main Road',
                                city: u.city || 'N/A',
                                district: u.district || u.city || 'N/A',
                                state: u.state || 'N/A',
                                country: u.country || 'India',
                                pincode: u.pincode || '000000',
                                tagId: primaryTag ? primaryTag.tagId : null,
                                tagName: primaryTag ? primaryTag.name : null,
                                status: 'pending',
                                isSent: false
                            },
                            include: {
                                user: {
                                    select: {
                                        id: true,
                                        name: true,
                                        lastName: true,
                                        email: true,
                                        phone: true,
                                        isPremium: true,
                                        tags: { select: { tagId: true, name: true } }
                                    }
                                },
                                subscriptionPlan: true,
                                payment: true
                            }
                        });
                        orders.unshift(newOrder);
                        existingUserOrderMap.add(u.id);
                    } catch (e) {
                        console.warn('Auto-provisioning order error:', e.message);
                    }
                }
            }
        }

        // 3. Filter out digital-only or lifetime without physical sticker
        orders = orders.filter(o => {
            const plan = o.subscriptionPlan;
            if (plan && !isPhysicalStickerPlan(plan)) return false;
            if (o.payment && o.payment.status !== 'completed') return false;
            return true;
        });

        // 4. Apply status filter if provided
        if (status === 'sent' || status === 'dispatched') {
            orders = orders.filter(o => o.isSent === true || o.status === 'dispatched');
        } else if (status === 'pending' || status === 'not_sent') {
            orders = orders.filter(o => o.isSent === false && o.status !== 'dispatched');
        }

        // 5. Apply search query if provided
        if (search && search.trim()) {
            const q = search.trim().toLowerCase();
            orders = orders.filter(o => {
                const userName = (o.fullName || `${o.user?.name || ''} ${o.user?.lastName || ''}`).toLowerCase();
                const userEmail = (o.user?.email || '').toLowerCase();
                const userPhone = (o.phone || o.user?.phone || '').toLowerCase();
                const city = (o.city || '').toLowerCase();
                const pincode = (o.pincode || '').toLowerCase();
                const orderNum = (o.orderNumber || '').toLowerCase();
                return (
                    userName.includes(q) ||
                    userEmail.includes(q) ||
                    userPhone.includes(q) ||
                    city.includes(q) ||
                    pincode.includes(q) ||
                    orderNum.includes(q)
                );
            });
        }

        // 6. Format according to required schema
        const formatted = orders.map(o => {
            const customerName = o.fullName || `${o.user?.name || ''} ${o.user?.lastName || ''}`.trim() || 'Customer';
            const fullAddress = [
                o.houseFlatBuilding,
                o.streetLocality,
                o.city,
                o.district,
                o.state,
                o.country || 'India'
            ].filter(Boolean).join(', ');

            return {
                id: o.id,
                orderNumber: o.orderNumber,
                user: {
                    id: o.user?.id || o.userId,
                    name: customerName,
                    email: o.user?.email || 'N/A',
                    phone: o.phone || o.user?.phone || 'N/A'
                },
                subscription: {
                    id: o.subscriptionPlan?.id || o.subscriptionPlanId,
                    name: o.subscriptionPlan?.name || 'GetNotifye - Premium Plan',
                    price: o.subscriptionPlan?.price || 299,
                    billingPeriod: o.subscriptionPlan?.billingPeriod || 'yearly'
                },
                payment: {
                    status: o.payment?.status || 'completed',
                    amount: o.payment?.amount || o.subscriptionPlan?.price || 299,
                    method: o.payment?.method || 'Razorpay',
                    paymentId: o.payment?.razorpayPaymentId || o.paymentId || 'Verified'
                },
                purchaseDate: o.payment?.createdAt || o.createdAt,
                address: {
                    houseFlatBuilding: o.houseFlatBuilding,
                    streetLocality: o.streetLocality,
                    city: o.city,
                    district: o.district,
                    state: o.state,
                    country: o.country || 'India',
                    fullAddress
                },
                pincode: o.pincode,
                qrSticker: {
                    orderNumber: o.orderNumber,
                    tagId: o.tagId || o.user?.tags?.[0]?.tagId || 'N/A',
                    tagName: o.tagName || o.user?.tags?.[0]?.name || 'Primary Vehicle Tag'
                },
                deliveryStatus: (o.isSent || o.status === 'dispatched') ? 'Sent' : 'Not Sent',
                isSent: Boolean(o.isSent || o.status === 'dispatched'),
                dispatchedAt: o.dispatchedAt,
                dispatchedBy: o.dispatchedBy,
                dispatchedByAdminId: o.dispatchedByAdminId,
                trackingNumber: o.trackingNumber,
                courierPartner: o.courierPartner,
                notes: o.notes,
                createdAt: o.createdAt,
                updatedAt: o.updatedAt
            };
        });

        res.json({
            orders: formatted,
            totalCount: formatted.length,
            pendingCount: formatted.filter(o => !o.isSent).length,
            sentCount: formatted.filter(o => o.isSent).length
        });
    } catch (error) {
        console.error('Error fetching physical sticker orders:', error);
        res.status(500).json({ error: error.message || 'Failed to fetch physical sticker orders' });
    }
});

// POST /api/admin/physical-sticker-orders/:id/dispatch
// Action to mark physical QR sticker as dispatched
router.post('/physical-sticker-orders/:id/dispatch', verifyMasterAdmin, async (req, res) => {
    try {
        const { id } = req.params;
        const { courierPartner, trackingNumber, notes } = req.body;

        const order = await prisma.physicalStickerOrder.findUnique({
            where: { id },
            include: { user: true }
        });

        if (!order) {
            return res.status(404).json({ error: 'Physical sticker order not found.' });
        }

        const adminName = req.user.name || req.user.email || 'Master Admin';
        const dispatchedAt = new Date();

        const updated = await prisma.physicalStickerOrder.update({
            where: { id },
            data: {
                status: 'dispatched',
                isSent: true,
                dispatchedAt,
                dispatchedBy: adminName,
                dispatchedByAdminId: req.user.id,
                courierPartner: courierPartner || order.courierPartner,
                trackingNumber: trackingNumber || order.trackingNumber,
                notes: notes !== undefined ? notes : order.notes
            }
        });

        // 1. Audit Log record
        await prisma.auditLog.create({
            data: {
                adminId: req.user.id,
                action: 'PHYSICAL_QR_STICKER_DISPATCHED',
                entityId: id,
                details: JSON.stringify({
                    orderNumber: order.orderNumber,
                    userId: order.userId,
                    adminName,
                    dispatchedAt,
                    courierPartner,
                    trackingNumber
                }),
                ipAddress: req.ip || req.socket?.remoteAddress
            }
        });

        // 2. In-app System Notification for Customer
        if (order.userId) {
            const trackInfo = trackingNumber ? ` Tracking #${trackingNumber} via ${courierPartner || 'Courier'}.` : '';
            await prisma.notification.create({
                data: {
                    userId: order.userId,
                    title: '📦 Physical QR Sticker Dispatched!',
                    message: `Great news! Your physical GetNotifye vehicle sticker (Order #${order.orderNumber}) has been dispatched to your delivery address.${trackInfo}`,
                    type: 'subscription'
                }
            }).catch(() => {});
        }

        res.json({
            success: true,
            message: `Order #${order.orderNumber} successfully marked as Sent / Dispatched!`,
            order: updated
        });
    } catch (error) {
        console.error('Error dispatching physical sticker order:', error);
        res.status(500).json({ error: error.message || 'Failed to update dispatch status' });
    }
});

// POST /api/admin/physical-sticker-orders/:id/revert
// Action to revert dispatch status if needed
router.post('/physical-sticker-orders/:id/revert', verifyMasterAdmin, async (req, res) => {
    try {
        const { id } = req.params;
        const order = await prisma.physicalStickerOrder.findUnique({ where: { id } });
        if (!order) {
            return res.status(404).json({ error: 'Order not found' });
        }

        const updated = await prisma.physicalStickerOrder.update({
            where: { id },
            data: {
                status: 'pending',
                isSent: false,
                dispatchedAt: null,
                dispatchedBy: null,
                dispatchedByAdminId: null
            }
        });

        await prisma.auditLog.create({
            data: {
                adminId: req.user.id,
                action: 'PHYSICAL_QR_STICKER_DISPATCH_REVERTED',
                entityId: id,
                details: JSON.stringify({ orderNumber: order.orderNumber }),
                ipAddress: req.ip || req.socket?.remoteAddress
            }
        });

        res.json({
            success: true,
            message: `Order #${order.orderNumber} reverted to Not Sent / Pending.`,
            order: updated
        });
    } catch (error) {
        res.status(500).json({ error: error.message || 'Failed to revert order' });
    }
});

module.exports = router;