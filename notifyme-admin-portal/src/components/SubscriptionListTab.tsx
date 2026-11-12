import React, { useState, useMemo } from 'react';
import { 
  Search, 
  Filter, 
  ArrowUpDown, 
  CheckCircle2, 
  Clock, 
  AlertCircle, 
  CreditCard, 
  Users, 
  RefreshCw,
  Sparkles,
  Download,
  Calendar,
  Package
} from 'lucide-react';

export interface UserType {
  id: string;
  name: string;
  lastName?: string;
  email: string;
  phone?: string;
  address?: string;
  pincode?: string;
  city?: string;
  state?: string;
  createdAt: string;
  updatedAt?: string;
  isBlocked?: boolean;
  isPremium?: boolean;
  subscription?: any;
  subscriptionId?: string;
  premiumGrantType?: string;
  premiumExpiresAt?: string;
  physicalStickerAddressCompleted?: boolean;
  role?: string;
  payments?: any[];
  physicalStickerOrders?: any[];
}

export interface SubscriptionPlan {
  id: string;
  name: string;
  price: number;
  maxQrCodes: number;
  durationMonths?: number;
  billingPeriod?: string;
  hasPhysicalSticker?: boolean;
  isActive: boolean;
}

interface SubscriptionListTabProps {
  users: UserType[];
  subscriptions: SubscriptionPlan[];
  onSelectUser?: (user: UserType) => void;
  onOpenPhysicalOrders?: (searchTerm?: string) => void;
  onRefresh?: () => void;
  loading?: boolean;
}

export interface DerivedUserSubscriptionInfo {
  isPremium: boolean;
  hasTakenSubscription: boolean;
  planName: string;
  planPrice: number;
  status: 'Active' | 'Expired' | 'Pending' | 'Not Subscribed';
  expiresAt: Date | null;
  startedAt: Date;
  totalPaid: number;
  latestPayment: any;
  completedPaymentsCount: number;
  subscriptionType: 'New' | 'Renewed' | 'Granted' | 'None';
  isRenewal: boolean;
  isCurrentPlanPhysical: boolean;
  isPhysicalRenewal: boolean;
  hasSentStickerOrder: boolean;
  hasUnsentStickerOrder: boolean;
  hasAddressOnFile: boolean;
  needsPhysicalStickerToSend: boolean;
}

const resolvePlanPhysicalFlag = (
  planId: string | undefined | null,
  planObj: any,
  subscriptions: SubscriptionPlan[]
): boolean => {
  if (planObj && typeof planObj.hasPhysicalSticker === 'boolean') {
    return planObj.hasPhysicalSticker;
  }
  if (planId) {
    const matched = subscriptions.find((s) => s.id === planId);
    if (matched && typeof matched.hasPhysicalSticker === 'boolean') {
      return matched.hasPhysicalSticker;
    }
  }
  return false;
};

/**
 * Derives subscription status, new-vs-renewed state, and first-time physical sticker dispatch
 * eligibility from a user's subscription record, payment history, and sticker orders.
 */
