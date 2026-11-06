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
  FileText
} from 'lucide-react';

const API_BASE = import.meta.env.VITE_API_URL || 'https://notifyme-api-px9n.onrender.com/api';

export interface PhysicalOrder {
  id: string;
  orderNumber: string;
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
    city: string;
    district: string;
    state: string;
    country: string;
    pincode: string;
    fullAddress: string;
  };
  qrSticker: {
    orderNumber: string;
    tagId?: string;
    tagName?: string;
  };
  deliveryStatus: {
    status: 'pending' | 'dispatched';
    isSent: boolean;
    label: 'Not Sent' | 'Sent';
    dispatchedAt?: string;
    dispatchedBy?: string;
    trackingNumber?: string;
    courierPartner?: string;
    notes?: string;
  };
}

export default function PhysicalOrdersTab() {
  const [orders, setOrders] = useState<PhysicalOrder[]>([]);
  const [loading, setLoading] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'not_sent' | 'sent'>('all');
  const [selectedOrder, setSelectedOrder] = useState<PhysicalOrder | null>(null);
  const [showDispatchModal, setShowDispatchModal] = useState(false);
  const [showDetailModal, setShowDetailModal] = useState(false);

  // Dispatch form state
  const [courierPartner, setCourierPartner] = useState('');
  const [trackingNumber, setTrackingNumber] = useState('');
  const [dispatchNotes, setDispatchNotes] = useState('');
  const [dispatching, setDispatching] = useState(false);

  const fetchOrders = async () => {
    setLoading(true);
    try {
      const res = await axios.get(`${API_BASE}/admin/physical-sticker-orders`, {
        params: {
          search: searchQuery || undefined,
          status: statusFilter !== 'all' ? statusFilter : undefined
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

  useEffect(() => {
    fetchOrders();
  }, [statusFilter]);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    fetchOrders();
  };

  const openDispatchModal = (order: PhysicalOrder) => {
    setSelectedOrder(order);
    setCourierPartner(order.deliveryStatus?.courierPartner || 'India Post');
    setTrackingNumber(order.deliveryStatus?.trackingNumber || '');
    setDispatchNotes(order.deliveryStatus?.notes || '');
    setShowDispatchModal(true);
  };

  const handleConfirmDispatch = async () => {
    if (!selectedOrder) return;
    setDispatching(true);
    try {
      const res = await axios.post(`${API_BASE}/admin/physical-sticker-orders/${selectedOrder.id}/dispatch`, {
        courierPartner,
        trackingNumber,
        notes: dispatchNotes
      });
      if (res.data?.success) {
        setShowDispatchModal(false);
        setSelectedOrder(null);
        await fetchOrders();
      } else {
        alert(res.data?.error || 'Failed to mark order as sent');
      }
    } catch (err: any) {
      console.error('Dispatch error:', err);
      alert(err.response?.data?.error || err.message || 'Error marking order as sent');
    } finally {
      setDispatching(false);
    }
  };

  const handleRevertDispatch = async (orderId: string) => {
    if (!window.confirm('Are you sure you want to revert this order back to "Not Sent"?')) {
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

  // Metrics
  const totalOrders = orders.length;
  const pendingOrders = useMemo(() => orders.filter(o => !o.deliveryStatus.isSent).length, [orders]);
  const sentOrders = useMemo(() => orders.filter(o => o.deliveryStatus.isSent).length, [orders]);

  const formatDate = (dateStr?: string) => {
    if (!dateStr) return 'N/A';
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

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '24px', width: '100%' }}>
      {/* Header and Summary Cards */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '16px' }}>
        <div>
          <h2 style={{ fontSize: '24px', fontWeight: 700, color: '#0f172a', margin: 0, display: 'flex', alignItems: 'center', gap: '10px' }}>
            <Package size={28} color="#4f46e5" />
            Physical QR Sticker Orders
          </h2>
          <p style={{ margin: '4px 0 0 0', color: '#64748b', fontSize: '14px' }}>
            Dispatch tracking and delivery fulfillment for eligible physical QR sticker subscriptions.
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
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '16px' }}>
        <div style={{ backgroundColor: '#ffffff', borderRadius: '12px', padding: '20px', border: '1px solid #e2e8f0', boxShadow: '0 1px 3px rgba(0,0,0,0.05)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontSize: '13px', fontWeight: 600, color: '#64748b', textTransform: 'uppercase' }}>Total Physical Orders</span>
            <div style={{ width: '40px', height: '40px', borderRadius: '10px', backgroundColor: '#eef2ff', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <Package size={22} color="#4f46e5" />
            </div>
          </div>
          <div style={{ fontSize: '28px', fontWeight: 700, color: '#0f172a', marginTop: '12px' }}>{totalOrders}</div>
          <div style={{ fontSize: '12px', color: '#64748b', marginTop: '4px' }}>Verified active physical subscriptions</div>
        </div>

        <div style={{ backgroundColor: '#ffffff', borderRadius: '12px', padding: '20px', border: '1px solid #fed7aa', boxShadow: '0 1px 3px rgba(0,0,0,0.05)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontSize: '13px', fontWeight: 600, color: '#c2410c', textTransform: 'uppercase' }}>Not Sent (Pending)</span>
            <div style={{ width: '40px', height: '40px', borderRadius: '10px', backgroundColor: '#ffedd5', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <Clock size={22} color="#ea580c" />
            </div>
          </div>
          <div style={{ fontSize: '28px', fontWeight: 700, color: '#ea580c', marginTop: '12px' }}>{pendingOrders}</div>
          <div style={{ fontSize: '12px', color: '#c2410c', marginTop: '4px' }}>Requires packing and dispatch</div>
        </div>

        <div style={{ backgroundColor: '#ffffff', borderRadius: '12px', padding: '20px', border: '1px solid #bbf7d0', boxShadow: '0 1px 3px rgba(0,0,0,0.05)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontSize: '13px', fontWeight: 600, color: '#15803d', textTransform: 'uppercase' }}>Sent (Dispatched)</span>
            <div style={{ width: '40px', height: '40px', borderRadius: '10px', backgroundColor: '#dcfce7', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <Truck size={22} color="#16a34a" />
            </div>
          </div>
          <div style={{ fontSize: '28px', fontWeight: 700, color: '#16a34a', marginTop: '12px' }}>{sentOrders}</div>
          <div style={{ fontSize: '12px', color: '#15803d', marginTop: '4px' }}>Dispatched to customer address</div>
        </div>
      </div>

      {/* Filter and Search Bar */}
      <div style={{ backgroundColor: '#ffffff', borderRadius: '12px', padding: '16px', border: '1px solid #e2e8f0', display: 'flex', flexWrap: 'wrap', gap: '12px', alignItems: 'center', justifyContent: 'space-between' }}>
        <form onSubmit={handleSearchSubmit} style={{ display: 'flex', flex: 1, minWidth: '280px', gap: '8px' }}>
          <div style={{ position: 'relative', flex: 1 }}>
            <Search size={18} style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)', color: '#94a3b8' }} />
            <input
              type="text"
              placeholder="Search by customer name, phone, email, pincode, or order ID..."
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
          <span style={{ fontSize: '13px', color: '#64748b', fontWeight: 500 }}>Filter Status:</span>
          <select
            value={statusFilter}
            onChange={(e: any) => setStatusFilter(e.target.value)}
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
            <option value="all">All Orders</option>
            <option value="not_sent">⏳ Not Sent (Pending)</option>
            <option value="sent">✅ Sent (Dispatched)</option>
          </select>
        </div>
      </div>

      {/* Main Table */}
      <div style={{ backgroundColor: '#ffffff', borderRadius: '12px', border: '1px solid #e2e8f0', overflow: 'hidden', boxShadow: '0 1px 3px rgba(0,0,0,0.05)' }}>
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', minWidth: '1050px' }}>
            <thead>
              <tr style={{ backgroundColor: '#f8fafc', borderBottom: '1px solid #e2e8f0' }}>
                <th style={{ padding: '14px 16px', fontSize: '12px', fontWeight: 600, color: '#475569', textTransform: 'uppercase', letterSpacing: '0.05em' }}>User</th>
                <th style={{ padding: '14px 16px', fontSize: '12px', fontWeight: 600, color: '#475569', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Phone</th>
                <th style={{ padding: '14px 16px', fontSize: '12px', fontWeight: 600, color: '#475569', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Email</th>
                <th style={{ padding: '14px 16px', fontSize: '12px', fontWeight: 600, color: '#475569', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Subscription</th>
                <th style={{ padding: '14px 16px', fontSize: '12px', fontWeight: 600, color: '#475569', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Payment</th>
                <th style={{ padding: '14px 16px', fontSize: '12px', fontWeight: 600, color: '#475569', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Purchase Date</th>
                <th style={{ padding: '14px 16px', fontSize: '12px', fontWeight: 600, color: '#475569', textTransform: 'uppercase', letterSpacing: '0.05em', minWidth: '220px' }}>Address</th>
                <th style={{ padding: '14px 16px', fontSize: '12px', fontWeight: 600, color: '#475569', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Pincode</th>
                <th style={{ padding: '14px 16px', fontSize: '12px', fontWeight: 600, color: '#475569', textTransform: 'uppercase', letterSpacing: '0.05em' }}>QR Sticker</th>
                <th style={{ padding: '14px 16px', fontSize: '12px', fontWeight: 600, color: '#475569', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Delivery Status</th>
                <th style={{ padding: '14px 16px', fontSize: '12px', fontWeight: 600, color: '#475569', textTransform: 'uppercase', letterSpacing: '0.05em', textAlign: 'center' }}>Action</th>
              </tr>
            </thead>
            <tbody>
              {loading && orders.length === 0 ? (
                <tr>
                  <td colSpan={11} style={{ textAlign: 'center', padding: '48px 16px', color: '#64748b' }}>
                    <RefreshCw size={24} className="animate-spin" style={{ margin: '0 auto 12px', display: 'block', color: '#4f46e5' }} />
                    Loading physical QR sticker orders...
                  </td>
                </tr>
              ) : orders.length === 0 ? (
                <tr>
                  <td colSpan={11} style={{ textAlign: 'center', padding: '48px 16px', color: '#64748b' }}>
                    <Package size={36} color="#94a3b8" style={{ margin: '0 auto 12px', display: 'block' }} />
                    No physical QR sticker orders found matching the criteria.
                  </td>
                </tr>
              ) : (
                orders.map((order) => {
                  const isSent = order.deliveryStatus.isSent;

                  return (
                    <tr
                      key={order.id}
                      style={{
                        borderBottom: '1px solid #f1f5f9',
                        transition: 'background-color 0.15s',
                        backgroundColor: '#ffffff'
                      }}
                      onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = '#f8fafc')}
                      onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = '#ffffff')}
                    >
                      {/* User */}
                      <td style={{ padding: '14px 16px' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                          <div style={{
                            width: '34px',
                            height: '34px',
                            borderRadius: '50%',
                            backgroundColor: '#e0e7ff',
                            color: '#4338ca',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            fontWeight: 600,
                            fontSize: '13px'
                          }}>
                            {order.user.name?.charAt(0)?.toUpperCase() || 'U'}
                          </div>
                          <div>
                            <div style={{ fontWeight: 600, color: '#0f172a', fontSize: '14px' }}>
                              {order.user.name}
                            </div>
                            <span style={{ fontSize: '11px', color: '#64748b', cursor: 'pointer' }} onClick={() => { setSelectedOrder(order); setShowDetailModal(true); }}>
                              View Order Details
                            </span>
                          </div>
                        </div>
                      </td>

                      {/* Phone */}
                      <td style={{ padding: '14px 16px', fontSize: '13px', color: '#334155', whiteSpace: 'nowrap' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                          <Phone size={13} color="#64748b" />
                          <span>{order.user.phone || 'N/A'}</span>
                        </div>
                      </td>

                      {/* Email */}
                      <td style={{ padding: '14px 16px', fontSize: '13px', color: '#334155' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                          <Mail size={13} color="#64748b" />
                          <span style={{ maxWidth: '160px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={order.user.email}>
                            {order.user.email}
                          </span>
                        </div>
                      </td>

                      {/* Subscription */}
                      <td style={{ padding: '14px 16px' }}>
                        <span style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '4px',
                          padding: '3px 8px',
                          borderRadius: '6px',
                          backgroundColor: '#f5f3ff',
                          color: '#6d28d9',
                          fontWeight: 600,
                          fontSize: '12px',
                          border: '1px solid #ddd6fe'
                        }}>
                          {order.subscription.name}
                        </span>
                        <div style={{ fontSize: '11px', color: '#64748b', marginTop: '2px' }}>
                          ₹{order.subscription.price} / {order.subscription.billingPeriod}
                        </div>
                      </td>

                      {/* Payment */}
                      <td style={{ padding: '14px 16px' }}>
                        <span style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '4px',
                          padding: '3px 8px',
                          borderRadius: '6px',
                          backgroundColor: '#ecfdf5',
                          color: '#047857',
                          fontWeight: 600,
                          fontSize: '12px',
                          border: '1px solid #a7f3d0'
                        }}>
                          <CheckCircle2 size={12} color="#059669" />
                          {order.payment.status.toUpperCase()}
                        </span>
                      </td>

                      {/* Purchase Date */}
                      <td style={{ padding: '14px 16px', fontSize: '12px', color: '#475569', whiteSpace: 'nowrap' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '5px' }}>
                          <Calendar size={13} color="#94a3b8" />
                          <span>{formatDate(order.purchaseDate)}</span>
                        </div>
                      </td>

                      {/* Address */}
                      <td style={{ padding: '14px 16px', fontSize: '13px', color: '#334155', maxWidth: '260px' }}>
                        <div style={{ display: 'flex', alignItems: 'flex-start', gap: '6px' }}>
                          <MapPin size={15} color="#4f46e5" style={{ flexShrink: 0, marginTop: '2px' }} />
                          <span style={{ lineHeight: '1.4', fontSize: '12px' }}>
                            {order.address.fullAddress || `${order.address.houseFlatBuilding}, ${order.address.streetLocality}, ${order.address.city}, ${order.address.state}`}
                          </span>
                        </div>
                      </td>

                      {/* Pincode */}
                      <td style={{ padding: '14px 16px' }}>
                        <span style={{
                          display: 'inline-block',
                          padding: '3px 7px',
                          borderRadius: '4px',
                          backgroundColor: '#f1f5f9',
                          color: '#334155',
                          fontWeight: 600,
                          fontSize: '12px',
                          fontFamily: 'monospace'
                        }}>
                          {order.address.pincode}
                        </span>
                      </td>

                      {/* QR Sticker */}
                      <td style={{ padding: '14px 16px' }}>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                          <span style={{
                            fontSize: '12px',
                            fontWeight: 600,
                            color: '#1e293b',
                            fontFamily: 'monospace'
                          }}>
                            {order.qrSticker.orderNumber}
                          </span>
                          {order.qrSticker.tagId && (
                            <span style={{ fontSize: '11px', color: '#4f46e5', display: 'flex', alignItems: 'center', gap: '3px' }}>
                              <QrCode size={11} /> {order.qrSticker.tagId}
                            </span>
                          )}
                        </div>
                      </td>

                      {/* Delivery Status */}
                      <td style={{ padding: '14px 16px', whiteSpace: 'nowrap' }}>
                        {isSent ? (
                          <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                            <span style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '5px',
                              padding: '4px 9px',
                              borderRadius: '6px',
                              backgroundColor: '#dcfce7',
                              color: '#15803d',
                              fontWeight: 600,
                              fontSize: '12px',
                              border: '1px solid #86efac'
                            }}>
                              <CheckCircle2 size={13} color="#16a34a" />
                              Sent
                            </span>
                            {order.deliveryStatus.dispatchedAt && (
                              <span style={{ fontSize: '10px', color: '#64748b' }}>
                                {formatDate(order.deliveryStatus.dispatchedAt)}
                              </span>
                            )}
                            {order.deliveryStatus.dispatchedBy && (
                              <span style={{ fontSize: '10px', color: '#475569', fontWeight: 500 }}>
                                By: {order.deliveryStatus.dispatchedBy}
                              </span>
                            )}
                          </div>
                        ) : (
                          <span style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '5px',
                            padding: '4px 9px',
                            borderRadius: '6px',
                            backgroundColor: '#ffedd5',
                            color: '#c2410c',
                            fontWeight: 600,
                            fontSize: '12px',
                            border: '1px solid #fdba74'
                          }}>
                            <Clock size={13} color="#ea580c" />
                            Not Sent
                          </span>
                        )}
                      </td>

                      {/* Action */}
                      <td style={{ padding: '14px 16px', textAlign: 'center' }}>
                        {!isSent ? (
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
                              gap: '5px',
                              boxShadow: '0 1px 2px rgba(0,0,0,0.08)'
                            }}
                          >
                            <Check size={14} />
                            Mark as Sent
                          </button>
                        ) : (
                          <div style={{ display: 'inline-flex', gap: '6px', alignItems: 'center' }}>
                            <button
                              onClick={() => { setSelectedOrder(order); setShowDetailModal(true); }}
                              style={{
                                padding: '5px 10px',
                                backgroundColor: '#f1f5f9',
                                color: '#334155',
                                border: '1px solid #cbd5e1',
                                borderRadius: '6px',
                                fontSize: '11px',
                                fontWeight: 500,
                                cursor: 'pointer'
                              }}
                            >
                              View Info
                            </button>
                            <button
                              onClick={() => handleRevertDispatch(order.id)}
                              title="Revert back to Not Sent"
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

      {/* Dispatch Modal ("Mark as Sent") */}
      {showDispatchModal && selectedOrder && (
        <div style={{
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          backgroundColor: 'rgba(15, 23, 42, 0.6)',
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
            maxWidth: '520px',
            boxShadow: '0 20px 25px -5px rgba(0, 0, 0, 0.1), 0 8px 10px -6px rgba(0, 0, 0, 0.1)',
            overflow: 'hidden',
            border: '1px solid #e2e8f0'
          }}>
            <div style={{
              padding: '20px 24px',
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
                    Confirm QR Sticker Dispatch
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

            <div style={{ padding: '24px', display: 'flex', flexDirection: 'column', gap: '16px' }}>
              {/* Customer Delivery Summary */}
              <div style={{ backgroundColor: '#f8fafc', padding: '14px', borderRadius: '10px', border: '1px solid #e2e8f0' }}>
                <div style={{ fontSize: '13px', fontWeight: 600, color: '#0f172a', marginBottom: '6px' }}>
                  Customer Delivery Destination
                </div>
                <div style={{ fontSize: '13px', color: '#334155', fontWeight: 500 }}>
                  {selectedOrder.user.name} ({selectedOrder.user.phone})
                </div>
                <div style={{ fontSize: '12px', color: '#64748b', marginTop: '4px', lineHeight: '1.4' }}>
                  {selectedOrder.address.fullAddress}
                </div>
                <div style={{ fontSize: '12px', color: '#4f46e5', fontWeight: 600, marginTop: '4px' }}>
                  PIN: {selectedOrder.address.pincode}
                </div>
              </div>

              {/* Courier Partner */}
              <div>
                <label style={{ display: 'block', fontSize: '13px', fontWeight: 600, color: '#334155', marginBottom: '6px' }}>
                  Courier / Delivery Partner
                </label>
                <select
                  value={courierPartner}
                  onChange={(e) => setCourierPartner(e.target.value)}
                  style={{
                    width: '100%',
                    padding: '10px 12px',
                    borderRadius: '8px',
                    border: '1px solid #cbd5e1',
                    fontSize: '14px',
                    outline: 'none',
                    boxSizing: 'border-box'
                  }}
                >
                  <option value="India Post Speed Post">India Post Speed Post</option>
                  <option value="Delhivery">Delhivery</option>
                  <option value="Blue Dart">Blue Dart</option>
                  <option value="DTDC">DTDC</option>
                  <option value="Shadowfax">Shadowfax</option>
                  <option value="Direct Admin Hand Delivery">Direct Admin Hand Delivery</option>
                  <option value="Other Courier">Other Courier</option>
                </select>
              </div>

              {/* Tracking / AWB Number */}
              <div>
                <label style={{ display: 'block', fontSize: '13px', fontWeight: 600, color: '#334155', marginBottom: '6px' }}>
                  Tracking / Consignment Number (Optional)
                </label>
                <input
                  type="text"
                  placeholder="e.g. ED123456789IN or AWB987654321"
                  value={trackingNumber}
                  onChange={(e) => setTrackingNumber(e.target.value)}
                  style={{
                    width: '100%',
                    padding: '10px 12px',
                    borderRadius: '8px',
                    border: '1px solid #cbd5e1',
                    fontSize: '14px',
                    outline: 'none',
                    boxSizing: 'border-box'
                  }}
                />
              </div>

              {/* Notes */}
              <div>
                <label style={{ display: 'block', fontSize: '13px', fontWeight: 600, color: '#334155', marginBottom: '6px' }}>
                  Dispatch Notes / Remarks (Optional)
                </label>
                <textarea
                  rows={2}
                  placeholder="Any special packing or dispatch notes..."
                  value={dispatchNotes}
                  onChange={(e) => setDispatchNotes(e.target.value)}
                  style={{
                    width: '100%',
                    padding: '10px 12px',
                    borderRadius: '8px',
                    border: '1px solid #cbd5e1',
                    fontSize: '13px',
                    outline: 'none',
                    boxSizing: 'border-box',
                    resize: 'none'
                  }}
                />
              </div>

              <div style={{ backgroundColor: '#eff6ff', padding: '12px', borderRadius: '8px', border: '1px solid #bfdbfe', fontSize: '12px', color: '#1e40af', lineHeight: '1.4' }}>
                ℹ️ Clicking "Mark as Sent" records your admin credentials, permanently updates the database with a dispatch timestamp, and notifies the customer that their physical sticker is in transit.
              </div>
            </div>

            <div style={{
              padding: '16px 24px',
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
                  padding: '9px 16px',
                  backgroundColor: '#ffffff',
                  border: '1px solid #cbd5e1',
                  borderRadius: '8px',
                  fontSize: '14px',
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
                  padding: '9px 20px',
                  backgroundColor: '#16a34a',
                  color: '#ffffff',
                  border: 'none',
                  borderRadius: '8px',
                  fontSize: '14px',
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

      {/* Detail Slide-over / Modal */}
      {showDetailModal && selectedOrder && (
        <div style={{
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          backgroundColor: 'rgba(15, 23, 42, 0.6)',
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
            border: '1px solid #e2e8f0'
          }}>
            <div style={{
              padding: '20px 24px',
              borderBottom: '1px solid #f1f5f9',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              backgroundColor: '#f8fafc'
            }}>
              <div>
                <h3 style={{ margin: 0, fontSize: '18px', fontWeight: 700, color: '#0f172a' }}>
                  Physical QR Sticker Order Details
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

            <div style={{ padding: '24px', display: 'flex', flexDirection: 'column', gap: '18px', maxHeight: '70vh', overflowY: 'auto' }}>
              {/* Delivery Status Banner */}
              <div style={{
                padding: '14px 18px',
                borderRadius: '10px',
                backgroundColor: selectedOrder.deliveryStatus.isSent ? '#f0fdf4' : '#fff7ed',
                border: `1px solid ${selectedOrder.deliveryStatus.isSent ? '#bbf7d0' : '#fed7aa'}`,
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center'
              }}>
                <div>
                  <div style={{ fontSize: '14px', fontWeight: 700, color: selectedOrder.deliveryStatus.isSent ? '#166534' : '#9a3412' }}>
                    Status: {selectedOrder.deliveryStatus.label}
                  </div>
                  {selectedOrder.deliveryStatus.dispatchedAt && (
                    <div style={{ fontSize: '12px', color: '#166534', marginTop: '3px' }}>
                      Dispatched on: {formatDate(selectedOrder.deliveryStatus.dispatchedAt)}
                    </div>
                  )}
                  {selectedOrder.deliveryStatus.dispatchedBy && (
                    <div style={{ fontSize: '12px', color: '#166534' }}>
                      Dispatched by: {selectedOrder.deliveryStatus.dispatchedBy}
                    </div>
                  )}
                </div>
                {selectedOrder.deliveryStatus.isSent ? (
                  <CheckCircle2 size={28} color="#16a34a" />
                ) : (
                  <Clock size={28} color="#ea580c" />
                )}
              </div>

              {/* Customer & Address Details */}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '14px' }}>
                <div style={{ backgroundColor: '#f8fafc', padding: '12px', borderRadius: '8px', border: '1px solid #e2e8f0' }}>
                  <span style={{ fontSize: '11px', color: '#64748b', textTransform: 'uppercase', fontWeight: 600 }}>Customer Name</span>
                  <div style={{ fontSize: '14px', fontWeight: 600, color: '#0f172a', marginTop: '2px' }}>{selectedOrder.user.name}</div>
                </div>
                <div style={{ backgroundColor: '#f8fafc', padding: '12px', borderRadius: '8px', border: '1px solid #e2e8f0' }}>
                  <span style={{ fontSize: '11px', color: '#64748b', textTransform: 'uppercase', fontWeight: 600 }}>Phone Number</span>
                  <div style={{ fontSize: '14px', fontWeight: 600, color: '#0f172a', marginTop: '2px' }}>{selectedOrder.user.phone}</div>
                </div>
                <div style={{ backgroundColor: '#f8fafc', padding: '12px', borderRadius: '8px', border: '1px solid #e2e8f0', gridColumn: 'span 2' }}>
                  <span style={{ fontSize: '11px', color: '#64748b', textTransform: 'uppercase', fontWeight: 600 }}>Email Address</span>
                  <div style={{ fontSize: '14px', fontWeight: 500, color: '#0f172a', marginTop: '2px' }}>{selectedOrder.user.email}</div>
                </div>
              </div>

              {/* Complete Delivery Address */}
              <div style={{ backgroundColor: '#f8fafc', padding: '14px', borderRadius: '10px', border: '1px solid #e2e8f0' }}>
                <span style={{ fontSize: '12px', color: '#4f46e5', textTransform: 'uppercase', fontWeight: 700, display: 'flex', alignItems: 'center', gap: '5px' }}>
                  <MapPin size={14} /> Complete Delivery Address
                </span>
                <div style={{ marginTop: '8px', display: 'flex', flexDirection: 'column', gap: '4px', fontSize: '13px', color: '#1e293b' }}>
                  <div><strong>House / Flat / Building:</strong> {selectedOrder.address.houseFlatBuilding || 'N/A'}</div>
                  <div><strong>Street / Locality:</strong> {selectedOrder.address.streetLocality || 'N/A'}</div>
                  <div><strong>City / Town:</strong> {selectedOrder.address.city || 'N/A'}</div>
                  <div><strong>District:</strong> {selectedOrder.address.district || 'N/A'}</div>
                  <div><strong>State:</strong> {selectedOrder.address.state || 'N/A'}</div>
                  <div><strong>Country:</strong> {selectedOrder.address.country || 'India'}</div>
                  <div><strong>PIN Code:</strong> <span style={{ fontFamily: 'monospace', fontWeight: 700, backgroundColor: '#e2e8f0', padding: '2px 6px', borderRadius: '4px' }}>{selectedOrder.address.pincode}</span></div>
                </div>
              </div>

              {/* Subscription & Payment */}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '14px' }}>
                <div style={{ backgroundColor: '#f8fafc', padding: '12px', borderRadius: '8px', border: '1px solid #e2e8f0' }}>
                  <span style={{ fontSize: '11px', color: '#64748b', textTransform: 'uppercase', fontWeight: 600 }}>Plan</span>
                  <div style={{ fontSize: '13px', fontWeight: 600, color: '#6d28d9', marginTop: '2px' }}>{selectedOrder.subscription.name}</div>
                  <div style={{ fontSize: '11px', color: '#64748b' }}>₹{selectedOrder.subscription.price} / {selectedOrder.subscription.billingPeriod}</div>
                </div>
                <div style={{ backgroundColor: '#f8fafc', padding: '12px', borderRadius: '8px', border: '1px solid #e2e8f0' }}>
                  <span style={{ fontSize: '11px', color: '#64748b', textTransform: 'uppercase', fontWeight: 600 }}>Payment</span>
                  <div style={{ fontSize: '13px', fontWeight: 600, color: '#047857', marginTop: '2px' }}>{selectedOrder.payment.status.toUpperCase()}</div>
                  <div style={{ fontSize: '11px', color: '#64748b' }}>{selectedOrder.payment.method}</div>
                </div>
              </div>

              {/* Tracking Details if Sent */}
              {selectedOrder.deliveryStatus.isSent && (
                <div style={{ backgroundColor: '#f8fafc', padding: '14px', borderRadius: '10px', border: '1px solid #e2e8f0' }}>
                  <span style={{ fontSize: '12px', color: '#16a34a', textTransform: 'uppercase', fontWeight: 700, display: 'flex', alignItems: 'center', gap: '5px' }}>
                    <Truck size={14} /> Dispatch & Tracking Information
                  </span>
                  <div style={{ marginTop: '8px', fontSize: '13px', color: '#1e293b', display: 'flex', flexDirection: 'column', gap: '4px' }}>
                    <div><strong>Courier:</strong> {selectedOrder.deliveryStatus.courierPartner || 'India Post'}</div>
                    {selectedOrder.deliveryStatus.trackingNumber && (
                      <div><strong>Tracking / AWB:</strong> <span style={{ fontFamily: 'monospace', fontWeight: 700 }}>{selectedOrder.deliveryStatus.trackingNumber}</span></div>
                    )}
                    {selectedOrder.deliveryStatus.notes && (
                      <div><strong>Notes:</strong> {selectedOrder.deliveryStatus.notes}</div>
                    )}
                  </div>
                </div>
              )}
            </div>

            <div style={{
              padding: '16px 24px',
              backgroundColor: '#f8fafc',
              borderTop: '1px solid #f1f5f9',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center'
            }}>
              {!selectedOrder.deliveryStatus.isSent ? (
                <button
                  onClick={() => { setShowDetailModal(false); openDispatchModal(selectedOrder); }}
                  style={{
                    padding: '8px 16px',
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
                  <Check size={16} /> Mark as Sent
                </button>
              ) : (
                <div />
              )}
              <button
                type="button"
                onClick={() => setShowDetailModal(false)}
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
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
