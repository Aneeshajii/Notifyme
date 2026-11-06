import React, { useState, useEffect } from 'react';
import axios from 'axios';
import {
  Package,
  Truck,
  ExternalLink,
  MapPin,
  Calendar,
  Clock,
  CheckCircle2,
  AlertCircle,
  RefreshCw,
  Copy,
  Check,
  Navigation
} from 'lucide-react';

const API_BASE = import.meta.env.VITE_API_URL || 'https://notifyme-api-px9n.onrender.com/api';

export interface StickerOrderData {
  id: string;
  orderNumber: string;
  subscriptionPlan: string;
  orderDate: string;
  deliveryAddress: string;
  deliveryStatus: string;
  courierCompany: string;
  trackingNumber: string;
  trackingUrl: string;
  dispatchDate?: string;
  deliveredAt?: string;
  isUntracked: boolean;
  notes?: string;
}

interface MyStickerOrderCardProps {
  onEditAddress?: () => void;
}

export const MyStickerOrderCard: React.FC<MyStickerOrderCardProps> = ({ onEditAddress }) => {
  const [order, setOrder] = useState<StickerOrderData | null>(null);
  const [hasPhysicalSub, setHasPhysicalSub] = useState(false);
  const [loading, setLoading] = useState(true);
  const [copied, setCopied] = useState(false);

  const fetchOrder = async () => {
    setLoading(true);
    try {
      const token = localStorage.getItem('userToken');
      const headers = token ? { Authorization: `Bearer ${token}` } : {};
      const res = await axios.get(`${API_BASE}/subscriptions/my-sticker-order`, { headers });

      if (res.data) {
        setHasPhysicalSub(Boolean(res.data.hasPhysicalSubscription));
        if (res.data.hasOrder && res.data.order) {
          setOrder(res.data.order);
        } else {
          setOrder(null);
        }
      }
    } catch (err: any) {
      console.warn('Failed to fetch physical sticker order:', err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchOrder();
  }, []);

  const handleCopyAWB = (awb: string) => {
    if (!awb) return;
    navigator.clipboard.writeText(awb);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const formatDate = (dateStr?: string) => {
    if (!dateStr) return 'Pending dispatch';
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
    let bgColor = '#f8fafc';
    let textColor = '#475569';
    let borderColor = '#cbd5e1';
    let icon = <Clock size={14} />;

    switch (s) {
      case 'Address Pending':
        bgColor = '#fef2f2';
        textColor = '#dc2626';
        borderColor = '#fecaca';
        icon = <AlertCircle size={14} color="#dc2626" />;
        break;
      case 'Order Processing':
        bgColor = '#fff7ed';
        textColor = '#c2410c';
        borderColor = '#fdba74';
        icon = <Clock size={14} color="#ea580c" />;
        break;
      case 'Ready for Dispatch':
        bgColor = '#fef9c3';
        textColor = '#a16207';
        borderColor = '#fde047';
        icon = <Package size={14} color="#ca8a04" />;
        break;
      case 'Dispatched':
        bgColor = '#e0e7ff';
        textColor = '#4338ca';
        borderColor = '#a5b4fc';
        icon = <Truck size={14} color="#4f46e5" />;
        break;
      case 'In Transit':
        bgColor = '#f0fdfa';
        textColor = '#0f766e';
        borderColor = '#99f6e4';
        icon = <Navigation size={14} color="#0d9488" />;
        break;
      case 'Out for Delivery':
        bgColor = '#fdf4ff';
        textColor = '#86198f';
        borderColor = '#f0abfc';
        icon = <Truck size={14} color="#a21caf" />;
        break;
      case 'Delivered':
        bgColor = '#ecfdf5';
        textColor = '#047857';
        borderColor = '#6ee7b7';
        icon = <CheckCircle2 size={14} color="#059669" />;
        break;
      default:
        break;
    }

    return (
      <span style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: '6px',
        padding: '5px 12px',
        borderRadius: '20px',
        backgroundColor: bgColor,
        color: textColor,
        fontWeight: 700,
        fontSize: '13px',
        border: `1px solid ${borderColor}`
      }}>
        {icon}
        {s}
      </span>
    );
  };

  // If user does not have a physical subscription and no order, hide cleanly
  if (!loading && !hasPhysicalSub && !order) {
    return null;
  }

  return (
    <div style={{
      marginBottom: '40px',
      padding: '24px',
      background: '#ffffff',
      borderRadius: '16px',
      border: '1px solid #e2e8f0',
      boxShadow: '0 4px 6px -1px rgba(0, 0, 0, 0.05)'
    }}>
      {/* Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px', marginBottom: '20px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
          <div style={{
            width: '44px',
            height: '44px',
            borderRadius: '12px',
            backgroundColor: '#eef2ff',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center'
          }}>
            <Truck size={24} color="#4f46e5" />
          </div>
          <div>
            <h2 style={{ fontSize: '20px', fontWeight: 800, color: '#0f172a', margin: 0, display: 'flex', alignItems: 'center', gap: '8px' }}>
              My QR Sticker Order
            </h2>
            <span style={{ fontSize: '13px', color: '#64748b' }}>
              {order ? `Order #${order.orderNumber}` : 'Physical sticker delivery tracking'}
            </span>
          </div>
        </div>

        <button
          onClick={fetchOrder}
          disabled={loading}
          style={{
            background: 'none',
            border: '1px solid #e2e8f0',
            borderRadius: '8px',
            padding: '6px 12px',
            cursor: 'pointer',
            fontSize: '12px',
            color: '#64748b',
            display: 'flex',
            alignItems: 'center',
            gap: '6px'
          }}
        >
          <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
          Refresh
        </button>
      </div>

      {loading ? (
        <div style={{ textAlign: 'center', padding: '32px 0', color: '#64748b' }}>
          <RefreshCw size={24} className="animate-spin" style={{ margin: '0 auto 10px', display: 'block', color: '#4f46e5' }} />
          Loading your QR sticker order details...
        </div>
      ) : !order ? (
        <div style={{ backgroundColor: '#fff7ed', padding: '16px', borderRadius: '12px', border: '1px solid #fed7aa', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '12px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <AlertCircle size={22} color="#ea580c" />
            <div>
              <div style={{ fontSize: '14px', fontWeight: 700, color: '#9a3412' }}>Delivery Address Needed</div>
              <div style={{ fontSize: '12px', color: '#c2410c' }}>Please enter your complete address to receive your physical vehicle QR sticker.</div>
            </div>
          </div>
          {onEditAddress && (
            <button
              onClick={onEditAddress}
              style={{
                padding: '8px 16px',
                backgroundColor: '#ea580c',
                color: '#ffffff',
                border: 'none',
                borderRadius: '8px',
                fontSize: '13px',
                fontWeight: 600,
                cursor: 'pointer'
              }}
            >
              Enter Delivery Address
            </button>
          )}
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
          {/* Status & Action Bar */}
          <div style={{
            padding: '16px 20px',
            borderRadius: '12px',
            backgroundColor: '#f8fafc',
            border: '1px solid #e2e8f0',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '14px'
          }}>
            <div>
              <div style={{ fontSize: '12px', color: '#64748b', textTransform: 'uppercase', fontWeight: 600, marginBottom: '6px' }}>
                Current Dispatch Status
              </div>
              <div>{renderStatusBadge(order.deliveryStatus)}</div>
            </div>

            {/* Track My QR Sticker Button */}
            {order.trackingUrl ? (
              <a
                href={order.trackingUrl}
                target="_blank"
                rel="noopener noreferrer"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '8px',
                  padding: '10px 20px',
                  backgroundColor: '#4f46e5',
                  color: '#ffffff',
                  borderRadius: '10px',
                  fontWeight: 700,
                  fontSize: '14px',
                  textDecoration: 'none',
                  boxShadow: '0 4px 6px -1px rgba(79, 70, 229, 0.25)'
                }}
              >
                <Truck size={17} />
                <span>Track My QR Sticker</span>
                <ExternalLink size={14} />
              </a>
            ) : order.trackingNumber && order.trackingNumber !== 'N/A' && !order.isUntracked ? (
              <div style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '8px',
                padding: '8px 14px',
                backgroundColor: '#eff6ff',
                color: '#1d4ed8',
                borderRadius: '8px',
                border: '1px solid #bfdbfe',
                fontSize: '13px',
                fontWeight: 600
              }}>
                <Truck size={15} />
                <span>AWB: {order.trackingNumber}</span>
              </div>
            ) : null}
          </div>

          {/* Details Grid */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '16px' }}>
            {/* Subscription Plan */}
            <div style={{ padding: '14px', borderRadius: '10px', backgroundColor: '#f8fafc', border: '1px solid #e2e8f0' }}>
              <div style={{ fontSize: '11px', color: '#64748b', textTransform: 'uppercase', fontWeight: 600, marginBottom: '4px' }}>
                Subscription Plan
              </div>
              <div style={{ fontSize: '14px', fontWeight: 700, color: '#6d28d9' }}>
                {order.subscriptionPlan}
              </div>
            </div>

            {/* Order Date */}
            <div style={{ padding: '14px', borderRadius: '10px', backgroundColor: '#f8fafc', border: '1px solid #e2e8f0' }}>
              <div style={{ fontSize: '11px', color: '#64748b', textTransform: 'uppercase', fontWeight: 600, marginBottom: '4px' }}>
                Order Date
              </div>
              <div style={{ fontSize: '13px', fontWeight: 600, color: '#0f172a' }}>
                {formatDate(order.orderDate)}
              </div>
            </div>

            {/* Courier Company */}
            <div style={{ padding: '14px', borderRadius: '10px', backgroundColor: '#f8fafc', border: '1px solid #e2e8f0' }}>
              <div style={{ fontSize: '11px', color: '#64748b', textTransform: 'uppercase', fontWeight: 600, marginBottom: '4px' }}>
                Courier Company
              </div>
              <div style={{ fontSize: '13px', fontWeight: 600, color: '#0f172a' }}>
                {order.courierCompany || 'Assigned upon dispatch'}
              </div>
            </div>

            {/* Tracking Number */}
            <div style={{ padding: '14px', borderRadius: '10px', backgroundColor: '#f8fafc', border: '1px solid #e2e8f0' }}>
              <div style={{ fontSize: '11px', color: '#64748b', textTransform: 'uppercase', fontWeight: 600, marginBottom: '4px' }}>
                Tracking / AWB Number
              </div>
              <div style={{ fontSize: '13px', fontWeight: 700, color: '#0f172a', display: 'flex', alignItems: 'center', gap: '6px' }}>
                <span style={{ fontFamily: 'monospace' }}>{order.trackingNumber || 'Pending'}</span>
                {order.trackingNumber && order.trackingNumber !== 'N/A' && !order.isUntracked && (
                  <button
                    onClick={() => handleCopyAWB(order.trackingNumber)}
                    title="Copy AWB number"
                    style={{ background: 'none', border: 'none', cursor: 'pointer', color: copied ? '#16a34a' : '#64748b', padding: '2px' }}
                  >
                    {copied ? <Check size={14} /> : <Copy size={14} />}
                  </button>
                )}
              </div>
            </div>

            {/* Dispatch Date */}
            <div style={{ padding: '14px', borderRadius: '10px', backgroundColor: '#f8fafc', border: '1px solid #e2e8f0' }}>
              <div style={{ fontSize: '11px', color: '#64748b', textTransform: 'uppercase', fontWeight: 600, marginBottom: '4px' }}>
                Dispatch Date
              </div>
              <div style={{ fontSize: '13px', fontWeight: 600, color: '#0f172a' }}>
                {order.dispatchDate ? formatDate(order.dispatchDate) : 'Preparing parcel'}
              </div>
            </div>
          </div>

          {/* Delivery Address Box */}
          <div style={{
            padding: '16px',
            borderRadius: '12px',
            backgroundColor: '#f8fafc',
            border: '1px solid #e2e8f0',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'flex-start',
            gap: '12px'
          }}>
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: '10px' }}>
              <MapPin size={20} color="#4f46e5" style={{ flexShrink: 0, marginTop: '2px' }} />
              <div>
                <div style={{ fontSize: '12px', color: '#64748b', textTransform: 'uppercase', fontWeight: 600, marginBottom: '2px' }}>
                  Delivery Address
                </div>
                <div style={{ fontSize: '13px', color: '#1e293b', fontWeight: 500, lineHeight: '1.5' }}>
                  {order.deliveryAddress}
                </div>
              </div>
            </div>

            {order.deliveryStatus !== 'Delivered' && onEditAddress && (
              <button
                onClick={onEditAddress}
                style={{
                  background: 'none',
                  border: '1px solid #cbd5e1',
                  borderRadius: '6px',
                  padding: '5px 10px',
                  fontSize: '11px',
                  fontWeight: 600,
                  color: '#475569',
                  cursor: 'pointer',
                  whiteSpace: 'nowrap'
                }}
              >
                Change Address
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export default MyStickerOrderCard;