export function deriveUserSubscriptionInfo(
  user: UserType,
  subscriptions: SubscriptionPlan[]
): DerivedUserSubscriptionInfo {
  const isPremium = !!user.isPremium;
  const plan = user.subscription || subscriptions.find(s => s.id === user.subscriptionId);

  const completedPayments = Array.isArray(user.payments)
    ? [...user.payments]
        .filter((p: any) => p.status === 'completed')
        .sort((a: any, b: any) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
    : [];
  const pendingPayments = Array.isArray(user.payments)
    ? user.payments.filter((p: any) => p.status === 'pending')
    : [];
  const totalPaid = completedPayments.reduce((sum: number, p: any) => sum + (Number(p.amount) || 0), 0);
  const latestCompletedPayment = completedPayments[0] || null;
  const latestPayment =
    latestCompletedPayment ||
    (Array.isArray(user.payments) && user.payments.length > 0
      ? [...user.payments].sort((a: any, b: any) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())[0]
      : null);

  const latestPaidPlan =
    latestCompletedPayment?.subscriptionPlan ||
    subscriptions.find(s => s.id === latestCompletedPayment?.subscriptionPlanId) ||
    null;

  const effectivePlan = plan || latestPaidPlan;
  const planName = effectivePlan?.name || user.premiumGrantType || (isPremium ? 'Premium' : 'Not Subscribed');

  let status: 'Active' | 'Expired' | 'Pending' | 'Not Subscribed' = 'Not Subscribed';
  const now = new Date();

  if (isPremium) {
    if (user.premiumExpiresAt && new Date(user.premiumExpiresAt) < now) {
      status = 'Expired';
    } else {
      status = 'Active';
    }
  } else {
    if (user.premiumExpiresAt && new Date(user.premiumExpiresAt) < now) {
      status = 'Expired';
    } else if (completedPayments.length > 0) {
      // auth.js clears isPremium/premiumExpiresAt upon expiration, so prior completed payments remain Expired
      status = 'Expired';
    } else if (pendingPayments.length > 0) {
      status = 'Pending';
    } else {
      status = 'Not Subscribed';
    }
  }

  const startedAtSource = latestCompletedPayment?.createdAt || latestPayment?.createdAt || (isPremium ? (user.updatedAt || user.createdAt) : user.createdAt);

  const physicalOrders = Array.isArray(user.physicalStickerOrders)
    ? [...user.physicalStickerOrders].sort(
        (a: any, b: any) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      )
    : [];

  const physicalCompletedPayments = completedPayments.filter((p: any) =>
    resolvePlanPhysicalFlag(p.subscriptionPlanId, p.subscriptionPlan, subscriptions)
  );

  const isCurrentPlanPhysical = resolvePlanPhysicalFlag(
    effectivePlan?.id || user.subscriptionId,
    effectivePlan,
    subscriptions
  );

  const hasSentStickerOrder = physicalOrders.some(
    (o: any) => Boolean(o.isSent) || o.status === 'dispatched'
  );
  const hasUnsentStickerOrder = physicalOrders.some(
    (o: any) => !o.isSent && o.status !== 'dispatched'
  );
  const hasAddressOnFile = Boolean(
    user.physicalStickerAddressCompleted ||
      (user.address && user.pincode && user.city) ||
      physicalOrders.length > 0
  );

  let subscriptionType: 'New' | 'Renewed' | 'Granted' | 'None' = 'None';
  if (completedPayments.length > 1) {
    subscriptionType = 'Renewed';
  } else if (completedPayments.length === 1) {
    subscriptionType = 'New';
  } else if (isPremium) {
    subscriptionType = 'Granted';
  }
  const isRenewal = subscriptionType === 'Renewed';
  const hasTakenSubscription =
    status === 'Active' || status === 'Expired' || completedPayments.length > 0 || isPremium;

  // Exclude physical renewals and previously dispatched stickers from "Need to Send Physical QR"
  const isPhysicalRenewal =
    isCurrentPlanPhysical && (physicalCompletedPayments.length > 1 || hasSentStickerOrder);

  const needsPhysicalStickerToSend =
    status === 'Active' &&
    isCurrentPlanPhysical &&
    physicalCompletedPayments.length <= 1 &&
    !hasSentStickerOrder;

  return {
    isPremium,
    hasTakenSubscription,
    planName,
    planPrice: effectivePlan?.price ?? (isPremium && totalPaid > 0 ? totalPaid : 0),
    status,
    expiresAt: user.premiumExpiresAt ? new Date(user.premiumExpiresAt) : null,
    startedAt: new Date(startedAtSource),
    totalPaid,
    latestPayment,
    completedPaymentsCount: completedPayments.length,
    subscriptionType,
    isRenewal,
    isCurrentPlanPhysical,
    isPhysicalRenewal,
    hasSentStickerOrder,
    hasUnsentStickerOrder,
    hasAddressOnFile,
    needsPhysicalStickerToSend,
  };
}

export default function SubscriptionListTab({
  users,
  subscriptions,
  onSelectUser,
  onOpenPhysicalOrders,
  onRefresh,
  loading = false,
}: SubscriptionListTabProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [quickFilter, setQuickFilter] = useState<'all' | 'subscribed' | 'physical_to_send'>('all');
  const [selectedPlan, setSelectedPlan] = useState('ALL');
  const [selectedStatus, setSelectedStatus] = useState('ALL');
  const [sortBy, setSortBy] = useState<'subscribed_desc' | 'joined_desc' | 'joined_asc' | 'name_asc' | 'name_desc' | 'email_asc' | 'plan_asc' | 'expiry_desc' | 'amount_desc'>('subscribed_desc');

  const getUserSubscriptionInfo = (user: UserType) => deriveUserSubscriptionInfo(user, subscriptions);

  // Dynamic filter lists
  const availablePlanNames = useMemo(() => {
    const set = new Set<string>();
    subscriptions.forEach(s => {
      if (s.name) set.add(s.name);
    });
    // Also include any custom grant types or historical paid plans present on users
    users.forEach(u => {
      if (u.premiumGrantType && !['Friend', 'Family'].includes(u.premiumGrantType)) {
        set.add(u.premiumGrantType);
      }
      if (Array.isArray(u.payments)) {
        u.payments.forEach((p: any) => {
          if (p.status === 'completed' && p.subscriptionPlan?.name) {
            set.add(p.subscriptionPlan.name);
          }
        });
      }
    });
    return Array.from(set).sort();
  }, [subscriptions, users]);

  // Overall counts for summary cards and quick sorting pills
  const stats = useMemo(() => {
    let active = 0;
    let expired = 0;
    let notSubscribed = 0;
    let totalRevenueSum = 0;
    let subscribedTotal = 0;
    let newCount = 0;
    let renewedCount = 0;
    let needPhysicalStickerCount = 0;

    users.forEach(u => {
      const info = deriveUserSubscriptionInfo(u, subscriptions);
      if (info.status === 'Active') active++;
      else if (info.status === 'Expired') expired++;
      else notSubscribed++;

      if (info.hasTakenSubscription) subscribedTotal++;
      if (info.subscriptionType === 'New') newCount++;
      if (info.subscriptionType === 'Renewed') renewedCount++;
      if (info.needsPhysicalStickerToSend) needPhysicalStickerCount++;

      totalRevenueSum += info.totalPaid;
    });

    return {
      total: users.length,
      active,
      expired,
      notSubscribed,
      totalRevenueSum,
      subscribedTotal,
      newCount,
      renewedCount,
      needPhysicalStickerCount,
    };
  }, [users, subscriptions]);

  // Filtered & Sorted user list
  const filteredUsers = useMemo(() => {
    return users.filter(user => {
      const info = deriveUserSubscriptionInfo(user, subscriptions);

      // Quick filter buttons
      if (quickFilter === 'subscribed' && !info.hasTakenSubscription) {
        return false;
      }
      if (quickFilter === 'physical_to_send' && !info.needsPhysicalStickerToSend) {
        return false;
      }

      // Search match
      const query = searchQuery.toLowerCase().trim();
      if (query) {
        const fullName = `${user.name || ''} ${user.lastName || ''}`.toLowerCase();
        const email = (user.email || '').toLowerCase();
        const id = (user.id || '').toLowerCase();
        const plan = info.planName.toLowerCase();
        if (!fullName.includes(query) && !email.includes(query) && !id.includes(query) && !plan.includes(query)) {
          return false;
        }
      }

      // Plan filter
      if (selectedPlan !== 'ALL') {
        if (selectedPlan === 'NOT_SUBSCRIBED') {
          if (info.status !== 'Not Subscribed') return false;
        } else {
          // Match by plan name
          if (info.planName.toLowerCase() !== selectedPlan.toLowerCase()) {
            return false;
          }
        }
      }

      // Status filter
      if (selectedStatus !== 'ALL') {
        if (info.status !== selectedStatus) {
          return false;
        }
      }

      return true;
    }).sort((a, b) => {
      const infoA = deriveUserSubscriptionInfo(a, subscriptions);
      const infoB = deriveUserSubscriptionInfo(b, subscriptions);

      switch (sortBy) {
        case 'subscribed_desc': {
          const rank = (s: string) => (s === 'Active' ? 3 : s === 'Pending' || s === 'Expired' ? 2 : 1);
          const diffRank = rank(infoB.status) - rank(infoA.status);
          if (diffRank !== 0) return diffRank;
          return infoB.startedAt.getTime() - infoA.startedAt.getTime();
        }
        case 'joined_desc':
          return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
        case 'joined_asc':
          return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
        case 'name_asc':
          return (a.name || '').localeCompare(b.name || '');
        case 'name_desc':
          return (b.name || '').localeCompare(a.name || '');
        case 'email_asc':
          return (a.email || '').localeCompare(b.email || '');
        case 'plan_asc':
          return infoA.planName.localeCompare(infoB.planName);
        case 'expiry_desc': {
          const timeA = infoA.expiresAt ? infoA.expiresAt.getTime() : 0;
          const timeB = infoB.expiresAt ? infoB.expiresAt.getTime() : 0;
          return timeB - timeA;
        }
        case 'amount_desc':
          return infoB.totalPaid - infoA.totalPaid;
        default:
          return 0;
      }
    });
  }, [users, subscriptions, quickFilter, searchQuery, selectedPlan, selectedStatus, sortBy]);

  // Export CSV
  const handleExportCSV = () => {
    const headers = [
      'User ID',
      'Name',
      'Email',
      'Plan',
      'Subscription Type',
      'Physical QR Status',
      'Status',
      'Expiry Date',
      'Total Paid (INR)',
      'Latest Payment Method',
      'Payment Status',
      'Joined Date',
    ];
    const rows = filteredUsers.map(user => {
      const info = getUserSubscriptionInfo(user);
      const stickerLabel = !info.isCurrentPlanPhysical
        ? 'Digital / N/A'
        : info.needsPhysicalStickerToSend
          ? info.hasAddressOnFile
            ? 'Need to Send Physical QR'
            : 'Need to Send (Address Pending)'
          : info.isPhysicalRenewal
            ? 'Renewal (No Sticker Needed)'
            : info.hasSentStickerOrder
              ? 'Sticker Sent'
              : 'N/A';

      return [
        `"${user.id}"`,
        `"${user.name || ''} ${user.lastName || ''}".trim()`,
        `"${user.email || ''}"`,
        `"${info.planName}"`,
        `"${info.subscriptionType}"`,
        `"${stickerLabel}"`,
        `"${info.status}"`,
        `"${info.expiresAt ? info.expiresAt.toISOString().split('T')[0] : 'N/A'}"`,
        info.totalPaid,
        `"${info.latestPayment?.method || 'N/A'}"`,
        `"${info.latestPayment?.status || 'N/A'}"`,
        `"${new Date(user.createdAt).toISOString().split('T')[0]}"`
      ].join(',');
    });

    const csvContent = 'data:text/csv;charset=utf-8,' + [headers.join(','), ...rows].join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', `Subscription_List_${new Date().toISOString().split('T')[0]}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <>
      {/* Header */}
      <div className="header-actions" style={{ marginBottom: '24px' }}>
        <div>
          <h1 style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            Subscription List
          </h1>
          <p>Complete directory of all registered users, active plans, subscription statuses, and payment records.</p>
        </div>
        <div style={{ display: 'flex', gap: '12px' }}>
          {onRefresh && (
            <button
              onClick={onRefresh}
              disabled={loading}
              style={{
                padding: '10px 16px',
                background: 'white',
                border: '1px solid #cbd5e1',
                borderRadius: '8px',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                fontWeight: '600',
                color: '#475569'
              }}
              title="Refresh users and subscriptions"
            >
              <RefreshCw size={16} className={loading ? 'spin' : ''} />
              Refresh
            </button>
          )}
          <button
            onClick={handleExportCSV}
            style={{
              padding: '10px 16px',
              background: '#4f46e5',
              color: 'white',
              border: 'none',
              borderRadius: '8px',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              fontWeight: '600'
            }}
          >
            <Download size={16} />
            Export CSV
          </button>
        </div>
      </div>

      {/* KPI Stats Grid */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '16px', marginBottom: '24px' }}>
        <div style={{ background: 'white', padding: '20px', borderRadius: '16px', boxShadow: '0 4px 6px -1px rgba(0,0,0,0.05)' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '12px' }}>
            <span style={{ color: '#64748b', fontSize: '14px', fontWeight: '500' }}>Total Registered</span>
            <div style={{ background: '#e0e7ff', padding: '6px', borderRadius: '8px' }}><Users color="#4f46e5" size={18} /></div>
          </div>
          <div style={{ fontSize: '28px', fontWeight: 'bold', color: '#0f172a' }}>{stats.total}</div>
          <span style={{ fontSize: '12px', color: '#64748b' }}>All platform accounts</span>
        </div>

        <div style={{ background: 'white', padding: '20px', borderRadius: '16px', boxShadow: '0 4px 6px -1px rgba(0,0,0,0.05)' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '12px' }}>
            <span style={{ color: '#64748b', fontSize: '14px', fontWeight: '500' }}>Active Subscriptions</span>
            <div style={{ background: '#ecfdf5', padding: '6px', borderRadius: '8px' }}><CheckCircle2 color="#10b981" size={18} /></div>
          </div>
          <div style={{ fontSize: '28px', fontWeight: 'bold', color: '#059669' }}>{stats.active}</div>
          <span style={{ fontSize: '12px', color: '#059669', fontWeight: '500' }}>
            {stats.total > 0 ? `${Math.round((stats.active / stats.total) * 100)}% conversion` : '0%'} • {stats.newCount} new • {stats.renewedCount} renewed
          </span>
        </div>

        <div style={{ background: 'white', padding: '20px', borderRadius: '16px', boxShadow: '0 4px 6px -1px rgba(0,0,0,0.05)' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '12px' }}>
            <span style={{ color: '#64748b', fontSize: '14px', fontWeight: '500' }}>Expired / Inactive</span>
            <div style={{ background: '#fef3c7', padding: '6px', borderRadius: '8px' }}><Clock color="#d97706" size={18} /></div>
          </div>
          <div style={{ fontSize: '28px', fontWeight: 'bold', color: '#d97706' }}>{stats.expired}</div>
          <span style={{ fontSize: '12px', color: '#64748b' }}>Needs renewal</span>
        </div>

        <div style={{ background: 'white', padding: '20px', borderRadius: '16px', boxShadow: '0 4px 6px -1px rgba(0,0,0,0.05)' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '12px' }}>
            <span style={{ color: '#64748b', fontSize: '14px', fontWeight: '500' }}>Not Subscribed</span>
            <div style={{ background: '#f1f5f9', padding: '6px', borderRadius: '8px' }}><CreditCard color="#64748b" size={18} /></div>
          </div>
          <div style={{ fontSize: '28px', fontWeight: 'bold', color: '#475569' }}>{stats.notSubscribed}</div>
          <span style={{ fontSize: '12px', color: '#64748b' }}>Free tier users</span>
        </div>
      </div>

      {/* Quick Sorting / View Buttons */}
      <div style={{
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        gap: '10px',
        marginBottom: '16px'
      }}>
        <button
          type="button"
          onClick={() => {
            setQuickFilter('all');
            setSelectedPlan('ALL');
            setSelectedStatus('ALL');
            setSortBy('subscribed_desc');
          }}
          style={{
            padding: '10px 16px',
            borderRadius: '10px',
            border: quickFilter === 'all' ? '1.5px solid #4f46e5' : '1px solid #cbd5e1',
            background: quickFilter === 'all' ? '#eef2ff' : 'white',
            color: quickFilter === 'all' ? '#4338ca' : '#475569',
            fontWeight: '600',
            fontSize: '13px',
            cursor: 'pointer',
            display: 'inline-flex',
            alignItems: 'center',
            gap: '8px'
          }}
        >
          <Users size={15} />
          All Users ({stats.total})
        </button>

        <button
          type="button"
          onClick={() => {
            setQuickFilter('subscribed');
            setSelectedPlan('ALL');
            setSelectedStatus('ALL');
            setSortBy('subscribed_desc');
          }}
          style={{
            padding: '10px 16px',
            borderRadius: '10px',
            border: quickFilter === 'subscribed' ? '1.5px solid #059669' : '1px solid #cbd5e1',
            background: quickFilter === 'subscribed' ? '#ecfdf5' : 'white',
            color: quickFilter === 'subscribed' ? '#047857' : '#475569',
            fontWeight: '600',
            fontSize: '13px',
            cursor: 'pointer',
            display: 'inline-flex',
            alignItems: 'center',
            gap: '8px'
          }}
        >
          <CheckCircle2 size={15} />
          Subscribed: New & Renewed ({stats.subscribedTotal})
        </button>

        <button
          type="button"
          onClick={() => {
            setQuickFilter('physical_to_send');
            setSelectedPlan('ALL');
            setSelectedStatus('ALL');
            setSortBy('subscribed_desc');
          }}
          style={{
            padding: '10px 16px',
            borderRadius: '10px',
            border: quickFilter === 'physical_to_send' ? '1.5px solid #d97706' : '1px solid #f59e0b',
            background: quickFilter === 'physical_to_send' ? '#fef3c7' : '#fffbeb',
            color: '#b45309',
            fontWeight: '700',
            fontSize: '13px',
            cursor: 'pointer',
            display: 'inline-flex',
            alignItems: 'center',
            gap: '8px'
          }}
          title="Only newly subscribed Physical QR Sticker users awaiting first-time dispatch (renewals excluded)"
        >
          <Package size={15} />
          Need to Send Physical QR ({stats.needPhysicalStickerCount})
        </button>

        {quickFilter === 'physical_to_send' && (
          <span style={{ fontSize: '12px', color: '#92400e', fontWeight: '500' }}>
            Showing only first-time Physical QR subscriptions awaiting dispatch (renewals excluded)
          </span>
        )}
      </div>

      {/* Control Bar: Search, Filters & Sorting */}
      <div style={{ 
        background: 'white', 
        padding: '16px 20px', 
        borderRadius: '16px', 
        boxShadow: '0 4px 6px -1px rgba(0,0,0,0.05)', 
        marginBottom: '20px',
        display: 'flex',
        flexWrap: 'wrap',
        gap: '14px',
        alignItems: 'center',
        justifyContent: 'space-between'
      }}>
        {/* Search */}
        <div style={{ 
          display: 'flex', 
          alignItems: 'center', 
          gap: '10px', 
          background: '#f8fafc', 
          border: '1px solid #cbd5e1', 
          borderRadius: '10px', 
          padding: '8px 14px', 
          flex: '1 1 260px' 
        }}>
          <Search size={18} color="#64748b" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search by name, email, plan, or user ID..."
            style={{ 
              border: 'none', 
              background: 'transparent', 
              outline: 'none', 
              width: '100%', 
              fontSize: '14px', 
              color: '#0f172a' 
            }}
          />
          {searchQuery && (
            <button 
              onClick={() => setSearchQuery('')}
              style={{ background: 'none', border: 'none', color: '#94a3b8', cursor: 'pointer', fontSize: '12px' }}
            >
              Clear
            </button>
          )}
        </div>

        {/* Dynamic Plan Filter */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <Filter size={16} color="#64748b" />
          <span style={{ fontSize: '13px', color: '#64748b', fontWeight: '600' }}>Plan:</span>
          <select
            value={selectedPlan}
            onChange={(e) => setSelectedPlan(e.target.value)}
            style={{
              padding: '8px 12px',
              border: '1px solid #cbd5e1',
              borderRadius: '8px',
              background: 'white',
              fontSize: '14px',
              color: '#0f172a',
              fontWeight: '500',
              cursor: 'pointer'
            }}
          >
            <option value="ALL">All Plans ({users.length})</option>
            <option value="NOT_SUBSCRIBED">Not Subscribed ({stats.notSubscribed})</option>
            {availablePlanNames.map(planName => {
              const count = users.filter(u => {
                const info = getUserSubscriptionInfo(u);
                return info.planName.toLowerCase() === planName.toLowerCase();
              }).length;
              return (
                <option key={planName} value={planName}>
                  {planName} ({count})
                </option>
              );
            })}
          </select>
        </div>

        {/* Status Filter */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <span style={{ fontSize: '13px', color: '#64748b', fontWeight: '600' }}>Status:</span>
          <select
            value={selectedStatus}
            onChange={(e) => setSelectedStatus(e.target.value)}
            style={{
              padding: '8px 12px',
              border: '1px solid #cbd5e1',
              borderRadius: '8px',
              background: 'white',
              fontSize: '14px',
              color: '#0f172a',
              fontWeight: '500',
              cursor: 'pointer'
            }}
          >
            <option value="ALL">All Statuses</option>
            <option value="Active">Active ({stats.active})</option>
            <option value="Expired">Expired ({stats.expired})</option>
            <option value="Pending">Pending</option>
            <option value="Not Subscribed">Not Subscribed ({stats.notSubscribed})</option>
          </select>
        </div>

        {/* Sorting Dropdown */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <ArrowUpDown size={16} color="#64748b" />
          <span style={{ fontSize: '13px', color: '#64748b', fontWeight: '600' }}>Sort:</span>
          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as any)}
            style={{
              padding: '8px 12px',
              border: '1px solid #cbd5e1',
              borderRadius: '8px',
              background: 'white',
              fontSize: '14px',
              color: '#0f172a',
              fontWeight: '500',
              cursor: 'pointer'
            }}
          >
            <option value="subscribed_desc">Newly Subscribed (Top)</option>
            <option value="joined_desc">Joined (Newest First)</option>
            <option value="joined_asc">Joined (Oldest First)</option>
            <option value="name_asc">Name (A-Z)</option>
            <option value="name_desc">Name (Z-A)</option>
            <option value="email_asc">Email (A-Z)</option>
            <option value="plan_asc">Plan Name</option>
            <option value="expiry_desc">Expiry Date</option>
            <option value="amount_desc">Total Paid (High to Low)</option>
          </select>
        </div>
      </div>

      {/* Main Table */}
      <div style={{ background: 'white', borderRadius: '16px', overflow: 'hidden', boxShadow: '0 4px 6px -1px rgba(0,0,0,0.05)' }}>
        <div className="table-responsive">
          <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', minWidth: '950px' }}>
            <thead>
              <tr style={{ background: '#f8fafc', borderBottom: '1px solid #e2e8f0' }}>
                <th style={{ padding: '16px 20px', color: '#64748b', fontSize: '13px', fontWeight: '600' }}>User</th>
                <th style={{ padding: '16px 20px', color: '#64748b', fontSize: '13px', fontWeight: '600' }}>Current Plan</th>
                <th style={{ padding: '16px 20px', color: '#64748b', fontSize: '13px', fontWeight: '600' }}>Status</th>
                <th style={{ padding: '16px 20px', color: '#64748b', fontSize: '13px', fontWeight: '600' }}>Start / Joined</th>
                <th style={{ padding: '16px 20px', color: '#64748b', fontSize: '13px', fontWeight: '600' }}>Expires At</th>
                <th style={{ padding: '16px 20px', color: '#64748b', fontSize: '13px', fontWeight: '600' }}>Payment History</th>
                <th style={{ padding: '16px 20px', color: '#64748b', fontSize: '13px', fontWeight: '600', textAlign: 'right' }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {filteredUsers.length === 0 ? (
                <tr>
                  <td colSpan={7} style={{ padding: '48px 20px', textAlign: 'center', color: '#64748b' }}>
                    <div style={{ maxWidth: '320px', margin: '0 auto' }}>
                      <AlertCircle size={36} color="#94a3b8" style={{ marginBottom: '12px' }} />
                      <h4 style={{ margin: '0 0 6px', color: '#0f172a' }}>No users found</h4>
                      <p style={{ margin: 0, fontSize: '14px' }}>No registered users match your search or filter criteria.</p>
                    </div>
                  </td>
                </tr>
              ) : (
                filteredUsers.map(user => {
                  const info = getUserSubscriptionInfo(user);
                  const isClickable = !!onSelectUser;

                  return (
                    <tr 
                      key={user.id} 
                      style={{ 
                        borderBottom: '1px solid #f1f5f9',
                        transition: 'background-color 0.15s ease'
                      }}
                      onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = '#f8fafc')}
                      onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = 'transparent')}
                    >
                      {/* User Info */}
                      <td style={{ padding: '16px 20px' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                          <div style={{
                            width: '38px',
                            height: '38px',
                            borderRadius: '50%',
                            background: info.isPremium ? '#fef3c7' : '#e0e7ff',
                            color: info.isPremium ? '#d97706' : '#4f46e5',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            fontWeight: 'bold',
                            fontSize: '15px'
                          }}>
                            {(user.name || user.email || 'U').charAt(0).toUpperCase()}
                          </div>
                          <div>
                            <div 
                              onClick={() => onSelectUser && onSelectUser(user)}
                              style={{ 
                                fontWeight: '600', 
                                color: isClickable ? '#4f46e5' : '#0f172a',
                                cursor: isClickable ? 'pointer' : 'default',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '4px'
                              }}
                            >
                              {user.name ? `${user.name} ${user.lastName || ''}`.trim() : 'Unnamed User'}
                            </div>
                            <div style={{ fontSize: '13px', color: '#64748b' }}>{user.email}</div>
                          </div>
                        </div>
                      </td>

                      {/* Current Plan */}
                      <td style={{ padding: '16px 20px' }}>
                        {info.hasTakenSubscription ? (
                          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', alignItems: 'flex-start' }}>
                            <span style={{
                              background: info.status === 'Expired' ? '#fff7ed' : '#fef3c7',
                              color: info.status === 'Expired' ? '#c2410c' : '#b45309',
                              border: info.status === 'Expired' ? '1px solid #fed7aa' : '1px solid #fde68a',
                              padding: '4px 10px',
                              borderRadius: '100px',
                              fontSize: '12px',
                              fontWeight: 'bold',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '4px'
                            }}>
                              <Sparkles size={13} />
                              {info.planName}
                            </span>

                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px' }}>
                              {info.subscriptionType === 'Renewed' && (
                                <span style={{
                                  background: '#eef2ff',
                                  color: '#4338ca',
                                  border: '1px solid #c7d2fe',
                                  padding: '2px 8px',
                                  borderRadius: '100px',
                                  fontSize: '11px',
                                  fontWeight: '600'
                                }}>
                                  Renewed ({info.completedPaymentsCount}x)
                                </span>
                              )}
                              {info.subscriptionType === 'New' && (
                                <span style={{
                                  background: '#ecfdf5',
                                  color: '#047857',
                                  border: '1px solid #a7f3d0',
                                  padding: '2px 8px',
                                  borderRadius: '100px',
                                  fontSize: '11px',
                                  fontWeight: '600'
                                }}>
                                  New
                                </span>
                              )}
                              {info.subscriptionType === 'Granted' && (
                                <span style={{
                                  background: '#f1f5f9',
                                  color: '#475569',
                                  border: '1px solid #cbd5e1',
                                  padding: '2px 8px',
                                  borderRadius: '100px',
                                  fontSize: '11px',
                                  fontWeight: '600'
                                }}>
                                  Granted
                                </span>
                              )}

                              {info.isCurrentPlanPhysical && (
                                info.needsPhysicalStickerToSend ? (
                                  <span style={{
                                    background: '#fffbeb',
                                    color: '#b45309',
                                    border: '1px solid #fde68a',
                                    padding: '2px 8px',
                                    borderRadius: '100px',
                                    fontSize: '11px',
                                    fontWeight: '600',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '3px'
                                  }}>
                                    <Package size={11} />
                                    {info.hasAddressOnFile ? 'Physical QR · To Send' : 'Address Pending'}
                                  </span>
                                ) : info.isPhysicalRenewal ? (
                                  <span style={{
                                    background: '#f0fdfa',
                                    color: '#0f766e',
                                    border: '1px solid #99f6e4',
                                    padding: '2px 8px',
                                    borderRadius: '100px',
                                    fontSize: '11px',
                                    fontWeight: '600'
                                  }}>
                                    Renewal · No Sticker Needed
                                  </span>
                                ) : info.hasSentStickerOrder ? (
                                  <span style={{
                                    background: '#f1f5f9',
                                    color: '#475569',
                                    border: '1px solid #cbd5e1',
                                    padding: '2px 8px',
                                    borderRadius: '100px',
                                    fontSize: '11px',
                                    fontWeight: '600'
                                  }}>
                                    Sticker Sent
                                  </span>
                                ) : null
                              )}
                            </div>
                          </div>
                        ) : (
                          <span style={{
                            background: '#f1f5f9',
                            color: '#64748b',
                            padding: '4px 10px',
                            borderRadius: '100px',
                            fontSize: '12px',
                            fontWeight: '600'
                          }}>
                            Not Subscribed
                          </span>
                        )}
                      </td>

                      {/* Status */}
                      <td style={{ padding: '16px 20px' }}>
                        {info.status === 'Active' && (
                          <span style={{
                            background: '#ecfdf5',
                            color: '#059669',
                            padding: '4px 10px',
                            borderRadius: '100px',
                            fontSize: '12px',
                            fontWeight: 'bold',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '6px'
                          }}>
                            <span style={{ width: '6px', height: '6px', borderRadius: '50%', background: '#10b981' }} />
                            Active
                          </span>
                        )}
                        {info.status === 'Expired' && (
                          <span style={{
                            background: '#fff7ed',
                            color: '#c2410c',
                            padding: '4px 10px',
                            borderRadius: '100px',
                            fontSize: '12px',
                            fontWeight: 'bold',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '6px'
                          }}>
                            <span style={{ width: '6px', height: '6px', borderRadius: '50%', background: '#f97316' }} />
                            Expired
                          </span>
                        )}
                        {info.status === 'Pending' && (
                          <span style={{
                            background: '#fefce8',
                            color: '#a16207',
                            padding: '4px 10px',
                            borderRadius: '100px',
                            fontSize: '12px',
                            fontWeight: 'bold',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '6px'
                          }}>
                            <span style={{ width: '6px', height: '6px', borderRadius: '50%', background: '#eab308' }} />
                            Pending
                          </span>
                        )}
                        {info.status === 'Not Subscribed' && (
                          <span style={{
                            background: '#f8fafc',
                            color: '#94a3b8',
                            border: '1px solid #e2e8f0',
                            padding: '4px 10px',
                            borderRadius: '100px',
                            fontSize: '12px',
                            fontWeight: '500',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '6px'
                          }}>
                            <span style={{ width: '6px', height: '6px', borderRadius: '50%', background: '#cbd5e1' }} />
                            Not Subscribed
                          </span>
                        )}
                      </td>

                      {/* Start Date */}
                      <td style={{ padding: '16px 20px', color: '#475569', fontSize: '13px' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                          <Calendar size={14} color="#94a3b8" />
                          {info.startedAt.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })}
                        </div>
                      </td>

                      {/* Expiry Date */}
                      <td style={{ padding: '16px 20px', fontSize: '13px' }}>
                        {info.expiresAt ? (
                          <div style={{ 
                            color: info.status === 'Expired' ? '#ef4444' : '#0f172a',
                            fontWeight: info.status === 'Active' ? '600' : 'normal'
                          }}>
                            {info.expiresAt.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })}
                          </div>
                        ) : (
                          <span style={{ color: '#94a3b8' }}>
                            {info.isPremium ? 'No Expiry (Lifetime)' : '—'}
                          </span>
                        )}
                      </td>

                      {/* Payment History */}
                      <td style={{ padding: '16px 20px', fontSize: '13px' }}>
                        {info.totalPaid > 0 ? (
                          <div>
                            <span style={{ fontWeight: 'bold', color: '#0f172a' }}>₹{info.totalPaid.toFixed(2)}</span>
                            {info.latestPayment?.method && (
                              <div style={{ fontSize: '11px', color: '#64748b', marginTop: '2px' }}>
                                via {info.latestPayment.method}
                              </div>
                            )}
                          </div>
                        ) : (
                          <span style={{ color: '#94a3b8' }}>
                            {info.isPremium ? 'Free / Granted' : 'No transactions'}
                          </span>
                        )}
                      </td>

                      {/* Actions */}
                      <td style={{ padding: '16px 20px', textAlign: 'right' }}>
                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', justifyContent: 'flex-end' }}>
                          {info.needsPhysicalStickerToSend && onOpenPhysicalOrders && (
                            <button
                              type="button"
                              onClick={() => onOpenPhysicalOrders(user.email || user.name || '')}
                              style={{
                                padding: '6px 12px',
                                background: '#d97706',
                                border: '1px solid #b45309',
                                color: 'white',
                                borderRadius: '6px',
                                cursor: 'pointer',
                                fontSize: '12px',
                                fontWeight: '600',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '5px'
                              }}
                              title="Open Physical QR Sticker Orders to dispatch sticker"
                            >
                              <Package size={13} />
                              Send Sticker
                            </button>
                          )}
                          {onSelectUser && (
                            <button
                              type="button"
                              onClick={() => onSelectUser(user)}
                              style={{
                                padding: '6px 12px',
                                background: '#f1f5f9',
                                border: '1px solid #cbd5e1',
                                color: '#334155',
                                borderRadius: '6px',
                                cursor: 'pointer',
                                fontSize: '12px',
                                fontWeight: '600'
                              }}
                            >
                              Manage
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}
