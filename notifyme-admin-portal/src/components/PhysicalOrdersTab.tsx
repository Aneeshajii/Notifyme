import React, { useState, useEffect, useMemo } from 'react';
import axios from 'axios';
import {
  Package,
  Search,
  Filter,
  CheckCircle2,
  Clock,
  RefreshCw,
  Truck,
  ExternalLink,
  MapPin,
  Phone,
  Mail,
  User,
  Calendar,
  AlertTriangle,
  QrCode,
  Check,
  X,
  FileText,
  Navigation,
  Edit,
  ChevronDown,
  MessageSquare,
  SkipForward,
  Send
} from 'lucide-react';

const formatOrdinal = (n: number) => {
  const num = Number(n) || 1;
  const mod100 = num % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${num}th`;
  const mod10 = num % 10;
  if (mod10 === 1) return `${num}st`;
  if (mod10 === 2) return `${num}nd`;
  if (mod10 === 3) return `${num}rd`;
  return `${num}th`;
};

const API_BASE = import.meta.env.VITE_API_URL || 'https://notifyme-api-px9n.onrender.com/api';

export const DELIVERY_STATUSES = [
  'Address Pending',
  'Order Processing',
  'Ready for Dispatch',
  'Dispatched',
  'In Transit',
  'Out for Delivery',
  'Delivered'
] as const;

export type DeliveryStatusType = typeof DELIVERY_STATUSES[number];

export interface PhysicalOrder {
  id: string;
  orderNumber: string;
  status?: string;
  subscriptionCount?: number;
  isRenewal?: boolean;
  isSkipped?: boolean;
  user: {
    id: string;
    name: string;
    email: string;
    phone: string;
  };
  subscription: {
    id: string;
    name: string;
    price: number;
    billingPeriod: string;
  };
  payment: {
    status: string;
    amount: number;
    method: string;
    paymentId: string;
  };
  purchaseDate: string;
  address: {
    houseFlatBuilding: string;
    streetLocality: string;
    landmark?: string;
    city: string;
    district: string;
    state: string;
    country: string;
    pincode: string;
    fullAddress: string;
  };
  pincode: string;
  qrSticker: {
    orderNumber: string;
    tagId?: string;
    tagName?: string;
  };
  courierCompany: string;
  courierPartner: string;
  trackingNumber: string;
  trackingUrl: string;
  dispatchDate?: string;
  dispatchedAt?: string;
  deliveredAt?: string;
  deliveryStatus: DeliveryStatusType | string;
  isSent: boolean;
  isUntracked: boolean;
  dispatchedBy?: string;
  dispatchedByAdminId?: string;
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

interface PhysicalOrdersTabProps {
  initialSearch?: string;
}

export default function PhysicalOrdersTab({ initialSearch }: PhysicalOrdersTabProps) {
  const [orders, setOrders] = useState<PhysicalOrder[]>([]);
  const [loading, setLoading] = useState(false);
  const [searchQuery, setSearchQuery] = useState(initialSearch || '');
  const [queueTab, setQueueTab] = useState<'pending' | 'sent' | 'all'>('pending');
  const [deliveryStatusFilter, setDeliveryStatusFilter] = useState<string>('all');
  const [sortOrder, setSortOrder] = useState<'oldest' | 'newest'>('oldest');
  const [selectedOrder, setSelectedOrder] = useState<PhysicalOrder | null>(null);

  // Modals
  const [showDispatchModal, setShowDispatchModal] = useState(false);
  const [showStatusModal, setShowStatusModal] = useState(false);
  const [showDetailModal, setShowDetailModal] = useState(false);
  const [showMessageModal, setShowMessageModal] = useState(false);
  const [messageOrder, setMessageOrder] = useState<PhysicalOrder | null>(null);
  const [messageText, setMessageText] = useState('');
  const [sendingMessage, setSendingMessage] = useState(false);
  const [messageFeedback, setMessageFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Dispatch Form State
  const [courierCompany, setCourierCompany] = useState('India Post Speed Post');
  const [trackingNumber, setTrackingNumber] = useState('');
  const [trackingUrl, setTrackingUrl] = useState('');
  const [dispatchDate, setDispatchDate] = useState(() => new Date().toISOString().split('T')[0]);
  const [isUntracked, setIsUntracked] = useState(false);
  const [targetStatus, setTargetStatus] = useState<DeliveryStatusType>('Dispatched');
  const [dispatchNotes, setDispatchNotes] = useState('');
  const [dispatching, setDispatching] = useState(false);

  // Auto-generate standard tracking URLs based on courier & AWB
  const generateTrackingUrl = (courier: string, awb: string) => {
    if (!awb || !awb.trim()) return '';
    const num = awb.trim();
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
  };

  const fetchOrders = async (overrideSearch?: string) => {
    setLoading(true);
    try {
      const effectiveSearch = overrideSearch !== undefined ? overrideSearch : searchQuery;
      const res = await axios.get(`${API_BASE}/admin/physical-sticker-orders`, {
        params: {
          search: effectiveSearch || undefined,
          deliveryStatus: deliveryStatusFilter !== 'all' ? deliveryStatusFilter : undefined
        }
      });
      if (res.data && Array.isArray(res.data.orders)) {
        setOrders(res.data.orders);
      }
    } catch (err: any) {
      console.error('Failed to load physical QR sticker orders:', err);
    } finally {
      setLoading(false);
    }
  };

  const syncedInitialSearchRef = React.useRef<string | undefined>(initialSearch);

  useEffect(() => {
    if (syncedInitialSearchRef.current !== initialSearch) {
      syncedInitialSearchRef.current = initialSearch;
      const nextSearch = initialSearch || '';
      setSearchQuery(nextSearch);
      fetchOrders(nextSearch);
    }
  }, [initialSearch]);

  useEffect(() => {
    fetchOrders();
  }, [deliveryStatusFilter]);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    fetchOrders();
  };

  const openDispatchModal = (order: PhysicalOrder) => {
    setSelectedOrder(order);
    const existingCourier = order.courierCompany !== 'N/A' && order.courierCompany ? order.courierCompany : 'India Post Speed Post';
    const existingTracking = order.trackingNumber !== 'N/A' && order.trackingNumber ? order.trackingNumber : '';
    setCourierCompany(existingCourier);
    setTrackingNumber(existingTracking);
    setTrackingUrl(order.trackingUrl || generateTrackingUrl(existingCourier, existingTracking));
    setDispatchDate(order.dispatchDate ? new Date(order.dispatchDate).toISOString().split('T')[0] : new Date().toISOString().split('T')[0]);
    setIsUntracked(Boolean(order.isUntracked));
    setTargetStatus('Dispatched');
    setDispatchNotes(order.notes || '');
    setShowDispatchModal(true);
  };

  const openStatusModal = (order: PhysicalOrder) => {
    setSelectedOrder(order);
    setTargetStatus((order.deliveryStatus as DeliveryStatusType) || 'Dispatched');
    setCourierCompany(order.courierCompany !== 'N/A' ? order.courierCompany : 'India Post Speed Post');
    setTrackingNumber(order.trackingNumber !== 'N/A' ? order.trackingNumber : '');
    setTrackingUrl(order.trackingUrl || '');
    setDispatchNotes(order.notes || '');
    setShowStatusModal(true);
  };

  const handleConfirmDispatch = async () => {
    if (!selectedOrder) return;

    // Requirement: Do not mark an order as dispatched without the required courier information
    // and tracking number, unless the admin explicitly selects a manual/untracked delivery method.
    if (!isUntracked) {
      if (!courierCompany.trim()) {
        alert('Please enter or select a Courier Company name.');
        return;
      }
      if (!trackingNumber.trim()) {
        alert('Please enter the Tracking / AWB Number (or check "Manual / Untracked Delivery" if not using courier tracking).');
        return;
      }
    }

    setDispatching(true);
    try {
      const finalUrl = trackingUrl.trim() || generateTrackingUrl(courierCompany, trackingNumber);

      const res = await axios.post(`${API_BASE}/admin/physical-sticker-orders/${selectedOrder.id}/dispatch`, {
        courierCompany: courierCompany.trim(),
        trackingNumber: trackingNumber.trim(),
        trackingUrl: finalUrl,
        dispatchDate,
        isUntracked,
        deliveryStatus: targetStatus,
        notes: dispatchNotes
      });

      if (res.data?.success) {
        setShowDispatchModal(false);
        setSelectedOrder(null);
        await fetchOrders();
      } else {
        alert(res.data?.error || 'Failed to dispatch order');
      }
    } catch (err: any) {
      console.error('Dispatch error:', err);
      alert(err.response?.data?.error || err.message || 'Error marking order as sent');
    } finally {
      setDispatching(false);
    }
  };

  const handleUpdateStatus = async () => {
    if (!selectedOrder) return;
    setDispatching(true);
    try {
      const finalUrl = trackingUrl.trim() || generateTrackingUrl(courierCompany, trackingNumber);

      const res = await axios.put(`${API_BASE}/admin/physical-sticker-orders/${selectedOrder.id}/status`, {
        deliveryStatus: targetStatus,
        courierCompany: courierCompany.trim(),
        trackingNumber: trackingNumber.trim(),
        trackingUrl: finalUrl,
        notes: dispatchNotes
      });

      if (res.data?.success) {
        setShowStatusModal(false);
        setSelectedOrder(null);
        await fetchOrders();
      } else {
        alert(res.data?.error || 'Failed to update delivery status');
      }
    } catch (err: any) {
      alert(err.response?.data?.error || 'Error updating status');
    } finally {
      setDispatching(false);
    }
  };

  const handleRevertDispatch = async (orderId: string) => {
    if (!window.confirm('Are you sure you want to revert this order back to "Not Sent / Order Processing"?')) {
      return;
    }
    try {
      const res = await axios.post(`${API_BASE}/admin/physical-sticker-orders/${orderId}/revert`);
      if (res.data?.success) {
        await fetchOrders();
      }
    } catch (err: any) {
      alert(err.response?.data?.error || 'Failed to revert order status');
    }
  };

  const handleSkipRenewalSticker = async (order: PhysicalOrder) => {
    if (
      !window.confirm(
        `Mark ${order.user.name}'s order (#${order.orderNumber}) as "No Sticker Needed"? This will remove it from the Pending to Send list.`
      )
    ) {
      return;
    }
    try {
      const res = await axios.post(`${API_BASE}/admin/physical-sticker-orders/${order.id}/skip`, {
        notes: `Customer renewing (${formatOrdinal(order.subscriptionCount || 2)} time) - confirmed no new QR sticker needed`
      });
      if (res.data?.success) {
        await fetchOrders();
      } else {
        alert(res.data?.error || 'Failed to mark as No Sticker Needed');
      }
    } catch (err: any) {
      alert(err.response?.data?.error || 'Failed to mark order as No Sticker Needed');
    }
  };

  const openMessageModal = (order: PhysicalOrder) => {
    const countLabel = formatOrdinal(order.subscriptionCount || 2);
    setMessageOrder(order);
    setMessageFeedback(null);
    setMessageText(
      `Hi ${order.user.name}, thank you for renewing your ${order.subscription.name} plan (${countLabel} time)! Since we already sent you a physical QR sticker earlier, please let us know if you would like us to send a new physical QR sticker again or if your existing sticker is still good.`
    );
    setShowMessageModal(true);
  };

  const handleSendRenewalMessage = async () => {
    if (!messageOrder || !messageText.trim()) return;
    setSendingMessage(true);
    setMessageFeedback(null);
    try {
      await axios.post(`${API_BASE}/messages/admin/direct`, {
        userId: messageOrder.user.id,
        content: messageText.trim()
      });
      setMessageFeedback({
        type: 'success',
        text: `In-app message sent to ${messageOrder.user.name}'s GetNotifye inbox!`
      });
    } catch (err: any) {
      const errMsg = err.response?.data?.message || err.response?.data?.error || 'Failed to send in-app message';
      setMessageFeedback({
        type: 'error',
        text: `${errMsg}. You can still message them via WhatsApp or Email below.`
      });
    } finally {
      setSendingMessage(false);
    }
  };

  // Metrics
  const totalOrders = orders.length;
  const pendingOrders = useMemo(() => orders.filter(o => !o.isSent && !o.isSkipped).length, [orders]);
  const sentOrSkippedOrders = useMemo(() => orders.filter(o => o.isSent || o.isSkipped).length, [orders]);
  const dispatchedOrders = useMemo(() => orders.filter(o => o.isSent && !o.isSkipped && o.deliveryStatus !== 'Delivered').length, [orders]);
  const deliveredOrders = useMemo(() => orders.filter(o => o.deliveryStatus === 'Delivered').length, [orders]);

  const displayedOrders = useMemo(() => {
    let list = [...orders];
    if (queueTab === 'pending') {
      list = list.filter(o => !o.isSent && !o.isSkipped);
    } else if (queueTab === 'sent') {
      list = list.filter(o => o.isSent || o.isSkipped);
    }
    list.sort((a, b) => {
      const timeA = new Date(a.purchaseDate || a.createdAt).getTime();
      const timeB = new Date(b.purchaseDate || b.createdAt).getTime();
      return sortOrder === 'oldest' ? timeA - timeB : timeB - timeA;
    });
    return list;
  }, [orders, queueTab, sortOrder]);

  const formatDate = (dateStr?: string) => {
    if (!dateStr) return '—';
    try {
      return new Date(dateStr).toLocaleString('en-IN', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit'
      });
    } catch {
      return dateStr;
    }
  };

  const renderStatusBadge = (status: string) => {
    const s = status || 'Order Processing';
    let bgColor = '#f1f5f9';
    let textColor = '#475569';
    let borderColor = '#cbd5e1';
    let icon = <Clock size={12} />;

    switch (s) {
      case 'Address Pending':
        bgColor = '#fef2f2';
        textColor = '#dc2626';
        borderColor = '#fecaca';
        icon = <AlertTriangle size={12} />;
        break;
      case 'Order Processing':
        bgColor = '#fff7ed';
        textColor = '#c2410c';
        borderColor = '#fdba74';
        icon = <Clock size={12} color="#ea580c" />;
        break;
      case 'Ready for Dispatch':
        bgColor = '#fef9c3';
        textColor = '#a16207';
        borderColor = '#fde047';
        icon = <Package size={12} color="#ca8a04" />;
        break;
      case 'Dispatched':
        bgColor = '#e0e7ff';
        textColor = '#4338ca';
        borderColor = '#a5b4fc';
        icon = <Truck size={12} color="#4f46e5" />;
        break;
      case 'In Transit':
        bgColor = '#f0fdfa';
        textColor = '#0f766e';
        borderColor = '#99f6e4';
        icon = <Navigation size={12} color="#0d9488" />;
        break;
      case 'Out for Delivery':
        bgColor = '#fdf4ff';
        textColor = '#86198f';
        borderColor = '#f0abfc';
        icon = <Truck size={12} color="#a21caf" />;
        break;
      case 'Delivered':
        bgColor = '#ecfdf5';
        textColor = '#047857';
        borderColor = '#6ee7b7';
        icon = <CheckCircle2 size={12} color="#059669" />;
        break;
      case 'No Sticker Needed':
        bgColor = '#f0fdfa';
        textColor = '#0f766e';
        borderColor = '#99f6e4';
        icon = <CheckCircle2 size={12} color="#0d9488" />;
        break;
      default:
        break;
    }

    return (
      <span style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: '5px',
        padding: '4px 8px',
        borderRadius: '6px',
        backgroundColor: bgColor,
        color: textColor,
        fontWeight: 600,
        fontSize: '11px',
        border: `1px solid ${borderColor}`,
        whiteSpace: 'nowrap'
      }}>
        {icon}
        {s}
      </span>
    );
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '24px', width: '100%' }}>
      {/* Header and Controls */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '16px' }}>
        <div>
          <h2 style={{ fontSize: '24px', fontWeight: 700, color: '#0f172a', margin: 0, display: 'flex', alignItems: 'center', gap: '10px' }}>
            <Package size={28} color="#4f46e5" />
            Physical QR Sticker Orders & Courier Tracking
          </h2>
          <p style={{ margin: '4px 0 0 0', color: '#64748b', fontSize: '14px' }}>
            Manage the complete sticker fulfilment lifecycle: address collection, courier assignment, AWB tracking, and delivery status updates.
          </p>
        </div>

        <button
          onClick={fetchOrders}
          disabled={loading}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
            backgroundColor: '#ffffff',
            border: '1px solid #e2e8f0',
            padding: '8px 16px',
            borderRadius: '8px',
            cursor: 'pointer',
            fontSize: '14px',
            fontWeight: 500,
            color: '#334155',
            boxShadow: '0 1px 2px rgba(0,0,0,0.05)'
          }}
        >
          <RefreshCw size={16} className={loading ? 'animate-spin' : ''} />
          Refresh Orders
        </button>
      </div>

      {/* KPI Cards */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '16px' }}>
        <div style={{ backgroundColor: '#ffffff', borderRadius: '12px', padding: '18px', border: '1px solid #e2e8f0', boxShadow: '0 1px 3px rgba(0,0,0,0.05)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontSize: '12px', fontWeight: 600, color: '#64748b', textTransform: 'uppercase' }}>Total Physical Orders</span>
            <div style={{ width: '38px', height: '38px', borderRadius: '8px', backgroundColor: '#eef2ff', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <Package size={20} color="#4f46e5" />
            </div>
          </div>
          <div style={{ fontSize: '26px', fontWeight: 700, color: '#0f172a', marginTop: '10px' }}>{totalOrders}</div>
          <div style={{ fontSize: '11px', color: '#64748b', marginTop: '4px' }}>Eligible physical subscriptions</div>
        </div>

        <div style={{ backgroundColor: '#ffffff', borderRadius: '12px', padding: '18px', border: '1px solid #fed7aa', boxShadow: '0 1px 3px rgba(0,0,0,0.05)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontSize: '12px', fontWeight: 600, color: '#c2410c', textTransform: 'uppercase' }}>Pending Dispatch</span>
            <div style={{ width: '38px', height: '38px', borderRadius: '8px', backgroundColor: '#ffedd5', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <Clock size={20} color="#ea580c" />
            </div>
          </div>
          <div style={{ fontSize: '26px', fontWeight: 700, color: '#ea580c', marginTop: '10px' }}>{pendingOrders}</div>
          <div style={{ fontSize: '11px', color: '#c2410c', marginTop: '4px' }}>Processing or ready for dispatch</div>
        </div>

        <div style={{ backgroundColor: '#ffffff', borderRadius: '12px', padding: '18px', border: '1px solid #a5b4fc', boxShadow: '0 1px 3px rgba(0,0,0,0.05)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontSize: '12px', fontWeight: 600, color: '#4338ca', textTransform: 'uppercase' }}>In Transit / Dispatched</span>
            <div style={{ width: '38px', height: '38px', borderRadius: '8px', backgroundColor: '#e0e7ff', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <Truck size={20} color="#4f46e5" />
            </div>
          </div>
          <div style={{ fontSize: '26px', fontWeight: 700, color: '#4338ca', marginTop: '10px' }}>{dispatchedOrders}</div>
          <div style={{ fontSize: '11px', color: '#4338ca', marginTop: '4px' }}>With courier & tracking number</div>
        </div>

        <div style={{ backgroundColor: '#ffffff', borderRadius: '12px', padding: '18px', border: '1px solid #bbf7d0', boxShadow: '0 1px 3px rgba(0,0,0,0.05)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontSize: '12px', fontWeight: 600, color: '#15803d', textTransform: 'uppercase' }}>Delivered</span>
            <div style={{ width: '38px', height: '38px', borderRadius: '8px', backgroundColor: '#dcfce7', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <CheckCircle2 size={20} color="#16a34a" />
            </div>
          </div>
          <div style={{ fontSize: '26px', fontWeight: 700, color: '#16a34a', marginTop: '10px' }}>{deliveredOrders}</div>
          <div style={{ fontSize: '11px', color: '#15803d', marginTop: '4px' }}>Successfully received by customer</div>
        </div>
      </div>

      {/* Queue Tabs: Pending to Send (Default) | Sent & History | All Orders */}
      <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'center' }}>
        <button
          type="button"
          onClick={() => setQueueTab('pending')}
          style={{
            padding: '10px 18px',
            borderRadius: '10px',
            border: queueTab === 'pending' ? '1px solid #ea580c' : '1px solid #e2e8f0',
            backgroundColor: queueTab === 'pending' ? '#fff7ed' : '#ffffff',
            color: queueTab === 'pending' ? '#c2410c' : '#475569',
            fontWeight: 700,
            fontSize: '13px',
            cursor: 'pointer',
            display: 'inline-flex',
            alignItems: 'center',
            gap: '8px',
            boxShadow: queueTab === 'pending' ? '0 1px 3px rgba(234,88,12,0.15)' : 'none'
          }}
        >
          <Clock size={15} />
          Pending to Send ({pendingOrders})
        </button>

        <button
          type="button"
          onClick={() => setQueueTab('sent')}
          style={{
            padding: '10px 18px',
            borderRadius: '10px',
            border: queueTab === 'sent' ? '1px solid #16a34a' : '1px solid #e2e8f0',
            backgroundColor: queueTab === 'sent' ? '#f0fdf4' : '#ffffff',
            color: queueTab === 'sent' ? '#15803d' : '#475569',
            fontWeight: 700,
            fontSize: '13px',
            cursor: 'pointer',
            display: 'inline-flex',
            alignItems: 'center',
            gap: '8px',
            boxShadow: queueTab === 'sent' ? '0 1px 3px rgba(22,163,74,0.15)' : 'none'
          }}
        >
          <CheckCircle2 size={15} />
          Sent & Completed ({sentOrSkippedOrders})
        </button>

        <button
          type="button"
          onClick={() => setQueueTab('all')}
          style={{
            padding: '10px 18px',
            borderRadius: '10px',
            border: queueTab === 'all' ? '1px solid #4f46e5' : '1px solid #e2e8f0',
            backgroundColor: queueTab === 'all' ? '#eef2ff' : '#ffffff',
            color: queueTab === 'all' ? '#4338ca' : '#475569',
            fontWeight: 700,
            fontSize: '13px',
            cursor: 'pointer',
            display: 'inline-flex',
            alignItems: 'center',
            gap: '8px',
            boxShadow: queueTab === 'all' ? '0 1px 3px rgba(79,70,229,0.15)' : 'none'
          }}
        >
          <Package size={15} />
          All Orders ({totalOrders})
        </button>
      </div>

      {/* Filter and Search Bar */}
      <div style={{ backgroundColor: '#ffffff', borderRadius: '12px', padding: '16px', border: '1px solid #e2e8f0', display: 'flex', flexWrap: 'wrap', gap: '12px', alignItems: 'center', justifyContent: 'space-between' }}>
        <form onSubmit={handleSearchSubmit} style={{ display: 'flex', flex: 1, minWidth: '280px', gap: '8px' }}>
          <div style={{ position: 'relative', flex: 1 }}>
            <Search size={18} style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)', color: '#94a3b8' }} />
            <input
              type="text"
              placeholder="Search by customer, phone, email, courier, tracking AWB, or order #..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              style={{
                width: '100%',
                padding: '9px 12px 9px 38px',
                borderRadius: '8px',
                border: '1px solid #cbd5e1',
                fontSize: '14px',
                outline: 'none',
                boxSizing: 'border-box'
              }}
            />
          </div>
          <button
            type="submit"
            style={{
              padding: '9px 18px',
              backgroundColor: '#4f46e5',
              color: '#ffffff',
              border: 'none',
              borderRadius: '8px',
              fontSize: '14px',
              fontWeight: 500,
              cursor: 'pointer'
            }}
          >
            Search
          </button>
        </form>

        <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
          <span style={{ fontSize: '13px', color: '#64748b', fontWeight: 500 }}>Sort Queue:</span>
          <select
            value={sortOrder}
            onChange={(e: any) => setSortOrder(e.target.value)}
            style={{
              padding: '9px 14px',
              borderRadius: '8px',
              border: '1px solid #cbd5e1',
              fontSize: '14px',
              backgroundColor: '#ffffff',
              color: '#334155',
              cursor: 'pointer',
              outline: 'none',
              fontWeight: 500
            }}
          >
            <option value="oldest">First-Come, First-Served (Oldest First)</option>
            <option value="newest">Latest Subscriptions (Newest First)</option>
          </select>
        </div>

        <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
          <span style={{ fontSize: '13px', color: '#64748b', fontWeight: 500 }}>Delivery Status:</span>
          <select
            value={deliveryStatusFilter}
            onChange={(e: any) => {
              const val = e.target.value;
              setDeliveryStatusFilter(val);
              if (val !== 'all' && ['Dispatched', 'In Transit', 'Out for Delivery', 'Delivered', 'No Sticker Needed'].includes(val)) {
                setQueueTab('all');
              }
            }}
            style={{
              padding: '9px 14px',
              borderRadius: '8px',
              border: '1px solid #cbd5e1',
              fontSize: '14px',
              backgroundColor: '#ffffff',
              color: '#334155',
              cursor: 'pointer',
              outline: 'none'
            }}
          >
            <option value="all">All Delivery Statuses</option>
            {DELIVERY_STATUSES.map(s => (
              <option key={s} value={s}>{s}</option>
            ))}
            <option value="No Sticker Needed">No Sticker Needed</option>
          </select>
        </div>
      </div>

      {/* Main Table with Courier Tracking Columns */}
      <div style={{ backgroundColor: '#ffffff', borderRadius: '12px', border: '1px solid #e2e8f0', overflow: 'hidden', boxShadow: '0 1px 3px rgba(0,0,0,0.05)' }}>
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', minWidth: '1350px' }}>
            <thead>
              <tr style={{ backgroundColor: '#f8fafc', borderBottom: '1px solid #e2e8f0' }}>
                <th style={{ padding: '12px 14px', fontSize: '11px', fontWeight: 700, color: '#475569', textTransform: 'uppercase', letterSpacing: '0.05em', width: '48px' }}>#</th>
                <th style={{ padding: '12px 14px', fontSize: '11px', fontWeight: 700, color: '#475569', textTransform: 'uppercase', letterSpacing: '0.05em' }}>User</th>
                <th style={{ padding: '12px 14px', fontSize: '11px', fontWeight: 700, color: '#475569', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Phone</th>
                <th style={{ padding: '12px 14px', fontSize: '11px', fontWeight: 700, color: '#475569', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Email</th>
                <th style={{ padding: '12px 14px', fontSize: '11px', fontWeight: 700, color: '#475569', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Subscription</th>
                <th style={{ padding: '12px 14px', fontSize: '11px', fontWeight: 700, color: '#475569', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Payment</th>
                <th style={{ padding: '12px 14px', fontSize: '11px', fontWeight: 700, color: '#475569', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Purchase Date</th>
                <th style={{ padding: '12px 14px', fontSize: '11px', fontWeight: 700, color: '#475569', textTransform: 'uppercase', letterSpacing: '0.05em', minWidth: '180px' }}>Address</th>
                <th style={{ padding: '12px 14px', fontSize: '11px', fontWeight: 700, color: '#475569', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Pincode</th>
                <th style={{ padding: '12px 14px', fontSize: '11px', fontWeight: 700, color: '#475569', textTransform: 'uppercase', letterSpacing: '0.05em' }}>QR Sticker</th>
                <th style={{ padding: '12px 14px', fontSize: '11px', fontWeight: 700, color: '#475569', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Courier Company</th>
                <th style={{ padding: '12px 14px', fontSize: '11px', fontWeight: 700, color: '#475569', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Tracking / AWB</th>
                <th style={{ padding: '12px 14px', fontSize: '11px', fontWeight: 700, color: '#475569', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Dispatch Date</th>
                <th style={{ padding: '12px 14px', fontSize: '11px', fontWeight: 700, color: '#475569', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Tracking URL</th>
                <th style={{ padding: '12px 14px', fontSize: '11px', fontWeight: 700, color: '#475569', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Delivery Status</th>
                <th style={{ padding: '12px 14px', fontSize: '11px', fontWeight: 700, color: '#475569', textTransform: 'uppercase', letterSpacing: '0.05em', textAlign: 'center' }}>Action</th>
              </tr>
            </thead>
            <tbody>
              {loading && orders.length === 0 ? (
                <tr>
                  <td colSpan={16} style={{ textAlign: 'center', padding: '48px 16px', color: '#64748b' }}>
                    <RefreshCw size={24} className="animate-spin" style={{ margin: '0 auto 12px', display: 'block', color: '#4f46e5' }} />
                    Loading physical QR sticker orders...
                  </td>
                </tr>
              ) : displayedOrders.length === 0 ? (
                <tr>
                  <td colSpan={16} style={{ textAlign: 'center', padding: '48px 16px', color: '#64748b' }}>
                    <Package size={36} color="#94a3b8" style={{ margin: '0 auto 12px', display: 'block' }} />
                    No physical QR sticker orders found matching the criteria.
                  </td>
                </tr>
              ) : (
                displayedOrders.map((order, index) => {
                  const isSent = Boolean(order.isSent || order.isSkipped);
                  const isRenewalOrder = Boolean(order.isRenewal || (order.subscriptionCount || 1) >= 2);
                  const renewalCount = order.subscriptionCount || 2;
                  const hasTracking = Boolean(order.trackingNumber && order.trackingNumber !== 'N/A' && !order.isUntracked);

                  return (
                    <tr
                      key={order.id}
                      style={{
                        borderBottom: '1px solid #f1f5f9',
                        transition: 'background-color 0.15s',
                        backgroundColor: isRenewalOrder && !isSent ? '#fffbeb' : '#ffffff'
                      }}
                      onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = isRenewalOrder && !isSent ? '#fef3c7' : '#f8fafc')}
                      onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = isRenewalOrder && !isSent ? '#fffbeb' : '#ffffff')}
                    >
                      {/* Queue # */}
                      <td style={{ padding: '12px 14px', fontWeight: 700, color: '#64748b', fontSize: '12px' }}>
                        #{index + 1}
                      </td>
                      {/* User */}
                      <td style={{ padding: '12px 14px' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                          <div style={{
                            width: '32px',
                            height: '32px',
                            borderRadius: '50%',
                            backgroundColor: isRenewalOrder ? '#fef3c7' : '#e0e7ff',
                            color: isRenewalOrder ? '#b45309' : '#4338ca',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            fontWeight: 600,
                            fontSize: '12px',
                            flexShrink: 0
                          }}>
                            {order.user.name?.charAt(0)?.toUpperCase() || 'U'}
                          </div>
                          <div>
                            <div style={{ fontWeight: 600, color: '#0f172a', fontSize: '13px', display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                              <span>{order.user.name}</span>
                            </div>
                            {isRenewalOrder && (
                              <div style={{ marginTop: '3px', display: 'flex', flexDirection: 'column', gap: '2px' }}>
                                <span style={{
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: '4px',
                                  padding: '2px 7px',
                                  borderRadius: '100px',
                                  backgroundColor: '#fef3c7',
                                  color: '#b45309',
                                  border: '1px solid #fcd34d',
                                  fontSize: '10px',
                                  fontWeight: 700,
                                  width: 'fit-content',
                                  whiteSpace: 'nowrap'
                                }}>
                                  🔄 Renewing ({formatOrdinal(renewalCount)} Time)
                                </span>
                                {!isSent && (
                                  <span style={{ fontSize: '10px', color: '#92400e', fontWeight: 500 }}>
                                    Ask user if they want QR sticker again
                                  </span>
                                )}
                              </div>
                            )}
                            <span style={{ fontSize: '11px', color: '#4f46e5', cursor: 'pointer', display: 'inline-block', marginTop: '2px' }} onClick={() => { setSelectedOrder(order); setShowDetailModal(true); }}>
                              View Order #{order.orderNumber}
                            </span>
                          </div>
                        </div>
                      </td>

                      {/* Phone */}
                      <td style={{ padding: '12px 14px', fontSize: '12px', color: '#334155', whiteSpace: 'nowrap' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                          <Phone size={12} color="#64748b" />
                          <span>{order.user.phone || 'N/A'}</span>
                        </div>
                      </td>

                      {/* Email */}
                      <td style={{ padding: '12px 14px', fontSize: '12px', color: '#334155' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                          <Mail size={12} color="#64748b" />
                          <span style={{ maxWidth: '140px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={order.user.email}>
                            {order.user.email}
                          </span>
                        </div>
                      </td>

                      {/* Subscription */}
                      <td style={{ padding: '12px 14px' }}>
                        <span style={{
                          display: 'inline-block',
                          padding: '2px 7px',
                          borderRadius: '5px',
                          backgroundColor: '#f5f3ff',
                          color: '#6d28d9',
                          fontWeight: 600,
                          fontSize: '11px',
                          border: '1px solid #ddd6fe',
                          whiteSpace: 'nowrap'
                        }}>
                          {order.subscription.name}
                        </span>
                        <div style={{ fontSize: '10px', color: '#64748b', marginTop: '2px' }}>
                          ₹{order.subscription.price} / {order.subscription.billingPeriod}
                        </div>
                      </td>

                      {/* Payment */}
                      <td style={{ padding: '12px 14px' }}>
                        <span style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '3px',
                          padding: '2px 6px',
                          borderRadius: '5px',
                          backgroundColor: '#ecfdf5',
                          color: '#047857',
                          fontWeight: 600,
                          fontSize: '11px',
                          border: '1px solid #a7f3d0'
                        }}>
                          <CheckCircle2 size={11} color="#059669" />
                          {order.payment.status.toUpperCase()}
                        </span>
                      </td>

                      {/* Purchase Date */}
                      <td style={{ padding: '12px 14px', fontSize: '11px', color: '#475569', whiteSpace: 'nowrap' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                          <Calendar size={11} color="#94a3b8" />
                          <span>{formatDate(order.purchaseDate)}</span>
                        </div>
                      </td>

                      {/* Address */}
                      <td style={{ padding: '12px 14px', fontSize: '12px', color: '#334155', maxWidth: '200px' }}>
                        <div style={{ display: 'flex', alignItems: 'flex-start', gap: '4px' }}>
                          <MapPin size={13} color="#4f46e5" style={{ flexShrink: 0, marginTop: '2px' }} />
                          <span style={{ lineHeight: '1.3', fontSize: '11px' }}>
                            {order.address.fullAddress || `${order.address.houseFlatBuilding}, ${order.address.streetLocality}, ${order.address.city}`}
                          </span>
                        </div>
                      </td>

                      {/* Pincode */}
                      <td style={{ padding: '12px 14px' }}>
                        <span style={{
                          display: 'inline-block',
                          padding: '2px 6px',
                          borderRadius: '4px',
                          backgroundColor: '#f1f5f9',
                          color: '#334155',
                          fontWeight: 700,
                          fontSize: '11px',
                          fontFamily: 'monospace'
                        }}>
                          {order.address.pincode || order.pincode}
                        </span>
                      </td>

                      {/* QR Sticker */}
                      <td style={{ padding: '12px 14px' }}>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '1px' }}>
                          <span style={{ fontSize: '11px', fontWeight: 600, color: '#1e293b', fontFamily: 'monospace' }}>
                            {order.qrSticker.orderNumber}
                          </span>
                          {order.qrSticker.tagId && order.qrSticker.tagId !== 'N/A' && (
                            <span style={{ fontSize: '10px', color: '#4f46e5', display: 'flex', alignItems: 'center', gap: '2px' }}>
                              <QrCode size={10} /> {order.qrSticker.tagId}
                            </span>
                          )}
                        </div>
                      </td>

                      {/* Courier Company */}
                      <td style={{ padding: '12px 14px', fontSize: '12px', color: '#1e293b', fontWeight: 500, whiteSpace: 'nowrap' }}>
                        {order.courierCompany && order.courierCompany !== 'N/A' ? (
                          <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                            <Truck size={13} color="#4f46e5" />
                            <span>{order.courierCompany}</span>
                          </div>
                        ) : (
                          <span style={{ color: '#94a3b8', fontSize: '11px' }}>— Not Assigned —</span>
                        )}
                      </td>

                      {/* Tracking / AWB Number */}
                      <td style={{ padding: '12px 14px', whiteSpace: 'nowrap' }}>
                        {hasTracking ? (
                          <span style={{
                            padding: '3px 7px',
                            borderRadius: '5px',
                            backgroundColor: '#eff6ff',
                            color: '#1d4ed8',
                            fontFamily: 'monospace',
                            fontSize: '11px',
                            fontWeight: 700,
                            border: '1px solid #bfdbfe'
                          }}>
                            {order.trackingNumber}
                          </span>
                        ) : order.isUntracked ? (
                          <span style={{ fontSize: '11px', color: '#64748b', fontStyle: 'italic' }}>
                            Untracked Delivery
                          </span>
                        ) : (
                          <span style={{ color: '#94a3b8', fontSize: '11px' }}>—</span>
                        )}
                      </td>

                      {/* Dispatch Date */}
                      <td style={{ padding: '12px 14px', fontSize: '11px', color: '#475569', whiteSpace: 'nowrap' }}>
                        {order.dispatchDate || order.dispatchedAt ? (
                          <span>{formatDate(order.dispatchDate || order.dispatchedAt)}</span>
                        ) : (
                          <span style={{ color: '#94a3b8' }}>— Not Dispatched —</span>
                        )}
                      </td>

                      {/* Tracking URL */}
                      <td style={{ padding: '12px 14px', whiteSpace: 'nowrap' }}>
                        {order.trackingUrl ? (
                          <a
                            href={order.trackingUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '4px',
                              padding: '3px 8px',
                              borderRadius: '5px',
                              backgroundColor: '#eef2ff',
                              color: '#4338ca',
                              fontSize: '11px',
                              fontWeight: 600,
                              textDecoration: 'none',
                              border: '1px solid #c7d2fe'
                            }}
                          >
                            <span>Track Package</span>
                            <ExternalLink size={11} />
                          </a>
                        ) : hasTracking ? (
                          <span style={{ fontSize: '11px', color: '#64748b' }}>AWB: {order.trackingNumber}</span>
                        ) : (
                          <span style={{ color: '#94a3b8', fontSize: '11px' }}>—</span>
                        )}
                      </td>

                      {/* Delivery Status */}
                      <td style={{ padding: '12px 14px', whiteSpace: 'nowrap' }}>
                        {renderStatusBadge(order.deliveryStatus)}
                      </td>

                      {/* Actions */}
                      <td style={{ padding: '12px 14px', textAlign: 'center' }}>
                        {!isSent ? (
                          <div style={{ display: 'inline-flex', flexDirection: 'column', gap: '6px', alignItems: 'stretch' }}>
                            <button
                              onClick={() => openDispatchModal(order)}
                              style={{
                                padding: '6px 12px',
                                backgroundColor: '#16a34a',
                                color: '#ffffff',
                                border: 'none',
                                borderRadius: '6px',
                                fontSize: '12px',
                                fontWeight: 600,
                                cursor: 'pointer',
                                display: 'inline-flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                gap: '5px',
                                boxShadow: '0 1px 2px rgba(0,0,0,0.08)',
                                whiteSpace: 'nowrap'
                              }}
                            >
                              <Truck size={13} />
                              Mark as Sent
                            </button>
                            {isRenewalOrder && (
                              <div style={{ display: 'inline-flex', gap: '5px', justifyContent: 'center' }}>
                                <button
                                  onClick={() => openMessageModal(order)}
                                  title="Message user to ask if they want a new physical QR sticker"
                                  style={{
                                    padding: '5px 8px',
                                    backgroundColor: '#eef2ff',
                                    color: '#4338ca',
                                    border: '1px solid #c7d2fe',
                                    borderRadius: '6px',
                                    fontSize: '11px',
                                    fontWeight: 600,
                                    cursor: 'pointer',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '4px',
                                    whiteSpace: 'nowrap'
                                  }}
                                >
                                  <MessageSquare size={11} />
                                  Message
                                </button>
                                <button
                                  onClick={() => handleSkipRenewalSticker(order)}
                                  title="User does not need a new QR sticker — remove from Pending list"
                                  style={{
                                    padding: '5px 8px',
                                    backgroundColor: '#f0fdfa',
                                    color: '#0f766e',
                                    border: '1px solid #99f6e4',
                                    borderRadius: '6px',
                                    fontSize: '11px',
                                    fontWeight: 600,
                                    cursor: 'pointer',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '3px',
                                    whiteSpace: 'nowrap'
                                  }}
                                >
                                  <SkipForward size={11} />
                                  No Sticker
                                </button>
                              </div>
                            )}
                          </div>
                        ) : (
                          <div style={{ display: 'inline-flex', gap: '6px', alignItems: 'center' }}>
                            <button
                              onClick={() => openStatusModal(order)}
                              title="Update tracking info or delivery status"
                              style={{
                                padding: '5px 9px',
                                backgroundColor: '#eef2ff',
                                color: '#4338ca',
                                border: '1px solid #c7d2fe',
                                borderRadius: '6px',
                                fontSize: '11px',
                                fontWeight: 600,
                                cursor: 'pointer',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '3px'
                              }}
                            >
                              <Edit size={11} />
                              Update
                            </button>
                            <button
                              onClick={() => handleRevertDispatch(order.id)}
                              title="Revert back to Order Processing"
                              style={{
                                padding: '5px 8px',
                                backgroundColor: '#fff1f2',
                                color: '#e11d48',
                                border: '1px solid #fecdd3',
                                borderRadius: '6px',
                                fontSize: '11px',
                                fontWeight: 500,
                                cursor: 'pointer'
                              }}
                            >
                              Revert
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Admin Dispatch Modal ("Mark as Sent") */}
      {showDispatchModal && selectedOrder && (
        <div style={{
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          backgroundColor: 'rgba(15, 23, 42, 0.65)',
          backdropFilter: 'blur(3px)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 9999,
          padding: '16px'
        }}>
          <div style={{
            backgroundColor: '#ffffff',
            borderRadius: '16px',
            width: '100%',
            maxWidth: '540px',
            boxShadow: '0 20px 25px -5px rgba(0, 0, 0, 0.1), 0 8px 10px -6px rgba(0, 0, 0, 0.1)',
            overflow: 'hidden',
            border: '1px solid #e2e8f0',
            maxHeight: '92vh',
            display: 'flex',
            flexDirection: 'column'
          }}>
            <div style={{
              padding: '18px 22px',
              borderBottom: '1px solid #f1f5f9',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              backgroundColor: '#f8fafc'
            }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <div style={{ width: '38px', height: '38px', borderRadius: '10px', backgroundColor: '#dcfce7', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  <Truck size={20} color="#16a34a" />
                </div>
                <div>
                  <h3 style={{ margin: 0, fontSize: '17px', fontWeight: 700, color: '#0f172a' }}>
                    Mark as Sent & Courier Dispatch
                  </h3>
                  <span style={{ fontSize: '12px', color: '#64748b' }}>
                    Order #{selectedOrder.qrSticker.orderNumber}
                  </span>
                </div>
              </div>
              <button
                onClick={() => setShowDispatchModal(false)}
                style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#94a3b8', padding: '4px' }}
              >
                <X size={20} />
              </button>
            </div>

            <div style={{ padding: '22px', overflowY: 'auto', flex: 1, display: 'flex', flexDirection: 'column', gap: '14px' }}>
              {/* Customer Destination Box */}
              <div style={{ backgroundColor: '#f8fafc', padding: '12px 14px', borderRadius: '10px', border: '1px solid #e2e8f0' }}>
                <div style={{ fontSize: '12px', fontWeight: 700, color: '#4f46e5', textTransform: 'uppercase', marginBottom: '4px' }}>
                  Delivery Destination
                </div>
                <div style={{ fontSize: '13px', color: '#0f172a', fontWeight: 600 }}>
                  {selectedOrder.user.name} ({selectedOrder.user.phone})
                </div>
                <div style={{ fontSize: '12px', color: '#475569', marginTop: '2px', lineHeight: '1.4' }}>
                  {selectedOrder.address.fullAddress}
                </div>
                <div style={{ fontSize: '12px', color: '#0f172a', fontWeight: 700, marginTop: '2px' }}>
                  PIN: {selectedOrder.address.pincode}
                </div>
              </div>

              {/* Courier Company Name */}
              <div>
                <label style={{ display: 'block', fontSize: '13px', fontWeight: 600, color: '#334155', marginBottom: '5px' }}>
                  1. Courier Company Name <span style={{ color: '#ef4444' }}>*</span>
                </label>
                <select
                  value={courierCompany}
                  onChange={(e) => {
                    setCourierCompany(e.target.value);
                    if (trackingNumber) {
                      setTrackingUrl(generateTrackingUrl(e.target.value, trackingNumber));
                    }
                  }}
                  style={{
                    width: '100%',
                    padding: '9px 12px',
                    borderRadius: '8px',
                    border: '1px solid #cbd5e1',
                    fontSize: '14px',
                    outline: 'none',
                    boxSizing: 'border-box',
                    backgroundColor: '#ffffff'
                  }}
                >
                  <option value="India Post Speed Post">India Post Speed Post</option>
                  <option value="DTDC">DTDC Courier</option>
                  <option value="Blue Dart">Blue Dart Express</option>
                  <option value="Delhivery">Delhivery</option>
                  <option value="Shadowfax">Shadowfax</option>
                  <option value="Direct Admin Hand Delivery">Direct Admin Hand Delivery</option>
                  <option value="Other Courier Partner">Other Courier Partner</option>
                </select>
              </div>

              {/* Tracking / AWB Number */}
              <div>
                <label style={{ display: 'block', fontSize: '13px', fontWeight: 600, color: '#334155', marginBottom: '5px' }}>
                  2. Tracking / AWB Number {!isUntracked && <span style={{ color: '#ef4444' }}>*</span>}
                </label>
                <input
                  type="text"
                  placeholder="e.g. ED123456789IN or 123456789012"
                  value={trackingNumber}
                  disabled={isUntracked}
                  onChange={(e) => {
                    setTrackingNumber(e.target.value);
                    setTrackingUrl(generateTrackingUrl(courierCompany, e.target.value));
                  }}
                  style={{
                    width: '100%',
                    padding: '9px 12px',
                    borderRadius: '8px',
                    border: '1px solid #cbd5e1',
                    fontSize: '14px',
                    outline: 'none',
                    boxSizing: 'border-box',
                    backgroundColor: isUntracked ? '#f1f5f9' : '#ffffff',
                    fontFamily: 'monospace',
                    fontWeight: 600
                  }}
                />
              </div>

              {/* Manual / Untracked Checkbox */}
              <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '13px', color: '#475569', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={isUntracked}
                  onChange={(e) => {
                    setIsUntracked(e.target.checked);
                    if (e.target.checked) {
                      setTrackingNumber('');
                      setTrackingUrl('');
                    }
                  }}
                  style={{ width: '16px', height: '16px', cursor: 'pointer' }}
                />
                <span>Manual or Untracked Delivery (Direct hand delivery, no AWB tracking needed)</span>
              </label>

              {/* Tracking URL */}
              <div>
                <label style={{ display: 'block', fontSize: '13px', fontWeight: 600, color: '#334155', marginBottom: '5px' }}>
                  3. Courier Tracking URL (Optional - will be opened by "Track My QR Sticker")
                </label>
                <input
                  type="url"
                  placeholder="https://..."
                  value={trackingUrl}
                  disabled={isUntracked}
                  onChange={(e) => setTrackingUrl(e.target.value)}
                  style={{
                    width: '100%',
                    padding: '9px 12px',
                    borderRadius: '8px',
                    border: '1px solid #cbd5e1',
                    fontSize: '13px',
                    outline: 'none',
                    boxSizing: 'border-box'
                  }}
                />
                <span style={{ fontSize: '11px', color: '#64748b', marginTop: '3px', display: 'block' }}>
                  Auto-filled for standard couriers (India Post, DTDC, Blue Dart, Delhivery) or enter a custom link.
                </span>
              </div>

              {/* Dispatch Date & Initial Status */}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '13px', fontWeight: 600, color: '#334155', marginBottom: '5px' }}>
                    4. Dispatch Date
                  </label>
                  <input
                    type="date"
                    value={dispatchDate}
                    onChange={(e) => setDispatchDate(e.target.value)}
                    style={{
                      width: '100%',
                      padding: '9px 12px',
                      borderRadius: '8px',
                      border: '1px solid #cbd5e1',
                      fontSize: '13px',
                      outline: 'none',
                      boxSizing: 'border-box'
                    }}
                  />
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: '13px', fontWeight: 600, color: '#334155', marginBottom: '5px' }}>
                    5. Delivery Status
                  </label>
                  <select
                    value={targetStatus}
                    onChange={(e: any) => setTargetStatus(e.target.value)}
                    style={{
                      width: '100%',
                      padding: '9px 12px',
                      borderRadius: '8px',
                      border: '1px solid #cbd5e1',
                      fontSize: '13px',
                      outline: 'none',
                      boxSizing: 'border-box',
                      backgroundColor: '#ffffff'
                    }}
                  >
                    <option value="Dispatched">Dispatched</option>
                    <option value="In Transit">In Transit</option>
                    <option value="Out for Delivery">Out for Delivery</option>
                    <option value="Delivered">Delivered</option>
                  </select>
                </div>
              </div>

              {/* Notes */}
              <div>
                <label style={{ display: 'block', fontSize: '13px', fontWeight: 600, color: '#334155', marginBottom: '5px' }}>
                  Dispatch Notes (Optional)
                </label>
                <textarea
                  rows={2}
                  placeholder="Any parcel or dispatch remarks..."
                  value={dispatchNotes}
                  onChange={(e) => setDispatchNotes(e.target.value)}
                  style={{
                    width: '100%',
                    padding: '9px 12px',
                    borderRadius: '8px',
                    border: '1px solid #cbd5e1',
                    fontSize: '13px',
                    outline: 'none',
                    boxSizing: 'border-box',
                    resize: 'none'
                  }}
                />
              </div>
            </div>

            <div style={{
              padding: '14px 22px',
              backgroundColor: '#f8fafc',
              borderTop: '1px solid #f1f5f9',
              display: 'flex',
              justifyContent: 'flex-end',
              gap: '12px'
            }}>
              <button
                type="button"
                onClick={() => setShowDispatchModal(false)}
                disabled={dispatching}
                style={{
                  padding: '8px 16px',
                  backgroundColor: '#ffffff',
                  border: '1px solid #cbd5e1',
                  borderRadius: '8px',
                  fontSize: '13px',
                  fontWeight: 500,
                  color: '#475569',
                  cursor: 'pointer'
                }}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmDispatch}
                disabled={dispatching}
                style={{
                  padding: '8px 18px',
                  backgroundColor: '#16a34a',
                  color: '#ffffff',
                  border: 'none',
                  borderRadius: '8px',
                  fontSize: '13px',
                  fontWeight: 600,
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px'
                }}
              >
                {dispatching ? (
                  <>
                    <RefreshCw size={15} className="animate-spin" />
                    Recording Dispatch...
                  </>
                ) : (
                  <>
                    <Check size={16} />
                    Confirm Dispatch (Mark as Sent)
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Update Delivery Status Modal */}
      {showStatusModal && selectedOrder && (
        <div style={{
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          backgroundColor: 'rgba(15, 23, 42, 0.65)',
          backdropFilter: 'blur(3px)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 9999,
          padding: '16px'
        }}>
          <div style={{
            backgroundColor: '#ffffff',
            borderRadius: '16px',
            width: '100%',
            maxWidth: '480px',
            boxShadow: '0 20px 25px -5px rgba(0, 0, 0, 0.1)',
            overflow: 'hidden',
            border: '1px solid #e2e8f0'
          }}>
            <div style={{
              padding: '18px 22px',
              borderBottom: '1px solid #f1f5f9',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              backgroundColor: '#f8fafc'
            }}>
              <div>
                <h3 style={{ margin: 0, fontSize: '17px', fontWeight: 700, color: '#0f172a' }}>
                  Update Delivery Status & Tracking
                </h3>
                <span style={{ fontSize: '12px', color: '#64748b' }}>
                  Order #{selectedOrder.qrSticker.orderNumber}
                </span>
              </div>
              <button
                onClick={() => setShowStatusModal(false)}
                style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#94a3b8' }}
              >
                <X size={20} />
              </button>
            </div>

            <div style={{ padding: '20px', display: 'flex', flexDirection: 'column', gap: '14px' }}>
              <div>
                <label style={{ display: 'block', fontSize: '13px', fontWeight: 600, color: '#334155', marginBottom: '5px' }}>
                  Current Delivery Status:
                </label>
                <select
                  value={targetStatus}
                  onChange={(e: any) => setTargetStatus(e.target.value)}
                  style={{
                    width: '100%',
                    padding: '10px 12px',
                    borderRadius: '8px',
                    border: '1px solid #cbd5e1',
                    fontSize: '14px',
                    outline: 'none',
                    boxSizing: 'border-box',
                    backgroundColor: '#ffffff',
                    fontWeight: 600,
                    color: '#0f172a'
                  }}
                >
                  {DELIVERY_STATUSES.map(s => (
                    <option key={s} value={s}>{s}</option>
                  ))}
                </select>
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '13px', fontWeight: 600, color: '#334155', marginBottom: '5px' }}>
                  Courier Company:
                </label>
                <input
                  type="text"
                  value={courierCompany}
                  onChange={(e) => setCourierCompany(e.target.value)}
                  style={{
                    width: '100%',
                    padding: '9px 12px',
                    borderRadius: '8px',
                    border: '1px solid #cbd5e1',
                    fontSize: '13px',
                    outline: 'none',
                    boxSizing: 'border-box'
                  }}
                />
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '13px', fontWeight: 600, color: '#334155', marginBottom: '5px' }}>
                  Tracking / AWB Number:
                </label>
                <input
                  type="text"
                  value={trackingNumber}
                  onChange={(e) => {
                    setTrackingNumber(e.target.value);
                    if (!trackingUrl) setTrackingUrl(generateTrackingUrl(courierCompany, e.target.value));
                  }}
                  style={{
                    width: '100%',
                    padding: '9px 12px',
                    borderRadius: '8px',
                    border: '1px solid #cbd5e1',
                    fontSize: '13px',
                    outline: 'none',
                    boxSizing: 'border-box',
                    fontFamily: 'monospace'
                  }}
                />
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '13px', fontWeight: 600, color: '#334155', marginBottom: '5px' }}>
                  Tracking URL:
                </label>
                <input
                  type="url"
                  value={trackingUrl}
                  onChange={(e) => setTrackingUrl(e.target.value)}
                  style={{
                    width: '100%',
                    padding: '9px 12px',
                    borderRadius: '8px',
                    border: '1px solid #cbd5e1',
                    fontSize: '13px',
                    outline: 'none',
                    boxSizing: 'border-box'
                  }}
                />
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '13px', fontWeight: 600, color: '#334155', marginBottom: '5px' }}>
                  Notes / Update Reason:
                </label>
                <textarea
                  rows={2}
                  value={dispatchNotes}
                  onChange={(e) => setDispatchNotes(e.target.value)}
                  style={{
                    width: '100%',
                    padding: '9px 12px',
                    borderRadius: '8px',
                    border: '1px solid #cbd5e1',
                    fontSize: '13px',
                    outline: 'none',
                    boxSizing: 'border-box',
                    resize: 'none'
                  }}
                />
              </div>
            </div>

            <div style={{
              padding: '14px 22px',
              backgroundColor: '#f8fafc',
              borderTop: '1px solid #f1f5f9',
              display: 'flex',
              justifyContent: 'flex-end',
              gap: '12px'
            }}>
              <button
                type="button"
                onClick={() => setShowStatusModal(false)}
                disabled={dispatching}
                style={{
                  padding: '8px 16px',
                  backgroundColor: '#ffffff',
                  border: '1px solid #cbd5e1',
                  borderRadius: '8px',
                  fontSize: '13px',
                  fontWeight: 500,
                  color: '#475569',
                  cursor: 'pointer'
                }}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleUpdateStatus}
                disabled={dispatching}
                style={{
                  padding: '8px 18px',
                  backgroundColor: '#4f46e5',
                  color: '#ffffff',
                  border: 'none',
                  borderRadius: '8px',
                  fontSize: '13px',
                  fontWeight: 600,
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px'
                }}
              >
                {dispatching ? (
                  <>
                    <RefreshCw size={15} className="animate-spin" />
                    Saving...
                  </>
                ) : (
                  <>
                    <Check size={16} />
                    Update Status
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Detail Slide-over / Modal */}
      {showDetailModal && selectedOrder && (
        <div style={{
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          backgroundColor: 'rgba(15, 23, 42, 0.65)',
          backdropFilter: 'blur(3px)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 9999,
          padding: '16px'
        }}>
          <div style={{
            backgroundColor: '#ffffff',
            borderRadius: '16px',
            width: '100%',
            maxWidth: '580px',
            boxShadow: '0 20px 25px -5px rgba(0, 0, 0, 0.1)',
            overflow: 'hidden',
            border: '1px solid #e2e8f0',
            maxHeight: '85vh',
            display: 'flex',
            flexDirection: 'column'
          }}>
            <div style={{
              padding: '18px 22px',
              borderBottom: '1px solid #f1f5f9',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              backgroundColor: '#f8fafc'
            }}>
              <div>
                <h3 style={{ margin: 0, fontSize: '18px', fontWeight: 700, color: '#0f172a' }}>
                  QR Sticker Order & Courier Details
                </h3>
                <span style={{ fontSize: '12px', color: '#64748b' }}>
                  Order #{selectedOrder.qrSticker.orderNumber}
                </span>
              </div>
              <button
                onClick={() => setShowDetailModal(false)}
                style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#94a3b8' }}
              >
                <X size={20} />
              </button>
            </div>

            <div style={{ padding: '22px', overflowY: 'auto', flex: 1, display: 'flex', flexDirection: 'column', gap: '16px' }}>
              {/* Status Header */}
              <div style={{
                padding: '14px 16px',
                borderRadius: '10px',
                backgroundColor: '#f8fafc',
                border: '1px solid #e2e8f0',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center'
              }}>
                <div>
                  <div style={{ fontSize: '12px', color: '#64748b', textTransform: 'uppercase', fontWeight: 600 }}>Delivery Lifecycle State</div>
                  <div style={{ marginTop: '4px' }}>{renderStatusBadge(selectedOrder.deliveryStatus)}</div>
                </div>
                {selectedOrder.dispatchDate && (
                  <div style={{ textAlign: 'right' }}>
                    <div style={{ fontSize: '11px', color: '#64748b' }}>Dispatched Date:</div>
                    <div style={{ fontSize: '12px', fontWeight: 600, color: '#0f172a' }}>{formatDate(selectedOrder.dispatchDate)}</div>
                  </div>
                )}
              </div>

              {/* Courier Information Card */}
              <div style={{ backgroundColor: '#eff6ff', padding: '14px', borderRadius: '10px', border: '1px solid #bfdbfe' }}>
                <span style={{ fontSize: '12px', color: '#1e40af', textTransform: 'uppercase', fontWeight: 700, display: 'flex', alignItems: 'center', gap: '5px' }}>
                  <Truck size={15} /> Courier Tracking Information
                </span>
                <div style={{ marginTop: '8px', display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '13px', color: '#1e293b' }}>
                  <div><strong>Courier Company:</strong> {selectedOrder.courierCompany || 'Not Assigned'}</div>
                  <div><strong>Tracking / AWB Number:</strong> <span style={{ fontFamily: 'monospace', fontWeight: 700 }}>{selectedOrder.trackingNumber || 'N/A'}</span></div>
                  {selectedOrder.trackingUrl && (
                    <div style={{ marginTop: '4px' }}>
                      <a
                        href={selectedOrder.trackingUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '5px',
                          color: '#2563eb',
                          fontWeight: 600,
                          fontSize: '13px'
                        }}
                      >
                        <span>Open Courier Tracking Page</span>
                        <ExternalLink size={13} />
                      </a>
                    </div>
                  )}
                  {selectedOrder.dispatchedBy && (
                    <div style={{ fontSize: '11px', color: '#64748b', marginTop: '4px' }}>
                      Marked by Admin: {selectedOrder.dispatchedBy}
                    </div>
                  )}
                </div>
              </div>

              {/* Destination Address */}
              <div style={{ backgroundColor: '#f8fafc', padding: '14px', borderRadius: '10px', border: '1px solid #e2e8f0' }}>
                <span style={{ fontSize: '12px', color: '#4f46e5', textTransform: 'uppercase', fontWeight: 700, display: 'flex', alignItems: 'center', gap: '5px' }}>
                  <MapPin size={14} /> Full Delivery Address
                </span>
                <div style={{ marginTop: '6px', fontSize: '13px', color: '#1e293b', lineHeight: '1.4' }}>
                  <div><strong>Recipient:</strong> {selectedOrder.user.name} ({selectedOrder.user.phone})</div>
                  <div><strong>Address:</strong> {selectedOrder.address.fullAddress}</div>
                  <div><strong>PIN Code:</strong> <span style={{ fontFamily: 'monospace', fontWeight: 700 }}>{selectedOrder.address.pincode || selectedOrder.pincode}</span></div>
                </div>
              </div>
            </div>

            <div style={{
              padding: '14px 22px',
              backgroundColor: '#f8fafc',
              borderTop: '1px solid #f1f5f9',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center'
            }}>
              <button
                onClick={() => { setShowDetailModal(false); openStatusModal(selectedOrder); }}
                style={{
                  padding: '7px 14px',
                  backgroundColor: '#4f46e5',
                  color: '#ffffff',
                  border: 'none',
                  borderRadius: '6px',
                  fontSize: '12px',
                  fontWeight: 600,
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '4px'
                }}
              >
                <Edit size={13} /> Update Status
              </button>
              <button
                type="button"
                onClick={() => setShowDetailModal(false)}
                style={{
                  padding: '7px 16px',
                  backgroundColor: '#ffffff',
                  border: '1px solid #cbd5e1',
                  borderRadius: '6px',
                  fontSize: '13px',
                  fontWeight: 500,
                  color: '#475569',
                  cursor: 'pointer'
                }}
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Renewal Message Modal */}
      {showMessageModal && messageOrder && (
        <div style={{
          position: 'fixed',
          inset: 0,
          backgroundColor: 'rgba(15, 23, 42, 0.55)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 1000,
          padding: '16px'
        }}>
          <div style={{
            backgroundColor: '#ffffff',
            borderRadius: '14px',
            maxWidth: '520px',
            width: '100%',
            boxShadow: '0 20px 25px -5px rgba(0, 0, 0, 0.2)',
            overflow: 'hidden'
          }}>
            <div style={{
              padding: '16px 22px',
              backgroundColor: '#fffbeb',
              borderBottom: '1px solid #fde68a',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center'
            }}>
              <div>
                <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 700, color: '#92400e', display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <MessageSquare size={18} color="#d97706" />
                  Ask Renewal Customer About QR Sticker
                </h3>
                <p style={{ margin: '3px 0 0', fontSize: '12px', color: '#b45309' }}>
                  {messageOrder.user.name} · Renewing ({formatOrdinal(messageOrder.subscriptionCount || 2)} Time)
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowMessageModal(false)}
                style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#92400e' }}
              >
                <X size={18} />
              </button>
            </div>

            <div style={{ padding: '18px 22px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <div style={{ fontSize: '12px', color: '#475569', display: 'flex', gap: '16px', flexWrap: 'wrap' }}>
                <span><strong>Phone:</strong> {messageOrder.user.phone || 'N/A'}</span>
                <span><strong>Email:</strong> {messageOrder.user.email || 'N/A'}</span>
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#334155', marginBottom: '6px' }}>
                  Message to Customer
                </label>
                <textarea
                  rows={5}
                  value={messageText}
                  onChange={(e) => setMessageText(e.target.value)}
                  style={{
                    width: '100%',
                    padding: '10px 12px',
                    borderRadius: '8px',
                    border: '1px solid #cbd5e1',
                    fontSize: '13px',
                    lineHeight: '1.5',
                    fontFamily: 'inherit',
                    boxSizing: 'border-box',
                    resize: 'vertical'
                  }}
                />
              </div>

              {messageFeedback && (
                <div style={{
                  padding: '10px 12px',
                  borderRadius: '8px',
                  fontSize: '12px',
                  fontWeight: 600,
                  backgroundColor: messageFeedback.type === 'success' ? '#ecfdf5' : '#fef2f2',
                  color: messageFeedback.type === 'success' ? '#047857' : '#b91c1c',
                  border: `1px solid ${messageFeedback.type === 'success' ? '#a7f3d0' : '#fecaca'}`
                }}>
                  {messageFeedback.text}
                </div>
              )}

              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', paddingTop: '4px' }}>
                {messageOrder.user.phone && messageOrder.user.phone !== 'N/A' && (
                  <a
                    href={`https://wa.me/${messageOrder.user.phone.replace(/\D/g, '').length === 10 ? '91' + messageOrder.user.phone.replace(/\D/g, '') : messageOrder.user.phone.replace(/\D/g, '')}?text=${encodeURIComponent(messageText)}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    style={{
                      padding: '7px 12px',
                      borderRadius: '7px',
                      backgroundColor: '#ecfdf5',
                      color: '#047857',
                      border: '1px solid #a7f3d0',
                      fontSize: '12px',
                      fontWeight: 600,
                      textDecoration: 'none',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '5px'
                    }}
                  >
                    <ExternalLink size={12} /> Open in WhatsApp
                  </a>
                )}
                {messageOrder.user.email && messageOrder.user.email !== 'N/A' && (
                  <a
                    href={`mailto:${encodeURIComponent(messageOrder.user.email)}?subject=${encodeURIComponent('GetNotifye Subscription Renewal - Physical QR Sticker')}&body=${encodeURIComponent(messageText)}`}
                    style={{
                      padding: '7px 12px',
                      borderRadius: '7px',
                      backgroundColor: '#f8fafc',
                      color: '#334155',
                      border: '1px solid #cbd5e1',
                      fontSize: '12px',
                      fontWeight: 600,
                      textDecoration: 'none',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '5px'
                    }}
                  >
                    <Mail size={12} /> Open Email
                  </a>
                )}
              </div>
            </div>

            <div style={{
              padding: '14px 22px',
              backgroundColor: '#f8fafc',
              borderTop: '1px solid #e2e8f0',
              display: 'flex',
              justifyContent: 'flex-end',
              gap: '10px'
            }}>
              <button
                type="button"
                onClick={() => setShowMessageModal(false)}
                style={{
                  padding: '8px 16px',
                  backgroundColor: '#ffffff',
                  border: '1px solid #cbd5e1',
                  borderRadius: '8px',
                  fontSize: '13px',
                  fontWeight: 500,
                  color: '#475569',
                  cursor: 'pointer'
                }}
              >
                Close
              </button>
              <button
                type="button"
                onClick={handleSendRenewalMessage}
                disabled={sendingMessage || !messageText.trim()}
                style={{
                  padding: '8px 16px',
                  backgroundColor: '#4f46e5',
                  color: '#ffffff',
                  border: 'none',
                  borderRadius: '8px',
                  fontSize: '13px',
                  fontWeight: 600,
                  cursor: sendingMessage ? 'not-allowed' : 'pointer',
                  opacity: sendingMessage ? 0.7 : 1,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px'
                }}
              >
                <Send size={13} />
                {sendingMessage ? 'Sending...' : 'Send In-App Message'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
