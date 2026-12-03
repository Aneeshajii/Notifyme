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
  Package,
  Eye,
  X
} from 'lucide-react';

function formatOrdinal(n: number) {
  const num = Number(n) || 1;
  const mod100 = num % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${num}th`;
  const mod10 = num % 10;
  if (mod10 === 1) return `${num}st`;
  if (mod10 === 2) return `${num}nd`;
  if (mod10 === 3) return `${num}rd`;
  return `${num}th`;
}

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
  currentSubscriptionPrice: number;
  status: 'Active' | 'Expired' | 'Pending' | 'Not Subscribed';
  expiresAt: Date | null;
  startedAt: Date;
  totalPaid: number;
  latestPayment: any;
  latestCompletedPayment: any;
  allPayments: any[];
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
  if (planId) {
    const matched = subscriptions.find((s) => s.id === planId);
    if (matched && typeof matched.hasPhysicalSticker === 'boolean') {
      return matched.hasPhysicalSticker;
    }
  }
  if (planObj && typeof planObj.hasPhysicalSticker === 'boolean') {
    return planObj.hasPhysicalSticker;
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
  const plan =
    (user.subscriptionId ? subscriptions.find(s => s.id === user.subscriptionId) : null) ||
    (user.subscription && (!user.subscriptionId || user.subscription.id === user.subscriptionId) ? user.subscription : null);

  const allPayments = Array.isArray(user.payments)
    ? [...user.payments].sort(
        (a: any, b: any) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      )
    : [];
  const completedPayments = allPayments.filter((p: any) => p.status === 'completed');
  const pendingPayments = allPayments.filter((p: any) => p.status === 'pending');
  const totalPaid = completedPayments.reduce((sum: number, p: any) => sum + (Number(p.amount) || 0), 0);
  const latestCompletedPayment = completedPayments[0] || null;
  const latestPayment = latestCompletedPayment || allPayments[0] || null;

  const latestPaidPlan =
    latestCompletedPayment?.subscriptionPlan ||
    subscriptions.find(s => s.id === latestCompletedPayment?.subscriptionPlanId) ||
    null;

  const effectivePlan = plan || latestPaidPlan;
  const currentSubscriptionPrice = latestCompletedPayment
    ? (effectivePlan?.id &&
        latestCompletedPayment.subscriptionPlanId &&
        effectivePlan.id !== latestCompletedPayment.subscriptionPlanId &&
        typeof effectivePlan.price === 'number')
        ? Number(effectivePlan.price)
        : Number(latestCompletedPayment.amount) || Number(effectivePlan?.price) || 0
    : isPremium && typeof effectivePlan?.price === 'number'
      ? Number(effectivePlan.price)
      : 0;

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
    (o: any) => Boolean(o.isSent) || o.status === 'dispatched' || o.status === 'skipped'
  );
  const hasUnsentStickerOrder = physicalOrders.some(
    (o: any) => !o.isSent && o.status !== 'dispatched' && o.status !== 'skipped'
  );
  const hasRealOrderAddress = physicalOrders.some(
    (o: any) =>
      o.houseFlatBuilding &&
      o.houseFlatBuilding !== 'Address Pending' &&
      o.pincode &&
      o.pincode !== 'Pending' &&
      o.pincode !== '000000'
  );
  const hasAddressOnFile = Boolean(
    user.physicalStickerAddressCompleted ||
      (user.address && user.pincode && user.city) ||
      hasRealOrderAddress
  );

  let subscriptionType: 'New' | 'Renewed' | 'Granted' | 'None' = 'None';
  if (completedPayments.length > 1 || physicalOrders.length > 1) {
    subscriptionType = 'Renewed';
  } else if (completedPayments.length === 1) {
    subscriptionType = 'New';
  } else if (isPremium) {
    subscriptionType = 'Granted';
  }
  const isRenewal = subscriptionType === 'Renewed';
  const hasTakenSubscription =
    status === 'Active' || status === 'Expired' || completedPayments.length > 0 || isPremium;

  const planName = hasTakenSubscription
    ? (effectivePlan?.name || user.premiumGrantType || 'Premium').trim()
    : 'Not Subscribed';

  const physicalSubscriptionCount = Math.max(
    physicalOrders.length,
    physicalCompletedPayments.length,
    isCurrentPlanPhysical ? 1 : 0
  );
  const isPhysicalRenewal = isCurrentPlanPhysical && physicalSubscriptionCount >= 2;

  // Show active physical users who either have an open unsent order (1st time OR renewal) or no order created yet
  const needsPhysicalStickerToSend =
    status === 'Active' &&
    isCurrentPlanPhysical &&
    (hasUnsentStickerOrder || physicalOrders.length === 0);

  const isPendingPhysicalRenewal = needsPhysicalStickerToSend && physicalSubscriptionCount >= 2;

  return {
    isPremium,
    hasTakenSubscription,
    planName,
    planPrice: effectivePlan?.price ?? (isPremium && totalPaid > 0 ? totalPaid : 0),
    currentSubscriptionPrice,
    status,
    expiresAt: user.premiumExpiresAt ? new Date(user.premiumExpiresAt) : null,
    startedAt: new Date(startedAtSource),
    totalPaid,
    latestPayment,
    latestCompletedPayment,
    allPayments,
    completedPaymentsCount: completedPayments.length,
    subscriptionType,
    isRenewal,
    isCurrentPlanPhysical,
    isPhysicalRenewal,
    physicalSubscriptionCount,
    isPendingPhysicalRenewal,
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
  const [historyModalUser, setHistoryModalUser] = useState<UserType | null>(null);

  const getUserSubscriptionInfo = (user: UserType) => deriveUserSubscriptionInfo(user, subscriptions);

  // Dynamic filter lists
  const availablePlanNames = useMemo(() => {
    const map = new Map<string, string>();
    const addPlan = (raw?: string | null) => {
      if (!raw || typeof raw !== 'string') return;
      const trimmed = raw.trim();
      if (!trimmed || trimmed.toLowerCase() === 'not subscribed') return;
      const key = trimmed.toLowerCase();
      if (!map.has(key)) map.set(key, trimmed);
    };

    subscriptions.forEach(s => addPlan(s.name));
    // Also include every subscribed user's actual resolved plan name
    users.forEach(u => {
      const info = deriveUserSubscriptionInfo(u, subscriptions);
      if (info.hasTakenSubscription) {
        addPlan(info.planName);
      }
    });
    return Array.from(map.values()).sort((a, b) => a.localeCompare(b));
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
          // Match by resolved plan name (case-insensitive, trimmed)
          if (!info.hasTakenSubscription || info.planName.trim().toLowerCase() !== selectedPlan.trim().toLowerCase()) {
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
          return infoB.currentSubscriptionPrice - infoA.currentSubscriptionPrice;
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
      'Subscription Price (INR)',
      'Lifetime Total Paid (INR)',
      'Latest Payment Method',
      'Payment Status',
      'Joined Date',
    ];
    const rows = filteredUsers.map(user => {
      const info = getUserSubscriptionInfo(user);
      const stickerLabel = !info.isCurrentPlanPhysical
        ? 'Digital / N/A'
        : info.needsPhysicalStickerToSend
          ? info.isPendingPhysicalRenewal
            ? `Renewing (${formatOrdinal(info.physicalSubscriptionCount)} Time) - Ask User`
            : info.hasAddressOnFile
              ? 'Need to Send Physical QR'
              : 'Need to Send (Address Pending)'
          : info.hasSentStickerOrder
            ? info.isPhysicalRenewal
              ? 'Renewal · Sticker Handled'
              : 'Sticker Sent'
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
        info.currentSubscriptionPrice,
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
          title="Active Physical QR Sticker subscriptions (first-time & renewals) awaiting dispatch or renewal confirmation"
        >
          <Package size={15} />
          Need to Send Physical QR ({stats.needPhysicalStickerCount})
        </button>

        {quickFilter === 'physical_to_send' && (
          <span style={{ fontSize: '12px', color: '#92400e', fontWeight: '500' }}>
            Showing Physical QR subscriptions awaiting dispatch (including renewals to confirm with user)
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
                return info.hasTakenSubscription && info.planName.trim().toLowerCase() === planName.trim().toLowerCase();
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
            <option value="amount_desc">Subscription Price (High to Low)</option>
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
                <th style={{ padding: '16px 20px', color: '#64748b', fontSize: '13px', fontWeight: '600' }}>Subscription Price</th>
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
                                    {info.isPendingPhysicalRenewal
                                      ? `🔄 Renewing (${formatOrdinal(info.physicalSubscriptionCount)} Time) · Ask User`
                                      : info.hasAddressOnFile
                                        ? 'Physical QR · To Send'
                                        : 'Address Pending'}
                                  </span>
                                ) : info.hasSentStickerOrder ? (
                                  <span style={{
                                    background: info.isPhysicalRenewal ? '#f0fdfa' : '#f1f5f9',
                                    color: info.isPhysicalRenewal ? '#0f766e' : '#475569',
                                    border: `1px solid ${info.isPhysicalRenewal ? '#99f6e4' : '#cbd5e1'}`,
                                    padding: '2px 8px',
                                    borderRadius: '100px',
                                    fontSize: '11px',
                                    fontWeight: '600'
                                  }}>
                                    {info.isPhysicalRenewal ? 'Renewal · Sticker Handled' : 'Sticker Sent'}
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

                      {/* Subscription Price */}
                      <td style={{ padding: '16px 20px', fontSize: '13px' }}>
                        {info.currentSubscriptionPrice > 0 ? (
                          <div>
                            <span style={{ fontWeight: 'bold', color: '#0f172a' }}>₹{info.currentSubscriptionPrice.toFixed(2)}</span>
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
                          <button
                            type="button"
                            onClick={() => setHistoryModalUser(user)}
                            style={{
                              padding: '6px 12px',
                              background: '#eef2ff',
                              border: '1px solid #c7d2fe',
                              color: '#4338ca',
                              borderRadius: '6px',
                              cursor: 'pointer',
                              fontSize: '12px',
                              fontWeight: '600',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '5px'
                            }}
                            title="View full payment history"
                          >
                            <Eye size={13} />
                            View{info.allPayments.length > 0 ? ` (${info.allPayments.length})` : ''}
                          </button>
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

      {/* Full Payment History Modal */}
      {historyModalUser && (() => {
        const modalInfo = getUserSubscriptionInfo(historyModalUser);
        const modalPayments = modalInfo.allPayments;
        const modalUserName = historyModalUser.name
          ? `${historyModalUser.name} ${historyModalUser.lastName || ''}`.trim()
          : 'Unnamed User';

        return (
          <div
            onClick={() => setHistoryModalUser(null)}
            style={{
              position: 'fixed',
              inset: 0,
              background: 'rgba(15, 23, 42, 0.55)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: '20px',
              zIndex: 1000
            }}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              style={{
                background: 'white',
                borderRadius: '16px',
                width: '100%',
                maxWidth: '820px',
                maxHeight: '85vh',
                display: 'flex',
                flexDirection: 'column',
                overflow: 'hidden',
                boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.25)'
              }}
            >
              {/* Modal Header */}
              <div style={{ padding: '20px 24px', borderBottom: '1px solid #e2e8f0', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '16px' }}>
                <div>
                  <h3 style={{ margin: 0, color: '#0f172a', fontSize: '18px', display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <CreditCard size={18} color="#4f46e5" />
                    Full Payment History — {modalUserName}
                  </h3>
                  <div style={{ fontSize: '13px', color: '#64748b', marginTop: '4px' }}>
                    {historyModalUser.email} • Current Plan: <strong>{modalInfo.planName}</strong>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setHistoryModalUser(null)}
                  style={{
                    background: '#f1f5f9',
                    border: '1px solid #e2e8f0',
                    borderRadius: '8px',
                    width: '34px',
                    height: '34px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    cursor: 'pointer',
                    color: '#475569'
                  }}
                >
                  <X size={18} />
                </button>
              </div>

              {/* Summary Strip */}
              <div style={{ padding: '14px 24px', background: '#f8fafc', borderBottom: '1px solid #e2e8f0', display: 'flex', flexWrap: 'wrap', gap: '20px', fontSize: '13px' }}>
                <div>
                  <span style={{ color: '#64748b' }}>Current Subscription Price: </span>
                  <strong style={{ color: '#0f172a' }}>₹{modalInfo.currentSubscriptionPrice.toFixed(2)}</strong>
                </div>
                <div>
                  <span style={{ color: '#64748b' }}>Completed Payments: </span>
                  <strong style={{ color: '#059669' }}>{modalInfo.completedPaymentsCount}</strong>
                </div>
                <div>
                  <span style={{ color: '#64748b' }}>Lifetime Total Paid: </span>
                  <strong style={{ color: '#4338ca' }}>₹{modalInfo.totalPaid.toFixed(2)}</strong>
                </div>
              </div>

              {/* Modal Body */}
              <div style={{ padding: '20px 24px', overflowY: 'auto', flex: 1 }}>
                {modalPayments.length === 0 ? (
                  <div style={{ padding: '32px', textAlign: 'center', color: '#64748b', fontSize: '14px' }}>
                    No payment records found for this user.
                  </div>
                ) : (
                  <div style={{ overflowX: 'auto' }}>
                    <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '13px' }}>
                      <thead>
                        <tr style={{ background: '#f8fafc', borderBottom: '1px solid #e2e8f0' }}>
                          <th style={{ padding: '10px 12px', color: '#64748b', fontWeight: '600' }}>Date & Time</th>
                          <th style={{ padding: '10px 12px', color: '#64748b', fontWeight: '600' }}>Plan</th>
                          <th style={{ padding: '10px 12px', color: '#64748b', fontWeight: '600' }}>Amount</th>
                          <th style={{ padding: '10px 12px', color: '#64748b', fontWeight: '600' }}>Method</th>
                          <th style={{ padding: '10px 12px', color: '#64748b', fontWeight: '600' }}>Status</th>
                          <th style={{ padding: '10px 12px', color: '#64748b', fontWeight: '600' }}>Payment / Order ID</th>
                        </tr>
                      </thead>
                      <tbody>
                        {modalPayments.map((pay: any) => {
                          const matchedPlan =
                            pay.subscriptionPlan ||
                            subscriptions.find((s) => s.id === pay.subscriptionPlanId);
                          const statusColors =
                            pay.status === 'completed'
                              ? { bg: '#ecfdf5', text: '#059669' }
                              : pay.status === 'pending'
                                ? { bg: '#fefce8', text: '#a16207' }
                                : { bg: '#fef2f2', text: '#dc2626' };

                          return (
                            <tr key={pay.id} style={{ borderBottom: '1px solid #f1f5f9' }}>
                              <td style={{ padding: '10px 12px', color: '#334155', whiteSpace: 'nowrap' }}>
                                {new Date(pay.createdAt).toLocaleString(undefined, {
                                  year: 'numeric',
                                  month: 'short',
                                  day: 'numeric',
                                  hour: '2-digit',
                                  minute: '2-digit'
                                })}
                              </td>
                              <td style={{ padding: '10px 12px', fontWeight: '600', color: '#0f172a' }}>
                                {matchedPlan?.name || 'Subscription'}
                              </td>
                              <td style={{ padding: '10px 12px', fontWeight: '700', color: '#0f172a' }}>
                                ₹{(Number(pay.amount) || 0).toFixed(2)}
                              </td>
                              <td style={{ padding: '10px 12px', color: '#475569' }}>
                                {pay.method || 'N/A'}
                              </td>
                              <td style={{ padding: '10px 12px' }}>
                                <span style={{
                                  background: statusColors.bg,
                                  color: statusColors.text,
                                  padding: '3px 8px',
                                  borderRadius: '100px',
                                  fontSize: '11px',
                                  fontWeight: '700',
                                  textTransform: 'capitalize'
                                }}>
                                  {pay.status || 'unknown'}
                                </span>
                              </td>
                              <td style={{ padding: '10px 12px', color: '#64748b', fontFamily: 'monospace', fontSize: '12px' }}>
                                {pay.razorpayPaymentId || pay.razorpayOrderId || pay.id}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* Modal Footer */}
              <div style={{ padding: '14px 24px', borderTop: '1px solid #e2e8f0', display: 'flex', justifyContent: 'flex-end', gap: '10px', background: '#f8fafc' }}>
                {onSelectUser && (
                  <button
                    type="button"
                    onClick={() => {
                      const targetUser = historyModalUser;
                      setHistoryModalUser(null);
                      onSelectUser(targetUser);
                    }}
                    style={{
                      padding: '8px 16px',
                      background: '#4f46e5',
                      color: 'white',
                      border: 'none',
                      borderRadius: '8px',
                      fontSize: '13px',
                      fontWeight: '600',
                      cursor: 'pointer'
                    }}
                  >
                    Open Full Manage View
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setHistoryModalUser(null)}
                  style={{
                    padding: '8px 16px',
                    background: 'white',
                    color: '#334155',
                    border: '1px solid #cbd5e1',
                    borderRadius: '8px',
                    fontSize: '13px',
                    fontWeight: '600',
                    cursor: 'pointer'
                  }}
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        );
      })()}
    </>
  );
}
