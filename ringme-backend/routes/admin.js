const express = require('express');
const router = express.Router();
const prisma = require('../prismaClient');
const { verifyToken, requireRole } = require('../middleware/auth');
const { isPhysicalStickerPlan, ensurePhysicalStickerOrder } = require('../utils/physicalStickerHelper');

const verifyMasterAdmin = [verifyToken, requireRole('MASTER_ADMIN', 'ADMIN')];

// GET /api/admin/security-alerts
router.get('/security-alerts', verifyMasterAdmin, async (req, res) => {
    try {
        const alerts = await prisma.securityAlert.findMany({
            include: {
                user: {
                    select: { id: true, name: true, lastName: true, email: true, role: true, isBlocked: true }
                }
            },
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
        console.error('Error fetching admin revenue:', error);
        res.status(500).json({ error: 'Failed to calculate revenue' });
    }
});

// ========================================================
// PHYSICAL QR STICKER ORDERS (MASTER ADMIN)
// ========================================================

// Helper to auto-resolve official tracking URLs for standard Indian couriers
function resolveTrackingUrl(courier, trackingNum, customUrl) {
    if (customUrl && typeof customUrl === 'string' && customUrl.trim()) {
        return customUrl.trim();
    }
    if (!trackingNum) return '';
    const num = String(trackingNum).trim();
    const c = (courier || '').toLowerCase();
    if (c.includes('india post') || c.includes('speed post')) {
        return `https://www.indiapost.gov.in/_layouts/15/dptcpc.sharepoint/dynamictracking.aspx`;
    }
    if (c.includes('dtdc')) {
        return `https://www.dtdc.in/tracking/shipment-tracking.asp?trackingNo=${encodeURIComponent(num)}`;
    }
    if (c.includes('blue dart')) {
        return `https://www.bluedart.com/tracking?trackNumber=${encodeURIComponent(num)}`;
    }
    if (c.includes('delhivery')) {
        return `https://www.delhivery.com/track/package/${encodeURIComponent(num)}`;
    }
    if (c.includes('shadowfax')) {
        return `https://tracker.shadowfax.in/#/track?awb=${encodeURIComponent(num)}`;
    }
    return '';
}

// GET /api/admin/physical-sticker-orders
router.get('/physical-sticker-orders', verifyMasterAdmin, async (req, res) => {
    try {
        const { status, search, deliveryStatus } = req.query;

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
                const payment = u.payments && u.payments[0];
                try {
                    const ensured = await ensurePhysicalStickerOrder(prisma, {
                        user: u,
                        plan: u.subscription,
                        paymentId: payment ? payment.id : null,
                        source: 'admin_auto_provision'
                    });
                    if (ensured && ensured.order) {
                        const hydratedOrder = await prisma.physicalStickerOrder.findUnique({
                            where: { id: ensured.order.id },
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
                        if (hydratedOrder) {
                            orders.unshift(hydratedOrder);
                            existingUserOrderMap.add(u.id);
                        }
                    }
                } catch (e) {
                    console.warn('Auto-provisioning order error:', e.message);
                }
            }
        }

        // 3. Keep existing sticker orders visible unless payment failed/pending
        orders = orders.filter(o => {
            if (o.payment && o.payment.status !== 'completed') return false;
            return true;
        });

        // Compute chronological subscription/renewal count per user BEFORE applying filters
        const orderSeqById = new Map();
        const ordersByUser = new Map();
        for (const o of orders) {
            const uid = o.userId || o.user?.id;
            if (!uid) continue;
            if (!ordersByUser.has(uid)) ordersByUser.set(uid, []);
            ordersByUser.get(uid).push(o);
        }
        for (const [, userOrders] of ordersByUser.entries()) {
            const chronological = [...userOrders].sort(
                (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
            );
            chronological.forEach((ord, idx) => {
                orderSeqById.set(ord.id, idx + 1);
            });
        }

        // 4. Apply status filter if provided
        if (status === 'sent' || status === 'dispatched') {
            orders = orders.filter(o => o.isSent === true || o.status === 'dispatched' || o.status === 'skipped');
        } else if (status === 'pending' || status === 'not_sent') {
            orders = orders.filter(o => o.isSent === false && o.status !== 'dispatched' && o.status !== 'skipped');
        }

        // Apply specific delivery status filter (Address Pending, Order Processing, Ready for Dispatch, Dispatched, In Transit, Out for Delivery, Delivered)
        if (deliveryStatus && deliveryStatus !== 'all') {
            orders = orders.filter(o => {
                const currentDelivStatus = o.deliveryStatus || (o.isSent || o.status === 'dispatched' ? 'Dispatched' : 'Order Processing');
                return currentDelivStatus.toLowerCase() === deliveryStatus.toLowerCase();
            });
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
                const courier = (o.courierCompany || o.courierPartner || '').toLowerCase();
                const tracking = (o.trackingNumber || '').toLowerCase();
                const delivStatus = (o.deliveryStatus || (o.isSent ? 'Dispatched' : 'Order Processing')).toLowerCase();
                return (
                    userName.includes(q) ||
                    userEmail.includes(q) ||
                    userPhone.includes(q) ||
                    city.includes(q) ||
                    pincode.includes(q) ||
                    orderNum.includes(q) ||
                    courier.includes(q) ||
                    tracking.includes(q) ||
                    delivStatus.includes(q)
                );
            });
        }

        // 6. Format according to required schema
        const formatted = orders.map(o => {
            const customerName = o.fullName || `${o.user?.name || ''} ${o.user?.lastName || ''}`.trim() || 'Customer';
            const fullAddress = [
                o.houseFlatBuilding,
                o.streetLocality,
                o.landmark ? `Landmark: ${o.landmark}` : '',
                o.city,
                o.district,
                o.state,
                o.country || 'India'
            ].filter(Boolean).join(', ');

            const courierName = o.courierCompany || o.courierPartner || '';
            const trackingNum = o.trackingNumber || '';
            const trackingUrl = o.trackingUrl || resolveTrackingUrl(courierName, trackingNum);
            const isSkipped = o.status === 'skipped';
            const isSentFlag = Boolean(o.isSent || o.status === 'dispatched' || isSkipped);
            const actualDeliveryStatus = o.deliveryStatus || (isSkipped ? 'No Sticker Needed' : (isSentFlag ? 'Dispatched' : 'Order Processing'));
            const dispDate = o.dispatchDate || o.dispatchedAt || null;
            const subscriptionCount = orderSeqById.get(o.id) || 1;

            return {
                id: o.id,
                orderNumber: o.orderNumber,
                status: o.status || 'pending',
                subscriptionCount,
                isRenewal: subscriptionCount >= 2,
                isSkipped,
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
                    landmark: o.landmark || '',
                    city: o.city,
                    district: o.district,
                    state: o.state,
                    country: o.country || 'India',
                    pincode: o.pincode,
                    fullAddress
                },
                pincode: o.pincode,
                qrSticker: {
                    orderNumber: o.orderNumber,
                    tagId: o.tagId || o.user?.tags?.[0]?.tagId || 'N/A',
                    tagName: o.tagName || o.user?.tags?.[0]?.name || 'Primary Vehicle Tag'
                },
                courierCompany: courierName || 'N/A',
                courierPartner: courierName || 'N/A',
                trackingNumber: trackingNum || 'N/A',
                trackingUrl: trackingUrl || '',
                dispatchDate: dispDate,
                dispatchedAt: o.dispatchedAt || dispDate,
                deliveredAt: o.deliveredAt || null,
                deliveryStatus: actualDeliveryStatus,
                isSent: isSentFlag,
                isUntracked: Boolean(o.isUntracked),
                dispatchedBy: o.dispatchedBy,
                dispatchedByAdminId: o.dispatchedByAdminId,
                notes: o.notes || '',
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
// Action to mark physical QR sticker as dispatched with courier details
router.post('/physical-sticker-orders/:id/dispatch', verifyMasterAdmin, async (req, res) => {
    try {
        const { id } = req.params;
        const {
            courierCompany,
            courierPartner,
            trackingNumber,
            trackingUrl,
            dispatchDate,
            isUntracked = false,
            deliveryStatus = 'Dispatched',
            notes
        } = req.body;

        const effectiveCourier = (courierCompany || courierPartner || '').trim();
        const effectiveTracking = (trackingNumber || '').trim();

        // Validate courier info unless manual/untracked delivery was explicitly chosen
        if (!isUntracked) {
            if (!effectiveCourier) {
                return res.status(400).json({ error: 'Courier Company Name is required (or select Manual / Untracked Delivery).' });
            }
            if (!effectiveTracking) {
                return res.status(400).json({ error: 'Courier Tracking / AWB Number is required (or select Manual / Untracked Delivery).' });
            }
        }

        const order = await prisma.physicalStickerOrder.findUnique({
            where: { id },
            include: { user: true }
        });

        if (!order) {
            return res.status(404).json({ error: 'Physical sticker order not found.' });
        }

        const adminName = req.user.name || req.user.email || 'Master Admin';
        const dispatchedAt = new Date();
        const parsedDispatchDate = dispatchDate ? new Date(dispatchDate) : dispatchedAt;
        const resolvedTrackUrl = resolveTrackingUrl(effectiveCourier, effectiveTracking, trackingUrl);

        const updated = await prisma.physicalStickerOrder.update({
            where: { id },
            data: {
                status: 'dispatched',
                deliveryStatus: deliveryStatus || 'Dispatched',
                isSent: true,
                dispatchedAt,
                dispatchDate: parsedDispatchDate,
                dispatchedBy: adminName,
                dispatchedByAdminId: req.user.id,
                courierCompany: effectiveCourier || (isUntracked ? 'Direct / Manual Delivery' : 'Courier'),
                courierPartner: effectiveCourier || (isUntracked ? 'Direct / Manual Delivery' : 'Courier'),
                trackingNumber: effectiveTracking || (isUntracked ? 'MANUAL-DELIVERY' : null),
                trackingUrl: resolvedTrackUrl || null,
                isUntracked: Boolean(isUntracked),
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
                    courierCompany: effectiveCourier,
                    trackingNumber: effectiveTracking,
                    trackingUrl: resolvedTrackUrl,
                    deliveryStatus: updated.deliveryStatus
                }),
                ipAddress: req.ip || req.socket?.remoteAddress
            }
        });

        // 2. In-app System Notification for Customer
        if (order.userId) {
            const trackInfo = effectiveTracking && !isUntracked
                ? ` via ${effectiveCourier} (Tracking #${effectiveTracking}).`
                : '.';
            await prisma.notification.create({
                data: {
                    userId: order.userId,
                    title: '📦 Physical QR Sticker Dispatched!',
                    message: `Great news! Your physical GetNotifye vehicle sticker (Order #${order.orderNumber}) has been dispatched${trackInfo} You can track the shipment in your account.`,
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

// PUT /api/admin/physical-sticker-orders/:id/status
// Manually update delivery status across the 7 lifecycle states
router.put('/physical-sticker-orders/:id/status', verifyMasterAdmin, async (req, res) => {
    try {
        const { id } = req.params;
        const {
            deliveryStatus,
            courierCompany,
            courierPartner,
            trackingNumber,
            trackingUrl,
            dispatchDate,
            notes
        } = req.body;

        const ALLOWED_STATUSES = [
            'Address Pending',
            'Order Processing',
            'Ready for Dispatch',
            'Dispatched',
            'In Transit',
            'Out for Delivery',
            'Delivered'
        ];

        if (deliveryStatus && !ALLOWED_STATUSES.includes(deliveryStatus)) {
            return res.status(400).json({
                error: `Invalid delivery status. Must be one of: ${ALLOWED_STATUSES.join(', ')}`
            });
        }

        const order = await prisma.physicalStickerOrder.findUnique({
            where: { id },
            include: { user: true }
        });

        if (!order) {
            return res.status(404).json({ error: 'Physical sticker order not found.' });
        }

        const isNowSent = ['Dispatched', 'In Transit', 'Out for Delivery', 'Delivered'].includes(deliveryStatus);
        const resolvedCourier = (courierCompany || courierPartner || order.courierCompany || order.courierPartner || '').trim();
        const resolvedTracking = trackingNumber !== undefined ? (trackingNumber || '').trim() : (order.trackingNumber || '');
        const resolvedTrackUrl = resolveTrackingUrl(resolvedCourier, resolvedTracking, trackingUrl || order.trackingUrl);

        const dataToUpdate = {
            deliveryStatus: deliveryStatus || order.deliveryStatus,
            isSent: isNowSent ? true : order.isSent,
            status: isNowSent ? 'dispatched' : order.status,
            courierCompany: resolvedCourier || order.courierCompany,
            courierPartner: resolvedCourier || order.courierPartner,
            trackingNumber: resolvedTracking || order.trackingNumber,
            trackingUrl: resolvedTrackUrl || order.trackingUrl,
            notes: notes !== undefined ? notes : order.notes
        };

        if (deliveryStatus === 'Delivered') {
            dataToUpdate.deliveredAt = new Date();
        }

        if (dispatchDate) {
            dataToUpdate.dispatchDate = new Date(dispatchDate);
            if (!order.dispatchedAt) dataToUpdate.dispatchedAt = new Date(dispatchDate);
        }

        const updated = await prisma.physicalStickerOrder.update({
            where: { id },
            data: dataToUpdate
        });

        // Audit Log
        await prisma.auditLog.create({
            data: {
                adminId: req.user.id,
                action: 'PHYSICAL_QR_STICKER_STATUS_UPDATED',
                entityId: id,
                details: JSON.stringify({
                    orderNumber: order.orderNumber,
                    previousStatus: order.deliveryStatus,
                    newStatus: updated.deliveryStatus,
                    adminName: req.user.name || req.user.email
                }),
                ipAddress: req.ip || req.socket?.remoteAddress
            }
        });

        // In-app Notification for Customer
        if (order.userId && deliveryStatus && deliveryStatus !== order.deliveryStatus) {
            const statusEmoji = {
                'Order Processing': '⚙️',
                'Ready for Dispatch': '📦',
                'Dispatched': '🚚',
                'In Transit': '🛣️',
                'Out for Delivery': '🛵',
                'Delivered': '🎉'
            }[deliveryStatus] || '🚚';

            await prisma.notification.create({
                data: {
                    userId: order.userId,
                    title: `${statusEmoji} QR Sticker Order Update: ${deliveryStatus}`,
                    message: `Your physical GetNotifye vehicle sticker (Order #${order.orderNumber}) is now: ${deliveryStatus}.`,
                    type: 'subscription'
                }
            }).catch(() => {});
        }

        res.json({
            success: true,
            message: `Order #${order.orderNumber} status updated to "${updated.deliveryStatus}" successfully!`,
            order: updated
        });
    } catch (error) {
        console.error('Error updating order status:', error);
        res.status(500).json({ error: error.message || 'Failed to update delivery status' });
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
                deliveryStatus: 'Order Processing',
                isSent: false,
                dispatchedAt: null,
                dispatchDate: null,
                deliveredAt: null,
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
            message: `Order #${order.orderNumber} reverted to Not Sent / Order Processing.`,
            order: updated
        });
    } catch (error) {
        res.status(500).json({ error: error.message || 'Failed to revert order' });
    }
});

// POST /api/admin/physical-sticker-orders/:id/skip
// Action for renewals when customer confirms they do not need another physical QR sticker
router.post('/physical-sticker-orders/:id/skip', verifyMasterAdmin, async (req, res) => {
    try {
        const { id } = req.params;
        const { notes } = req.body || {};

        const order = await prisma.physicalStickerOrder.findUnique({ where: { id } });
        if (!order) {
            return res.status(404).json({ error: 'Order not found' });
        }

        const adminName = req.user.name || req.user.email || 'Master Admin';
        const updated = await prisma.physicalStickerOrder.update({
            where: { id },
            data: {
                status: 'skipped',
                deliveryStatus: 'No Sticker Needed',
                isSent: true,
                dispatchedAt: new Date(),
                dispatchedBy: adminName,
                dispatchedByAdminId: req.user.id,
                notes: (typeof notes === 'string' && notes.trim())
                    ? notes.trim()
                    : (order.notes || 'Customer confirmed no new physical QR sticker needed for renewal')
            }
        });

        await prisma.auditLog.create({
            data: {
                adminId: req.user.id,
                action: 'PHYSICAL_QR_STICKER_RENEWAL_SKIPPED',
                entityId: id,
                details: JSON.stringify({
                    orderNumber: order.orderNumber,
                    adminName,
                    notes: updated.notes
                }),
                ipAddress: req.ip || req.socket?.remoteAddress
            }
        });

        res.json({
            success: true,
            message: `Order #${order.orderNumber} marked as No Sticker Needed.`,
            order: updated
        });
    } catch (error) {
        console.error('Error skipping physical sticker order:', error);
        res.status(500).json({ error: error.message || 'Failed to mark order as no sticker needed' });
    }
});

// GET /api/admin/system-health
// Real-time server telemetry: CPU, Memory, Uptime, Database latency
router.get('/system-health', verifyMasterAdmin, async (req, res) => {
    try {
        const os = require('os');
        const startDbPing = Date.now();
        await prisma.$queryRaw`SELECT 1`;
        const dbLatencyMs = Date.now() - startDbPing;

        const totalMem = os.totalmem();
        const freeMem = os.freemem();
        const usedMem = totalMem - freeMem;
        const memoryUsagePercent = Math.round((usedMem / totalMem) * 100);

        const cpus = os.cpus();
        let totalIdle = 0, totalTick = 0;
        for (const cpu of cpus) {
            for (const type in cpu.times) {
                totalTick += cpu.times[type];
            }
            totalIdle += cpu.times.idle;
        }
        const cpuUsagePercent = Math.min(100, Math.max(5, Math.round(((totalTick - totalIdle) / (totalTick || 1)) * 100)));

        const activeSessions = await prisma.session.count({ where: { expiresAt: { gt: new Date() } } }).catch(() => 0);
        const totalTags = await prisma.tag.count({ where: { status: 'active' } }).catch(() => 0);

        res.json({
            uptimeSeconds: Math.round(process.uptime()),
            uptimeFormatted: `${Math.floor(process.uptime() / 86400)}d ${Math.floor((process.uptime() % 86400) / 3600)}h ${Math.floor((process.uptime() % 3600) / 60)}m`,
            cpuUsage: cpuUsagePercent,
            memoryUsage: memoryUsagePercent,
            usedMemoryMb: Math.round(process.memoryUsage().rss / (1024 * 1024)),
            databaseLatency: dbLatencyMs,
            activeSessions,
            totalActiveTags: totalTags,
            nodeVersion: process.version,
            platform: os.platform()
        });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

module.exports = router;