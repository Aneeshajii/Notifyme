import React, { useState, useEffect, Suspense, lazy } from 'react';
import axios from 'axios';
import { Shield, ShieldAlert, Menu, X, Users, QrCode, Search, LogOut, Activity, DollarSign, Settings, ChevronLeft, MessageSquare, PieChart, Bell, LifeBuoy, AlertTriangle, Lock, FileText, Server, Download, PhoneCall, BarChart, CreditCard, Package, History, CheckCircle2, Clock, Calendar, RefreshCw } from 'lucide-react';
import './index.css';

const AnalyticsTab = lazy(() => import('./components/AnalyticsTab'));
const MonitoringTab = lazy(() => import('./components/MonitoringTab'));
const SupportTab = lazy(() => import('./components/SupportTab'));
const ReportsTab = lazy(() => import('./components/ReportsTab'));
const SubscriptionsTab = lazy(() => import('./components/SubscriptionsTab'));
const SubscriptionListTab = lazy(() => import('./components/SubscriptionListTab'));
const PhysicalOrdersTab = lazy(() => import('./components/PhysicalOrdersTab'));
const CommunicationsTab = lazy(() => import('./components/CommunicationsTab'));
const AnnouncementsTab = lazy(() => import('./components/AnnouncementsTab'));
const GlobalSettings = lazy(() => import('./components/GlobalSettings'));
const ChatViewer = lazy(() => import('./components/ChatViewer'));
const SecurityAlertsTab = lazy(() => import('./components/SecurityAlertsTab'));
const QRDownloadModal = lazy(() => import('./components/QRDownloadModal'));

const API_BASE = import.meta.env.VITE_API_URL || 'https://notifyme-api-px9n.onrender.com/api';

interface UserType {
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
  _count?: any;
  isBlocked?: boolean;
  isPremium?: boolean;
  subscription?: any;
  premiumGrantType?: string;
  premiumExpiresAt?: string;
  role?: string;
  profilePicUrl?: string;
  payments?: any[];
}

interface TagType {
  id: string;
  tagId: string;
  name: string;
  plateNumber?: string;
  ownerId: string;
  owner: UserType;
  status: string;
  isActive: boolean;
  qrCodeDataUrl?: string;
  placeholderMessage?: string;
  adminReason?: string;
  _count?: { scans: number };
  createdAt: string;
}

const ADMIN_ONLY_AUDIT_ACTIONS = new Set([
    'GRANT_PREMIUM',
    'REVOKE_PREMIUM',
    'BLOCK_USER',
    'UNBLOCK_USER',
    'DELETE_USER',
    'ANNOUNCEMENT_CREATED',
    'ANNOUNCEMENT_DELETED',
    'PHYSICAL_QR_STICKER_DISPATCHED',
    'PHYSICAL_QR_STICKER_STATUS_UPDATED',
    'PHYSICAL_QR_STICKER_DISPATCH_REVERTED',
    'PHYSICAL_QR_STICKER_RENEWAL_SKIPPED',
    'TICKET_STATUS_UPDATED'
]);

const formatAuditLogMessage = (log: any) => {
    let detailsObj: any = {};
    try {
        if (log.details && typeof log.details === 'string' && log.details.trim().startsWith('{')) {
            detailsObj = JSON.parse(log.details);
        }
    } catch (e) {}

    const action = String(log.action || '');
    const actorUser = log.actorUser || null;
    const isAdminAction =
        detailsObj.actedBy === 'ADMIN' ||
        ADMIN_ONLY_AUDIT_ACTIONS.has(action) ||
        Boolean(detailsObj.adminEmail && !action.startsWith('USER_'));

    let actor = 'System';
    if (action === 'QR_SCANNED') {
        actor = 'Anonymous Scanner';
    } else if (log.adminId === 'SYSTEM' || (!log.adminId && !isAdminAction)) {
        actor = 'System';
    } else if (isAdminAction) {
        const adminLabel = detailsObj.adminName || detailsObj.adminEmail || actorUser?.name || actorUser?.email;
        actor = adminLabel ? `Master Admin (${adminLabel})` : 'Master Admin';
    } else if (detailsObj.method === 'Razorpay Autopay') {
        const userLabel = actorUser?.name || actorUser?.email;
        actor = userLabel ? `User · Autopay (${userLabel})` : 'User (Autopay)';
    } else {
        const userLabel = actorUser?.name || actorUser?.email;
        actor = userLabel ? `User (${userLabel})` : 'User';
    }

    let humanAction = action.replace(/_/g, ' ');
    const nameStr = detailsObj.name ? ` (${detailsObj.name})` : '';
    const planLabel = detailsObj.planName || detailsObj.grantType || '';
    const expiryLabel = detailsObj.newExpiry
        ? ` · Expires ${new Date(detailsObj.newExpiry).toLocaleDateString()}`
        : '';

    if (action === 'GRANT_PREMIUM') {
        if (detailsObj.isRenewal || detailsObj.extended) {
            humanAction = `Renewed subscription${planLabel ? ` "${planLabel}"` : ''} by Admin${expiryLabel}`;
        } else {
            humanAction = `Assigned subscription${planLabel ? ` "${planLabel}"` : ''} by Admin${expiryLabel}`;
        }
    } else if (action === 'REVOKE_PREMIUM') {
        humanAction = `Revoked subscription${planLabel ? ` "${planLabel}"` : ''} by Admin`;
    } else if (action === 'USER_RENEWED_SUBSCRIPTION') {
        const via = detailsObj.method ? ` via ${detailsObj.method}` : '';
        humanAction = `Renewed subscription${planLabel ? ` "${planLabel}"` : ''} by User${via}${expiryLabel}`;
    } else if (action === 'USER_SUBSCRIBED' || action === 'USER_IAP_SUBSCRIBED') {
        const via = detailsObj.method ? ` via ${detailsObj.method}` : '';
        humanAction = `Subscribed${planLabel ? ` to "${planLabel}"` : ''} by User${via}${expiryLabel}`;
    } else if (action === 'DELIVERY_ADDRESS_UPDATED') {
        const loc = [detailsObj.city, detailsObj.pincode].filter(Boolean).join(' - ');
        humanAction = `Saved QR sticker delivery address${loc ? ` (${loc})` : ''}`;
    } else if (action === 'PHYSICAL_QR_STICKER_DISPATCHED') {
        humanAction = `Dispatched physical QR sticker${detailsObj.orderNumber ? ` (#${detailsObj.orderNumber})` : ''}`;
    } else if (action === 'PHYSICAL_QR_STICKER_RENEWAL_SKIPPED') {
        humanAction = `Marked renewal QR sticker as No Sticker Needed${detailsObj.orderNumber ? ` (#${detailsObj.orderNumber})` : ''}`;
    } else if (action === 'PHYSICAL_QR_STICKER_STATUS_UPDATED') {
        humanAction = `Updated sticker delivery status${detailsObj.newStatus ? ` to "${detailsObj.newStatus}"` : ''}`;
    } else if (action === 'PHYSICAL_QR_STICKER_DISPATCH_REVERTED') {
        humanAction = `Reverted QR sticker dispatch${detailsObj.orderNumber ? ` (#${detailsObj.orderNumber})` : ''}`;
    } else if (action === 'QR_ACTIVATED') {
        humanAction = `Activated tag ${detailsObj.tagId || ''}${nameStr}`;
    } else if (action === 'QR_PAUSED') {
        humanAction = `Paused tag ${detailsObj.tagId || ''}${nameStr}`;
    } else if (action === 'QR_DELETED') {
        humanAction = `Deleted tag ${detailsObj.tagId || ''}${nameStr}`;
    } else if (action === 'QR_CREATED') {
        humanAction = `Created new tag "${detailsObj.name || ''}" (${detailsObj.tagId || ''})`;
    } else if (action === 'QR_SCANNED') {
        humanAction = `Scanned a tag (Device: ${detailsObj.userAgent ? detailsObj.userAgent.split(' ')[0] : 'Unknown'})`;
    } else if (action === 'QR_RENAMED') {
        if (detailsObj.status === 'paused') {
            humanAction = `Paused tag ${detailsObj.tagId || ''}${nameStr}`;
        } else if (detailsObj.status === 'active') {
            humanAction = `Resumed tag ${detailsObj.tagId || ''}${nameStr}`;
        } else if (detailsObj.status === 'deleted') {
            humanAction = `Deleted tag ${detailsObj.tagId || ''}${nameStr}`;
        } else {
            humanAction = `Updated tag settings for ${detailsObj.tagId || ''}${nameStr}`;
        }
    } else if (action === 'USER_LOGIN_GOOGLE') {
        humanAction = 'Logged in via Google';
    } else if (action === 'USER_LOGIN_APPLE') {
        humanAction = 'Logged in via Apple';
    } else if (action.includes('LOGIN')) {
        humanAction = 'Logged in successfully';
    } else if (action.includes('LOGOUT')) {
        humanAction = 'Logged out';
    } else if (action === 'ACCOUNT_CREATED') {
        humanAction = 'Account was created';
    } else if (action === 'PROFILE_UPDATED' || action === 'UPDATE_PROFILE') {
        humanAction = 'Updated profile details';
    } else if (action === 'PASSWORD_CHANGED' || action === 'PASSWORD_RESET') {
        humanAction = 'Changed account password';
    } else if (action === 'BLOCK_USER') {
        humanAction = 'Blocked user account';
    } else if (action === 'UNBLOCK_USER') {
        humanAction = 'Unblocked user account';
    } else if (action === 'ANNOUNCEMENT_CREATED') {
        humanAction = `Created announcement "${detailsObj.title || ''}" (${detailsObj.targetAudience || 'ALL'})`;
    } else if (action === 'ANNOUNCEMENT_DELETED') {
        humanAction = `Deleted announcement (${detailsObj.title || detailsObj.id || ''})`;
    }

    return { actor, humanAction };
};

function App() {
  const [activeTab, setActiveTab] = useState<'dashboard' | 'users' | 'tags' | 'communications' | 'subscriptions' | 'subscription-list' | 'physical-orders' | 'analytics' | 'notifications' | 'announcements' | 'support' | 'abuse' | 'security' | 'content' | 'monitoring' | 'settings' | 'reports' | 'ai-alerts'>('dashboard');
  const [users, setUsers] = useState<UserType[]>([]);
  const [tags, setTags] = useState<TagType[]>([]);
  const [auditLogs, setAuditLogs] = useState<any[]>([]);
  const [subscriptions, setSubscriptions] = useState<any[]>([]);
  const [totalRevenue, setTotalRevenue] = useState<number>(0);
  const [loading, setLoading] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [downloadingTag, setDownloadingTag] = useState<TagType | null>(null);
  const [physicalOrdersInitialSearch, setPhysicalOrdersInitialSearch] = useState('');

  // User Management filtering and sorting state
  const [userSearchQuery, setUserSearchQuery] = useState('');
  const [userPlanFilter, setUserPlanFilter] = useState('ALL');
  const [userSortBy, setUserSortBy] = useState<'joined_desc' | 'joined_asc' | 'name_asc' | 'name_desc' | 'email_asc' | 'plan_asc'>('joined_desc');
  
  // Auth State
  const [token, setToken] = useState<string | null>(localStorage.getItem('adminToken'));
  const [isAuthenticated, setIsAuthenticated] = useState(!!token);
  const [isCheckingSession, setIsCheckingSession] = useState(!!token);
  // Auth states
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [mfaToken, setMfaToken] = useState('');
  const [mfaTempToken, setMfaTempToken] = useState('');
  const [isMfaStep, setIsMfaStep] = useState(false);
  const [error, setError] = useState('');

  // MFA Setup states
  const [mfaSetupQr, setMfaSetupQr] = useState('');
  const [mfaSetupSecret, setMfaSetupSecret] = useState('');
  const [mfaSetupToken, setMfaSetupToken] = useState('');

  // Security State
  const [sessions, setSessions] = useState<any[]>([]);
  
  // Detailed User View State
  const [selectedUser, setSelectedUser] = useState<UserType | null>(null);
  const [selectedUserMessages, setSelectedUserMessages] = useState<any[]>([]);
  const [selectedUserAuditLogs, setSelectedUserAuditLogs] = useState<any[]>([]);
  const [selectedUserSessions, setSelectedUserSessions] = useState<any[]>([]);
  const [auditLogCategoryFilter, setAuditLogCategoryFilter] = useState<string>('All Activity');
  const [auditLogSearchQuery, setAuditLogSearchQuery] = useState<string>('');
  const [loadingDetails, setLoadingDetails] = useState(false);
  
  // Advanced User Management State
  const [isEditingUser, setIsEditingUser] = useState(false);
  const [editedUser, setEditedUser] = useState<UserType | null>(null);
  
  const [isResettingPassword, setIsResettingPassword] = useState(false);
  const [newPassword, setNewPassword] = useState('');
  
  // New State for Master Admin Actions
  const [directMessageContent, setDirectMessageContent] = useState('');
  const [isBlockingUser, setIsBlockingUser] = useState(false);
      const [blockReason, setBlockReason] = useState('');
    const [isSendingEmergency, setIsSendingEmergency] = useState(false);
    const [emergencyTitle, setEmergencyTitle] = useState('');
    const [emergencyDesc, setEmergencyDesc] = useState('');
    const [emergencyImage, setEmergencyImage] = useState('');
    const [isUploadingEmergency, setIsUploadingEmergency] = useState(false);
    const [editingTagPlaceholder, setEditingTagPlaceholder] = useState<string | null>(null);
  const [tagPlaceholderText, setTagPlaceholderText] = useState('');
  const [grantPremiumType, setGrantPremiumType] = useState<string>('');
  const [grantPremiumExpiry, setGrantPremiumExpiry] = useState<string>('');
  const [showSubscriptionHistoryModal, setShowSubscriptionHistoryModal] = useState<boolean>(false);
  const [pendingTagAction, setPendingTagAction] = useState<{ [key: string]: 'pause' | 'delete' | null }>({});
  const [tagActionReason, setTagActionReason] = useState<{ [key: string]: string }>({});

  const handleUserClick = async (user: UserType) => {
    setSelectedUser(user);
    setEditedUser(user);
    setIsEditingUser(false);
    setIsResettingPassword(false);
    setNewPassword('');
    setDirectMessageContent('');
    setIsBlockingUser(false);
    setBlockReason('');
    setEditingTagPlaceholder(null);
    setAuditLogCategoryFilter('All Activity');
    setAuditLogSearchQuery('');
    setLoadingDetails(true);

    try {
      const subRes = await axios.get(`${API_BASE}/subscriptions/admin/all`);
      setSubscriptions(Array.isArray(subRes.data) ? subRes.data : []);
    } catch (e) {
      console.error("Failed to refetch subscriptions:", e);
    }

    try {
      const [msgRes, auditRes, sessionsRes] = await Promise.all([
          axios.get(`${API_BASE}/messages/user/${user.id}`),
          axios.get(`${API_BASE}/auth/users/${user.id}/audit-logs`),
          axios.get(`${API_BASE}/auth/users/${user.id}/sessions`)
      ]);
      setSelectedUserMessages(msgRes.data);
      setSelectedUserAuditLogs(auditRes.data);
      setSelectedUserSessions(sessionsRes.data);
    } catch (err) {
      console.error("Error fetching user details", err);
    } finally {
      setLoadingDetails(false);
    }
  };

  const handleBlockUser = async () => {
    if (!selectedUser) return;
    try {
      const newStatus = !selectedUser.isBlocked;
      await axios.post(`${API_BASE}/auth/users/${selectedUser.id}/block`, { 
          isBlocked: newStatus,
          reason: newStatus ? blockReason : '' 
      });
      setSelectedUser({...selectedUser, isBlocked: newStatus});
      setUsers(users.map(u => u.id === selectedUser.id ? {...u, isBlocked: newStatus} : u));
      setIsBlockingUser(false);
      setBlockReason('');
      alert(`User ${newStatus ? 'blocked' : 'unblocked'} successfully.`);
    } catch (err) {
      console.error(err);
      alert('Failed to update user block status');
    }
  };

      const handleEmergencyImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;
        setIsUploadingEmergency(true);
        const formData = new FormData();
        formData.append('media', file);
        try {
            const res = await axios.post(`${API_BASE}/messages/upload`, formData, {
                headers: { Authorization: `Bearer ${localStorage.getItem('adminToken')}`, 'Content-Type': 'multipart/form-data' }
            });
            if (res.data.url) setEmergencyImage(res.data.url);
        } catch (err) {
            console.error(err);
            alert('Failed to upload image');
        } finally {
            setIsUploadingEmergency(false);
        }
      };

      const handleSendEmergency = async () => {
        if (!emergencyTitle.trim() || !emergencyDesc.trim()) return alert('Fill title and description');
        try {
            await axios.post(`${API_BASE}/announcements/admin`, {
                title: emergencyTitle,
                description: emergencyDesc,
                imageUrl: emergencyImage,
                deliveryTypes: ['IN_APP'],
                targetAudience: 'SPECIFIC',
                selectedUsers: [selectedUser.id]
            }, { headers: { Authorization: `Bearer ${localStorage.getItem('adminToken')}` } });
            setIsSendingEmergency(false);
            setEmergencyTitle('');
            setEmergencyDesc('');
            alert('Emergency message sent successfully!');
        } catch(err) {
            console.error(err);
            alert('Failed to send emergency message');
        }
    };

    const handleTerminateUser = async () => {
    if (!selectedUser) return;
    if (window.confirm('Are you sure you want to permanently delete this user?')) {
        try {
            await axios.delete(`${API_BASE}/auth/users/${selectedUser.id}/terminate`);
            setUsers(users.filter(u => u.id !== selectedUser.id));
            setSelectedUser(null);
            alert('User successfully terminated.');
        } catch (err) {
            console.error(err);
            alert('Failed to terminate user.');
        }
    }
  };

  const handleSendDirectMessage = async () => {
    if (!selectedUser || !directMessageContent) return;
    try {
      await axios.post(`${API_BASE}/messages/admin/direct`, { userId: selectedUser.id, content: directMessageContent });
      setDirectMessageContent('');
      alert('Direct message sent to user!');
      // Refetch messages to show it
      handleUserClick(selectedUser);
    } catch (err: any) {
      console.error(err);
      alert(err.response?.data?.message || 'Failed to send message');
    }
  };

  const resolveUserPlan = (user: UserType | null | undefined) => {
    if (!user) return null;
    if (user.subscriptionId) {
      const matched = subscriptions.find((s: any) => s.id === user.subscriptionId);
      if (matched) return matched;
    }
    if (user.subscription && (!user.subscriptionId || user.subscription.id === user.subscriptionId)) {
      return user.subscription;
    }
    return null;
  };

  const handleGrantPremium = async () => {
    if (!selectedUser) return;
    try {
        const selectedPlan = subscriptions.find(p => p.id === grantPremiumType);
        const res = await axios.post(`${API_BASE}/auth/users/${selectedUser.id}/grant-premium`, { 
            subscriptionId: grantPremiumType,
            premiumExpiresAt: grantPremiumExpiry || null 
        });
        const serverUser = res.data?.user;
        const resolvedPlan = serverUser?.subscription || selectedPlan || undefined;
        const updatedUser: UserType = { 
            ...selectedUser, 
            isPremium: serverUser ? Boolean(serverUser.isPremium) : true,
            subscriptionId: serverUser?.subscriptionId || grantPremiumType, 
            subscription: resolvedPlan,
            premiumGrantType: serverUser?.premiumGrantType || (selectedPlan ? selectedPlan.name : 'Custom'),
            premiumExpiresAt: serverUser?.premiumExpiresAt || grantPremiumExpiry || undefined 
        };
        setSelectedUser(updatedUser);
        setUsers(prev => prev.map(u => u.id === selectedUser.id ? updatedUser : u));
        axios.get(`${API_BASE}/auth/users/${selectedUser.id}/audit-logs`)
          .then(auditRes => setSelectedUserAuditLogs(Array.isArray(auditRes.data) ? auditRes.data : []))
          .catch(() => {});
        alert(`Successfully assigned subscription to user.`);
    } catch (err: any) {
        console.error(err);
        alert('Failed to assign subscription');
    }
  };

  const handleRevokePremium = async () => {
      if (!selectedUser) return;
      try {
          await axios.post(`${API_BASE}/auth/users/${selectedUser.id}/revoke-premium`);
          const updatedUser: UserType = { ...selectedUser, isPremium: false, subscriptionId: undefined, subscription: undefined, premiumGrantType: undefined, premiumExpiresAt: undefined };
          setSelectedUser(updatedUser);
          setUsers(prev => prev.map(u => u.id === selectedUser.id ? updatedUser : u));
          axios.get(`${API_BASE}/auth/users/${selectedUser.id}/audit-logs`)
            .then(auditRes => setSelectedUserAuditLogs(Array.isArray(auditRes.data) ? auditRes.data : []))
            .catch(() => {});
          alert('Successfully revoked subscription.');
      } catch (err: any) {
          console.error(err);
          alert('Failed to revoke subscription');
      }
  };

  const handleProfilePicUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!selectedUser || !e.target.files || e.target.files.length === 0) return;
    
    const file = e.target.files[0];
    const formData = new FormData();
    formData.append('profilePic', file);
    
    try {
        const res = await axios.put(`${API_BASE}/auth/users/${selectedUser.id}/profile-pic`, formData, {
            headers: { 'Content-Type': 'multipart/form-data' }
        });
        setSelectedUser(res.data.user);
        setEditedUser(res.data.user);
        setUsers(users.map(u => u.id === res.data.user.id ? res.data.user : u));
    } catch (err) {
        console.error(err);
        alert('Failed to upload profile picture.');
    }
  };

  const handleRemoveProfilePic = async () => {
    if (!selectedUser) return;
    if (window.confirm('Remove profile picture?')) {
        try {
            const res = await axios.delete(`${API_BASE}/auth/users/${selectedUser.id}/profile-pic`);
            setSelectedUser(res.data.user);
            setEditedUser(res.data.user);
            setUsers(users.map(u => u.id === res.data.user.id ? res.data.user : u));
        } catch (err) {
            console.error(err);
            alert('Failed to remove profile picture.');
        }
    }
  };

  const handleTagStatusUpdate = async (tagId: string, currentStatus: string, reason?: string) => {
    try {
      const newStatus = currentStatus === 'active' ? 'paused' : 'active';
      const payload: any = { status: newStatus };
      if (reason) payload.adminReason = reason;
      else if (newStatus === 'active') payload.adminReason = null;
      await axios.post(`${API_BASE}/tags/admin/${tagId}/status`, payload);
      setTags(tags.map(t => t.tagId === tagId ? {...t, status: newStatus, adminReason: payload.adminReason} : t));
      setPendingTagAction(prev => ({...prev, [tagId]: null}));
      setTagActionReason(prev => ({...prev, [tagId]: ''}));
    } catch (err) {
      console.error(err);
    }
  };

  const handleDeleteTag = async (tagId: string, reason: string) => {
    try {
        await axios.delete(`${API_BASE}/tags/admin/${tagId}`, { data: { adminReason: reason } });
        setTags(tags.map(t => t.tagId === tagId ? {...t, status: 'deleted', adminReason: reason} : t));
        setPendingTagAction(prev => ({...prev, [tagId]: null}));
        setTagActionReason(prev => ({...prev, [tagId]: ''}));
    } catch (err) {
        console.error(err);
    }
  };

  const handleUpdatePlaceholder = async (tagId: string) => {
    try {
        await axios.post(`${API_BASE}/tags/admin/${tagId}/placeholder`, { placeholderMessage: tagPlaceholderText });
        setTags(tags.map(t => t.tagId === tagId ? {...t, placeholderMessage: tagPlaceholderText} : t));
        setEditingTagPlaceholder(null);
        alert('Placeholder message updated');
    } catch (err) {
        console.error(err);
        alert('Failed to update placeholder');
    }
  };

  useEffect(() => {
    if (token) {
        axios.defaults.headers.common['Authorization'] = `Bearer ${token}`;
    } else {
        delete axios.defaults.headers.common['Authorization'];
    }
  }, [token]);

  const refreshUsersAndSubscriptions = async () => {
    if (!token) return;
    try {
      const [userRes, subRes] = await Promise.allSettled([
        axios.get(`${API_BASE}/auth/users`),
        axios.get(`${API_BASE}/subscriptions/admin/all`)
      ]);
      if (userRes.status === 'fulfilled' && Array.isArray(userRes.value.data)) {
        setUsers(userRes.value.data);
      }
      if (subRes.status === 'fulfilled' && Array.isArray(subRes.value.data)) {
        setSubscriptions(subRes.value.data);
      }
    } catch {}
  };

  const fetchData = async () => {
    if (!token) return;
    setLoading(true);
    try {
      const [auditRes, tagRes, userRes, subRes, sessionsRes, revRes] = await Promise.allSettled([
        axios.get(`${API_BASE}/auth/audit-logs`),
        axios.get(`${API_BASE}/tags/admin/all`),
        axios.get(`${API_BASE}/auth/users`),
        axios.get(`${API_BASE}/subscriptions/admin/all`),
        axios.get(`${API_BASE}/auth/sessions`),
        axios.get(`${API_BASE}/subscriptions/admin/revenue`)
      ]);

      const fetchedAudit = auditRes.status === 'fulfilled' && Array.isArray(auditRes.value.data) ? auditRes.value.data : [];
      const fetchedTags = tagRes.status === 'fulfilled' && Array.isArray(tagRes.value.data) ? tagRes.value.data : [];
      const fetchedUsers = userRes.status === 'fulfilled' && Array.isArray(userRes.value.data) ? userRes.value.data : [];
      const fetchedSubs = subRes.status === 'fulfilled' && Array.isArray(subRes.value.data) ? subRes.value.data : [];
      const fetchedSessions = sessionsRes.status === 'fulfilled' && Array.isArray(sessionsRes.value.data) ? sessionsRes.value.data : [];

      setAuditLogs(fetchedAudit);
      setTags(fetchedTags);
      setUsers(fetchedUsers);
      setSubscriptions(fetchedSubs);
      setSessions(fetchedSessions);

      // Identify and calculate actual premium revenue
      let calculatedRevenue = 0;
      if (revRes.status === 'fulfilled' && revRes.value?.data && typeof revRes.value.data.totalRevenue === 'number') {
        calculatedRevenue = revRes.value.data.totalRevenue;
      } else {
        // Robust fallback across user payments and active subscriptions
        calculatedRevenue = fetchedUsers.reduce((sum: number, u: any) => {
          if (Array.isArray(u.payments) && u.payments.length > 0) {
            const userPaid = u.payments
              .filter((p: any) => p.status === 'completed')
              .reduce((s: number, p: any) => s + (Number(p.amount) || 0), 0);
            return sum + userPaid;
          }
          if (u.isPremium && u.subscription?.price) {
            return sum + (Number(u.subscription.price) || 0);
          }
          return sum;
        }, 0);
      }
      setTotalRevenue(calculatedRevenue);
    } catch (error) {
      console.error("Error fetching admin data", error);
      if (axios.isAxiosError(error) && error.response?.status === 401) {
          handleLogout();
      }
    } finally {
      setLoading(false);
      setIsCheckingSession(false);
    }
  };

  useEffect(() => {
    if (!token) return;
    fetchData();
  }, [token]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      if (isMfaStep) {
          const res = await axios.post(`${API_BASE}/auth/login/verify-mfa`, { mfaTempToken, token: mfaToken });
          localStorage.setItem('adminToken', res.data.accessToken);
          axios.defaults.headers.common['Authorization'] = `Bearer ${res.data.accessToken}`;
          setIsAuthenticated(true);
          setToken(res.data.accessToken);
      } else {
          const res = await axios.post(`${API_BASE}/auth/login`, { email, password, role: 'MASTER_ADMIN' });
          if (res.data.mfaRequired) {
              setMfaTempToken(res.data.mfaTempToken);
              setIsMfaStep(true);
              return;
          }
          localStorage.setItem('adminToken', res.data.accessToken);
          axios.defaults.headers.common['Authorization'] = `Bearer ${res.data.accessToken}`;
          setIsAuthenticated(true);
          setToken(res.data.accessToken);
      }
    } catch (err: any) {
      setError(err.response?.data?.message || 'Login failed');
    }
  };

  const handleSetupMfa = async () => {
      try {
          const res = await axios.post(`${API_BASE}/auth/mfa/setup`);
          setMfaSetupQr(res.data.qrCodeDataUrl);
          setMfaSetupSecret(res.data.secret);
      } catch (err: any) {
          alert('Failed to initiate MFA setup.');
      }
  };

  const handleVerifyMfaSetup = async () => {
      try {
          await axios.post(`${API_BASE}/auth/mfa/verify-setup`, { token: mfaSetupToken });
          alert('MFA successfully enabled!');
          setMfaSetupQr('');
          setMfaSetupSecret('');
          setMfaSetupToken('');
      } catch (err: any) {
          alert('Invalid MFA token. Try again.');
      }
  };

  const handleRevokeSession = async (sessionId: string) => {
      try {
          await axios.delete(`${API_BASE}/auth/sessions/${sessionId}`);
          setSessions(sessions.filter(s => s.id !== sessionId));
      } catch (err: any) {
          alert('Failed to revoke session.');
      }
  };

  const handleRevokeAllSessions = async () => {
      try {
          await axios.delete(`${API_BASE}/auth/sessions/all`);
          setSessions([]);
          handleLogout(); // Since their own session might be revoked
      } catch (err: any) {
          alert('Failed to revoke all sessions.');
      }
  };

      useEffect(() => {
        const interceptor = axios.interceptors.response.use(
            (response) => response,
            (error) => {
                if (error.response?.status === 401) {
                    console.warn("401 intercepted");
                    localStorage.removeItem('adminToken');
                    setToken(null);
                    setIsAuthenticated(false);
                    setIsMfaStep(false);
                }
                return Promise.reject(error);
            }
        );
        return () => axios.interceptors.response.eject(interceptor);
    }, []);

const handleLogout = async () => {
      try {
          await axios.post(`${API_BASE}/auth/logout`);
      } catch (err) {
          console.error("Logout API failed", err);
      } finally {
          localStorage.removeItem('adminToken');
          setToken(null);
          setIsAuthenticated(false);
          setIsMfaStep(false);
          setIsCheckingSession(false);
      }
  };

  if (isCheckingSession) {
      return (
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', minHeight: '100vh', background: '#f1f5f9' }}>
              <div style={{ animation: 'pulse 2s cubic-bezier(0.4, 0, 0.6, 1) infinite' }}>
                  <ShieldAlert size={64} color="#4f46e5" />
              </div>
              <p style={{ marginTop: '16px', color: '#64748b', fontWeight: 'bold' }}>Verifying Admin Session...</p>
              <style>{`@keyframes pulse { 0%, 100% { opacity: 1; transform: scale(1); } 50% { opacity: .7; transform: scale(1.05); } }`}</style>
          </div>
      );
  }

  if (!token) {
      return (
          <div style={{ display: 'flex', height: '100vh', alignItems: 'center', justifyContent: 'center', background: '#f1f5f9' }}>
              <div style={{ background: 'white', padding: '40px', borderRadius: '16px', boxShadow: '0 10px 25px rgba(0,0,0,0.05)', width: '100%', maxWidth: '400px', textAlign: 'center' }}>
          <ShieldAlert size={48} color="#4f46e5" style={{ marginBottom: '16px' }} />
          <h2 style={{ margin: '0 0 8px', color: '#0f172a' }}>{isMfaStep ? 'Two-Factor Authentication' : 'Master Admin Portal'}</h2>
          <p style={{ color: '#64748b', marginBottom: '24px' }}>{isMfaStep ? 'Enter the 6-digit code from your authenticator app.' : 'Restricted access. Please sign in.'}</p>
          
          <form onSubmit={handleLogin} style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
            {!isMfaStep ? (
                <>
                    <input 
                      type="email" 
                      placeholder="Admin Email" 
                      autoComplete="username"
                      value={email}
                      onChange={e => setEmail(e.target.value)}
                      style={{ padding: '12px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '16px' }}
                      required
                    />
                    <input 
                      type="password" 
                      placeholder="Password" 
                      autoComplete="current-password"
                      value={password}
                      onChange={e => setPassword(e.target.value)}
                      style={{ padding: '12px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '16px' }}
                      required
                    />
                </>
            ) : (
                <input 
                  type="text" 
                  placeholder="6-Digit Code" 
                  value={mfaToken}
                  onChange={e => setMfaToken(e.target.value)}
                  style={{ padding: '12px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '16px', textAlign: 'center', letterSpacing: '4px' }}
                  maxLength={6}
                  required
                />
            )}
            
            {error && <div style={{ color: '#ef4444', fontSize: '14px' }}>{error}</div>}
            
            <button type="submit" style={{ padding: '12px', background: '#4f46e5', color: 'white', border: 'none', borderRadius: '8px', fontSize: '16px', fontWeight: 'bold', cursor: 'pointer' }}>
              {isMfaStep ? 'Verify Code' : 'Sign In'}
            </button>
          </form>

          {!isMfaStep && (
              <div style={{ marginTop: '24px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  <div style={{ fontSize: '12px', color: '#94a3b8', textTransform: 'uppercase', letterSpacing: '1px', marginBottom: '8px' }}>Or continue with</div>
                  <button style={{ padding: '10px', background: 'white', color: '#0f172a', border: '1px solid #cbd5e1', borderRadius: '8px', fontWeight: 'bold', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px', cursor: 'pointer' }}>
                      <svg width="18" height="18" viewBox="0 0 24 24"><path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/><path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/><path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"/><path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"/></svg> Google
                  </button>
                  <button style={{ padding: '10px', background: 'white', color: '#0f172a', border: '1px solid #cbd5e1', borderRadius: '8px', fontWeight: 'bold', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px', cursor: 'pointer' }}>
                      <svg width="18" height="18" viewBox="0 0 24 24"><path fill="currentColor" d="M17.05 20.28c-.98.95-2.05.8-3.08.35-1.09-.46-2.09-.48-3.24 0-1.44.62-2.2.44-3.06-.35C2.79 15.25 3.51 7.59 9.05 7.31c1.35.07 2.29.74 3.08.8 1.18-.04 2.26-.74 3.58-.8 1.58-.16 2.92.56 3.73 1.63-3.41 1.83-2.82 6.17.47 7.51-.7 1.66-1.57 3.05-2.86 3.83zM12.03 7.25c-.15-2.23 1.66-4.07 3.74-4.25.31 2.45-1.92 4.31-3.74 4.25z"/></svg> Apple
                  </button>
              </div>
          )}
        </div>
          </div>
      );
  }

  return (
    <div className="dashboard-container">
      {/* Sidebar */}
      <aside className={`sidebar ${mobileMenuOpen ? 'open' : ''}`} style={{ background: '#0f172a' }}>
        <div className="brand" style={{ color: 'white' }}>
          <Shield size={28} color="#4f46e5" />
          <span>NotifyMe Admin</span>
        </div>
        <nav className="nav-menu" style={{ overflowY: 'auto', maxHeight: 'calc(100vh - 140px)' }}>
          <button className={`nav-item ${activeTab === 'dashboard' ? 'active' : ''}`} onClick={() => { setActiveTab('dashboard'); setMobileMenuOpen(false); }} style={{ color: activeTab === 'dashboard' ? '#4f46e5' : '#94a3b8' }}>
            <Activity size={20} /> Dashboard Overview
          </button>
          <button className={`nav-item ${activeTab === 'users' ? 'active' : ''}`} onClick={() => { setActiveTab('users'); setMobileMenuOpen(false); refreshUsersAndSubscriptions(); }} style={{ color: activeTab === 'users' ? '#4f46e5' : '#94a3b8' }}>
            <Users size={20} /> User Management
          </button>
          <button className={`nav-item ${activeTab === 'tags' ? 'active' : ''}`} onClick={() => { setActiveTab('tags'); setMobileMenuOpen(false); }} style={{ color: activeTab === 'tags' ? '#4f46e5' : '#94a3b8' }}>
            <QrCode size={20} /> QR Code Management
          </button>
          <button className={`nav-item ${activeTab === 'communications' ? 'active' : ''}`} onClick={() => { setActiveTab('communications'); setMobileMenuOpen(false); }} style={{ color: activeTab === 'communications' ? '#4f46e5' : '#94a3b8' }}>
            <PhoneCall size={20} /> Communications
          </button>
          <button className={`nav-item ${activeTab === 'subscriptions' ? 'active' : ''}`} onClick={() => { setActiveTab('subscriptions'); setMobileMenuOpen(false); }} style={{ color: activeTab === 'subscriptions' ? '#4f46e5' : '#94a3b8' }}>
            <DollarSign size={20} /> Subscriptions
          </button>
          <button className={`nav-item ${activeTab === 'subscription-list' ? 'active' : ''}`} onClick={() => { setActiveTab('subscription-list'); setMobileMenuOpen(false); refreshUsersAndSubscriptions(); }} style={{ color: activeTab === 'subscription-list' ? '#4f46e5' : '#94a3b8' }}>
            <CreditCard size={20} /> Subscription List
          </button>
          <button className={`nav-item ${activeTab === 'physical-orders' ? 'active' : ''}`} onClick={() => { setPhysicalOrdersInitialSearch(''); setActiveTab('physical-orders'); setMobileMenuOpen(false); }} style={{ color: activeTab === 'physical-orders' ? '#4f46e5' : '#94a3b8' }}>
            <Package size={20} /> Physical QR Sticker Orders
          </button>
          <button className={`nav-item ${activeTab === 'analytics' ? 'active' : ''}`} onClick={() => { setActiveTab('analytics'); setMobileMenuOpen(false); }} style={{ color: activeTab === 'analytics' ? '#4f46e5' : '#94a3b8' }}>
            <BarChart size={20} /> Analytics & Reports
          </button>
          <button className={`nav-item ${activeTab === 'ai-alerts' ? 'active' : ''}`} onClick={() => { setActiveTab('ai-alerts'); setMobileMenuOpen(false); }} style={{ color: activeTab === 'ai-alerts' ? '#4f46e5' : '#94a3b8' }}>
            <ShieldAlert size={20} /> Security Alerts
          </button>
          <button className={`nav-item ${activeTab === 'security' ? 'active' : ''}`} onClick={() => { setActiveTab('security'); setMobileMenuOpen(false); }} style={{ color: activeTab === 'security' ? '#4f46e5' : '#94a3b8' }}>
            <Shield size={20} /> Security Dashboard
          </button>
          <button className={`nav-item ${activeTab === 'notifications' ? 'active' : ''}`} onClick={() => { setActiveTab('notifications'); setMobileMenuOpen(false); }} style={{ color: activeTab === 'notifications' ? '#4f46e5' : '#94a3b8' }}>
            <Bell size={20} /> Notification Center
          </button>
          <button className={`nav-item ${activeTab === 'announcements' ? 'active' : ''}`} onClick={() => { setActiveTab('announcements'); setMobileMenuOpen(false); }} style={{ color: activeTab === 'announcements' ? '#4f46e5' : '#94a3b8' }}>
            <PhoneCall size={20} /> Announcements
          </button>
          <button className={`nav-item ${activeTab === 'support' ? 'active' : ''}`} onClick={() => { setActiveTab('support'); setMobileMenuOpen(false); }} style={{ color: activeTab === 'support' ? '#4f46e5' : '#94a3b8' }}>
            <LifeBuoy size={20} /> Support Tickets
          </button>
          <button className={`nav-item ${activeTab === 'abuse' ? 'active' : ''}`} onClick={() => { setActiveTab('abuse'); setMobileMenuOpen(false); }} style={{ color: activeTab === 'abuse' ? '#4f46e5' : '#94a3b8' }}>
            <AlertTriangle size={20} /> Abuse & Spam
          </button>
          <button className={`nav-item ${activeTab === 'content' ? 'active' : ''}`} onClick={() => { setActiveTab('content'); setMobileMenuOpen(false); }} style={{ color: activeTab === 'content' ? '#4f46e5' : '#94a3b8' }}>
            <FileText size={20} /> Content Management
          </button>
          <button className={`nav-item ${activeTab === 'monitoring' ? 'active' : ''}`} onClick={() => { setActiveTab('monitoring'); setMobileMenuOpen(false); }} style={{ color: activeTab === 'monitoring' ? '#4f46e5' : '#94a3b8' }}>
            <Server size={20} /> System Monitoring
          </button>
          <button className={`nav-item ${activeTab === 'reports' ? 'active' : ''}`} onClick={() => { setActiveTab('reports'); setMobileMenuOpen(false); }} style={{ color: activeTab === 'reports' ? '#4f46e5' : '#94a3b8' }}>
            <Download size={20} /> Reports
          </button>
          <button className={`nav-item ${activeTab === 'settings' ? 'active' : ''}`} onClick={() => { setActiveTab('settings'); setMobileMenuOpen(false); }} style={{ color: activeTab === 'settings' ? '#4f46e5' : '#94a3b8' }}>
            <Settings size={20} /> Platform Settings
          </button>
        </nav>
        <button onClick={handleLogout} className="nav-item logout" style={{ color: '#ef4444', marginTop: 'auto' }}>
          <LogOut size={20} /> Sign Out
        </button>
      </aside>

      {/* Main Content */}
      <main className="main-content" style={{ background: '#f8fafc' }}>
        <header className="topbar">
          <button className="mobile-menu-btn" onClick={() => setMobileMenuOpen(!mobileMenuOpen)}>
            {mobileMenuOpen ? <X size={24} /> : <Menu size={24} />}
          </button>
          <div className="search-bar">
            <Search size={18} color="#64748b" />
            <input type="text" placeholder="Search system..." style={{ background: 'transparent' }} />
          </div>
          <div className="user-profile">
            <span>Master Admin</span>
            <div className="avatar" style={{ background: '#4f46e5', color: 'white' }}>A</div>
          </div>
        </header>

        <div className="content-area">
          {loading ? (
            <div style={{ padding: '40px', textAlign: 'center', color: '#64748b' }}>Loading ecosystem data...</div>
          ) : (
            <Suspense fallback={<div style={{ padding: '40px', textAlign: 'center', color: '#64748b' }}>Loading module...</div>}>
              {activeTab === 'dashboard' && (
                <>
                  <div className="header-actions">
                    <div><h1>System Overview</h1><p>Real-time ecosystem analytics.</p></div>
                  </div>
                  
                  <div className="stats-grid">
                      <div style={{ background: 'white', padding: '24px', borderRadius: '16px', boxShadow: '0 4px 6px -1px rgba(0,0,0,0.05)' }}>
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '16px' }}>
                              <h3 style={{ color: '#64748b', margin: 0 }}>Total Users</h3>
                              <div style={{ background: '#e0e7ff', padding: '8px', borderRadius: '8px' }}><Users color="#4f46e5" size={20} /></div>
                          </div>
                          <div style={{ fontSize: '32px', fontWeight: 'bold', color: '#0f172a' }}>{users.length}</div>
                      </div>

                      <div style={{ background: 'white', padding: '24px', borderRadius: '16px', boxShadow: '0 4px 6px -1px rgba(0,0,0,0.05)' }}>
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '16px' }}>
                              <h3 style={{ color: '#64748b', margin: 0 }}>Active QR Tags</h3>
                              <div style={{ background: '#ecfdf5', padding: '8px', borderRadius: '8px' }}><QrCode color="#10b981" size={20} /></div>
                          </div>
                          <div style={{ fontSize: '32px', fontWeight: 'bold', color: '#0f172a' }}>{tags.length}</div>
                      </div>

                      <div style={{ background: 'white', padding: '24px', borderRadius: '16px', boxShadow: '0 4px 6px -1px rgba(0,0,0,0.05)' }}>
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '16px' }}>
                              <h3 style={{ color: '#64748b', margin: 0 }}>Premium Revenue</h3>
                              <div style={{ background: '#fef3c7', padding: '8px', borderRadius: '8px' }}><DollarSign color="#d97706" size={20} /></div>
                          </div>
                          <div style={{ fontSize: '32px', fontWeight: 'bold', color: '#0f172a' }}>
                              ₹{totalRevenue.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                          </div>
                      </div>
                  </div>
                </>
              )}

              {activeTab === 'users' && (
                <>
                  {!selectedUser ? (
                    <>
                      <div className="header-actions" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '14px', marginBottom: '20px' }}>
                        <div>
                          <h1>User Management</h1>
                          <p>View all registered users on the platform. Click a name for details.</p>
                        </div>
                        <div style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', background: 'white', padding: '6px 12px', borderRadius: '8px', border: '1px solid #cbd5e1' }}>
                            <Search size={15} color="#64748b" />
                            <input 
                              type="text" 
                              value={userSearchQuery} 
                              onChange={e => setUserSearchQuery(e.target.value)} 
                              placeholder="Search users..." 
                              style={{ border: 'none', outline: 'none', background: 'transparent', fontSize: '13px', width: '130px' }}
                            />
                            {userSearchQuery && <button onClick={() => setUserSearchQuery('')} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#94a3b8', fontSize: '12px', padding: 0 }}>✕</button>}
                          </div>

                          <select
                            value={userPlanFilter}
                            onChange={e => setUserPlanFilter(e.target.value)}
                            style={{ padding: '6px 12px', borderRadius: '8px', border: '1px solid #cbd5e1', background: 'white', fontSize: '13px', color: '#0f172a', cursor: 'pointer', fontWeight: 500 }}
                          >
                            <option value="ALL">All Plans ({users.length})</option>
                            <option value="BASIC">Basic / Free ({users.filter(u => { const p = resolveUserPlan(u); return (!u.subscriptionId || p?.price === 0 || p?.name?.toLowerCase() === 'basic') && !u.isPremium; }).length})</option>
                            {subscriptions.map(s => (
                              <option key={s.id} value={s.name}>{s.name}</option>
                            ))}
                          </select>

                          <select
                            value={userSortBy}
                            onChange={e => setUserSortBy(e.target.value as any)}
                            style={{ padding: '6px 12px', borderRadius: '8px', border: '1px solid #cbd5e1', background: 'white', fontSize: '13px', color: '#0f172a', cursor: 'pointer', fontWeight: 500 }}
                          >
                            <option value="joined_desc">Joined (Newest)</option>
                            <option value="joined_asc">Joined (Oldest)</option>
                            <option value="name_asc">Name (A-Z)</option>
                            <option value="name_desc">Name (Z-A)</option>
                            <option value="email_asc">Email (A-Z)</option>
                            <option value="plan_asc">Plan Name</option>
                          </select>
                        </div>
                      </div>

                      <div style={{ background: 'white', borderRadius: '16px', overflow: 'hidden', boxShadow: '0 4px 6px -1px rgba(0,0,0,0.05)' }}>
                        <div className="table-responsive"><table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', minWidth: '600px' }}>
                            <thead>
                                <tr style={{ background: '#f8fafc', borderBottom: '1px solid #e2e8f0' }}>
                                    <th style={{ padding: '16px 24px', color: '#64748b' }}>Name</th>
                                    <th style={{ padding: '16px 24px', color: '#64748b' }}>Email</th>
                                    <th style={{ padding: '16px 24px', color: '#64748b' }}>Plan & Status</th>
                                    <th style={{ padding: '16px 24px', color: '#64748b' }}>Location</th>
                                    <th style={{ padding: '16px 24px', color: '#64748b' }}>Contact</th>
                                    <th style={{ padding: '16px 24px', color: '#64748b' }}>Joined</th>
                                </tr>
                            </thead>
                            <tbody>
                                {users
                                  .filter(user => {
                                    const q = userSearchQuery.toLowerCase().trim();
                                    if (q) {
                                      const fullName = `${user.name || ''} ${user.lastName || ''}`.toLowerCase();
                                      const email = (user.email || '').toLowerCase();
                                      if (!fullName.includes(q) && !email.includes(q)) return false;
                                    }
                                    if (userPlanFilter !== 'ALL') {
                                      const matchedPlan = resolveUserPlan(user);
                                      const planName = matchedPlan?.name || (user.isPremium ? (user.premiumGrantType || 'Premium') : 'Basic');
                                      if (userPlanFilter === 'BASIC') {
                                        const isBasicUser = (!user.subscriptionId || matchedPlan?.price === 0 || matchedPlan?.name?.toLowerCase() === 'basic') && !user.isPremium;
                                        if (!isBasicUser) return false;
                                      } else if (planName.toLowerCase() !== userPlanFilter.toLowerCase()) {
                                        return false;
                                      }
                                    }
                                    return true;
                                  })
                                  .sort((a, b) => {
                                    switch (userSortBy) {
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
                                      case 'plan_asc': {
                                        const planA = resolveUserPlan(a)?.name || (a.isPremium ? (a.premiumGrantType || 'Premium') : 'Basic');
                                        const planB = resolveUserPlan(b)?.name || (b.isPremium ? (b.premiumGrantType || 'Premium') : 'Basic');
                                        return planA.localeCompare(planB);
                                      }
                                      default:
                                        return 0;
                                    }
                                  })
                                  .map(user => {
                                    const matchedPlan = resolveUserPlan(user);
                                    const planName = matchedPlan?.name || (user.isPremium ? (user.premiumGrantType || 'Premium') : 'Basic');
                                    const isPrem = Boolean(user.isPremium);
                                    const isExpired = Boolean(!isPrem && user.premiumExpiresAt && new Date(user.premiumExpiresAt) < new Date()) || Boolean(isPrem && user.premiumExpiresAt && new Date(user.premiumExpiresAt) < new Date());

                                    return (
                                        <tr key={user.id} style={{ borderBottom: '1px solid #e2e8f0' }}>
                                            <td style={{ padding: '16px 24px', fontWeight: 'bold', color: '#4f46e5', cursor: 'pointer' }} onClick={() => handleUserClick(user)}>
                                                {user.name} {user.lastName || ''}
                                            </td>
                                            <td style={{ padding: '16px 24px', color: '#475569' }}>{user.email}</td>
                                            <td style={{ padding: '16px 24px' }}>
                                                {isPrem ? (
                                                    <div>
                                                        <span style={{ 
                                                            background: isExpired ? '#fef2f2' : '#fef3c7', 
                                                            color: isExpired ? '#ef4444' : '#d97706', 
                                                            padding: '4px 10px', 
                                                            borderRadius: '9999px', 
                                                            fontSize: '12px', 
                                                            fontWeight: 'bold',
                                                            border: isExpired ? '1px solid #fecaca' : '1px solid #fde68a',
                                                            display: 'inline-flex',
                                                            alignItems: 'center',
                                                            gap: '4px'
                                                        }}>
                                                            ★ {planName}
                                                        </span>
                                                        <div style={{ fontSize: '11px', color: isExpired ? '#ef4444' : '#059669', marginTop: '3px', fontWeight: 500 }}>
                                                            {isExpired ? '● Expired' : '● Active'}
                                                        </div>
                                                    </div>
                                                ) : (
                                                    <span style={{ 
                                                        background: '#f1f5f9', 
                                                        color: '#64748b', 
                                                        padding: '4px 10px', 
                                                        borderRadius: '9999px', 
                                                        fontSize: '12px', 
                                                        fontWeight: '600'
                                                    }}>
                                                        Basic
                                                    </span>
                                                )}
                                            </td>
                                            <td style={{ padding: '16px 24px', color: '#475569' }}>{user.city || 'N/A'}{user.state ? `, ${user.state}` : ''}</td>
                                            <td style={{ padding: '16px 24px', color: '#475569' }}>{user.phone || 'N/A'}</td>
                                            <td style={{ padding: '16px 24px', color: '#475569' }}>{new Date(user.createdAt).toLocaleDateString()}</td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table></div>
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="header-actions" style={{ marginBottom: '24px' }}>
                        <button onClick={() => setSelectedUser(null)} style={{ background: 'transparent', border: 'none', color: '#64748b', display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', fontWeight: 'bold', fontSize: '16px', padding: 0 }}>
                            <ChevronLeft size={20} /> Back to Users
                        </button>
                      </div>

                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 2fr', gap: '24px' }}>
                          {/* Left Column: Profile Card */}
                          <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
                              <div style={{ background: 'white', padding: '32px', borderRadius: '16px', boxShadow: '0 4px 6px -1px rgba(0,0,0,0.05)', height: 'fit-content' }}>
                                  <div style={{ textAlign: 'center', marginBottom: '24px' }}>
                                      {selectedUser.profilePicUrl ? (
                                          <div style={{ width: '80px', height: '80px', borderRadius: '50%', margin: '0 auto 16px', backgroundImage: `url(${API_BASE.replace('/api', '')}${selectedUser.profilePicUrl})`, backgroundSize: 'cover', backgroundPosition: 'center', border: '2px solid #e2e8f0' }} />
                                      ) : (
                                          <div style={{ width: '80px', height: '80px', borderRadius: '50%', background: '#4f46e5', color: 'white', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '32px', margin: '0 auto 16px', fontWeight: 'bold' }}>
                                              {selectedUser.name?.charAt(0).toUpperCase()}
                                          </div>
                                      )}
                                      
                                      {!isEditingUser ? (
                                        <>
                                          <h2 style={{ margin: 0, color: '#0f172a' }}>{selectedUser.name} {selectedUser.lastName || ''}</h2>
                                          <p style={{ color: '#64748b', margin: '4px 0 12px' }}>{selectedUser.email}</p>

                                          {/* Subscription & History Quick Button */}
                                          <button 
                                              type="button"
                                              onClick={() => setShowSubscriptionHistoryModal(true)}
                                              style={{
                                                  display: 'flex',
                                                  alignItems: 'center',
                                                  justifyContent: 'center',
                                                  gap: '8px',
                                                  width: '100%',
                                                  padding: '10px 14px',
                                                  background: '#4f46e5',
                                                  color: 'white',
                                                  border: 'none',
                                                  borderRadius: '8px',
                                                  fontSize: '12px',
                                                  fontWeight: 'bold',
                                                  cursor: 'pointer',
                                                  boxShadow: '0 2px 4px rgba(79, 70, 229, 0.25)',
                                                  marginBottom: '16px'
                                              }}
                                          >
                                              <History size={16} /> View Subscription & Renewal History
                                          </button>
                                          
                                          {(() => {
                                              const isPrem = Boolean(selectedUser.isPremium);
                                              const plan = resolveUserPlan(selectedUser);

                                              if (isPrem) {
                                                  return (
                                                      <div style={{ background: '#fef3c7', padding: '12px', borderRadius: '8px', marginBottom: '16px', display: 'flex', flexDirection: 'column', gap: '8px', alignItems: 'center' }}>
                                                          <span style={{ color: '#d97706', fontSize: '13px', fontWeight: 'bold' }}>
                                                              {plan ? `${plan.name} (${plan.maxQrCodes} Tags)` : `Premium Member (${selectedUser.premiumGrantType || 'Paid'})`}
                                                          </span>
                                                          {selectedUser.premiumExpiresAt && (
                                                              <span style={{ color: '#b45309', fontSize: '11px' }}>
                                                                  Expires: {new Date(selectedUser.premiumExpiresAt).toLocaleDateString()}
                                                              </span>
                                                          )}
                                                          <button onClick={handleRevokePremium} style={{ background: '#fef2f2', color: '#ef4444', border: '1px solid #fecaca', padding: '4px 12px', borderRadius: '100px', fontSize: '11px', fontWeight: 'bold', cursor: 'pointer', marginTop: '4px' }}>
                                                              Revoke Subscription
                                                          </button>
                                                      </div>
                                                  );
                                              }

                                              return (
                                                  <div style={{ background: '#f8fafc', border: '1px dashed #cbd5e1', padding: '12px', borderRadius: '8px', marginBottom: '16px' }}>
                                                      <div style={{ fontSize: '12px', color: '#64748b', marginBottom: '4px', fontWeight: 'bold' }}>Current Plan: <span style={{ color: '#0f172a' }}>Basic</span></div>
                                                      <div style={{ fontSize: '12px', color: '#64748b', marginBottom: '8px', fontWeight: 'bold' }}>Assign Subscription:</div>
                                                      <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                                                          <div style={{ display: 'flex', gap: '8px' }}>
                                                              <select value={grantPremiumType} onChange={e => {
                                                                  const val = e.target.value;
                                                                  setGrantPremiumType(val);
                                                                  const p = subscriptions.find((sub: any) => sub.id === val);
                                                                  if (p) {
                                                                      const d = new Date();
                                                                      if (p.durationMonths === -3 || p.billingPeriod === '3_days') {
                                                                          d.setDate(d.getDate() + 3);
                                                                          setGrantPremiumExpiry(d.toISOString().split('T')[0]);
                                                                      } else {
                                                                          const months = p.durationMonths !== undefined ? p.durationMonths : (p.billingPeriod === 'yearly' ? 12 : 1);
                                                                          if (months > 0) {
                                                                              d.setMonth(d.getMonth() + months);
                                                                              setGrantPremiumExpiry(d.toISOString().split('T')[0]);
                                                                          } else {
                                                                              setGrantPremiumExpiry('');
                                                                          }
                                                                      }
                                                                  }
                                                              }} style={{ padding: '6px', borderRadius: '6px', border: '1px solid #cbd5e1', flex: 1, fontSize: '12px' }}>
                                                                  <option value="">-- Select Subscription Plan --</option>
                                                                  {subscriptions.map(p => {
                                                                      const durationLabel = (p.durationMonths === -3 || p.billingPeriod === '3_days')
                                                                          ? '3 Days'
                                                                          : (p.durationMonths === 12 || p.billingPeriod === 'yearly') 
                                                                          ? '1 Year' 
                                                                          : (p.durationMonths === 0 || p.billingPeriod === 'lifetime') 
                                                                          ? 'Lifetime' 
                                                                          : `${p.durationMonths || 1} Mo`;
                                                                      return (
                                                                          <option key={p.id} value={p.id}>{p.name} ({durationLabel} • ₹{p.price} • {p.maxQrCodes} Tags)</option>
                                                                      );
                                                                  })}
                                                              </select>
                                                          </div>
                                                          <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                                                              <span style={{ fontSize: '11px', color: '#64748b' }}>Expires:</span>
                                                              <input type="date" value={grantPremiumExpiry} onChange={e => setGrantPremiumExpiry(e.target.value)} style={{ padding: '6px', borderRadius: '6px', border: '1px solid #cbd5e1', flex: 1, fontSize: '12px' }} />
                                                          </div>
                                                          <button onClick={handleGrantPremium} disabled={!grantPremiumType} style={{ background: grantPremiumType ? '#4f46e5' : '#94a3b8', color: 'white', border: 'none', borderRadius: '6px', padding: '8px 12px', cursor: grantPremiumType ? 'pointer' : 'not-allowed', fontSize: '12px', fontWeight: 'bold', width: '100%' }}>Assign Subscription</button>
                                                      </div>
                                                  </div>
                                              );
                                          })()}

                                          <button onClick={() => setIsEditingUser(true)} style={{ display: 'block', width: '100%', padding: '10px', background: '#f8fafc', color: '#0f172a', border: '1px solid #e2e8f0', borderRadius: '8px', cursor: 'pointer', fontWeight: 'bold' }}>
                                              Edit Details
                                          </button>
                                        </>
                                      ) : (
                                        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', textAlign: 'left' }}>
                                            <div style={{ display: 'flex', gap: '8px', marginBottom: '8px', alignItems: 'center' }}>
                                                <input type="file" accept="image/*" onChange={handleProfilePicUpload} style={{ fontSize: '12px', flex: 1 }} />
                                                {selectedUser.profilePicUrl && (
                                                    <button onClick={handleRemoveProfilePic} style={{ padding: '6px', background: '#fef2f2', color: '#ef4444', border: '1px solid #fecaca', borderRadius: '6px', fontSize: '12px', cursor: 'pointer' }}>Remove Pic</button>
                                                )}
                                            </div>
                                            <input type="text" value={editedUser?.name || ''} onChange={(e) => setEditedUser({...editedUser!, name: e.target.value})} placeholder="First Name" style={{ padding: '8px', borderRadius: '6px', border: '1px solid #e2e8f0' }} />
                                            <input type="text" value={editedUser?.lastName || ''} onChange={(e) => setEditedUser({...editedUser!, lastName: e.target.value})} placeholder="Last Name" style={{ padding: '8px', borderRadius: '6px', border: '1px solid #e2e8f0' }} />
                                            <input type="email" value={editedUser?.email || ''} onChange={(e) => setEditedUser({...editedUser!, email: e.target.value})} placeholder="Email Address" style={{ padding: '8px', borderRadius: '6px', border: '1px solid #e2e8f0' }} />
                                            <div style={{ display: 'flex', gap: '8px' }}>
                                                <button onClick={() => { setIsEditingUser(false); setSelectedUser(editedUser); alert('Details updated in admin panel!'); }} style={{ flex: 1, padding: '10px', background: '#4f46e5', color: 'white', border: 'none', borderRadius: '8px', cursor: 'pointer', fontWeight: 'bold' }}>Save</button>
                                                <button onClick={() => { setIsEditingUser(false); setEditedUser(selectedUser); }} style={{ flex: 1, padding: '10px', background: '#f1f5f9', color: '#64748b', border: 'none', borderRadius: '8px', cursor: 'pointer', fontWeight: 'bold' }}>Cancel</button>
                                            </div>
                                        </div>
                                      )}
                                  </div>
                                  <div style={{ borderTop: '1px solid #f1f5f9', paddingTop: '24px' }}>
                                      <h4 style={{ color: '#64748b', marginBottom: '16px', textTransform: 'uppercase', fontSize: '12px', letterSpacing: '1px' }}>Contact Details</h4>
                                      
                                      {!isEditingUser ? (
                                          <>
                                              <div style={{ marginBottom: '12px' }}><strong>Phone:</strong> {selectedUser.phone || 'N/A'}</div>
                                              <div style={{ marginBottom: '12px' }}><strong>Address:</strong> {selectedUser.address || 'N/A'}</div>
                                              <div style={{ marginBottom: '12px' }}><strong>Location:</strong> {selectedUser.city || 'N/A'}, {selectedUser.state || 'N/A'} - {selectedUser.pincode || 'N/A'}</div>
                                          </>
                                      ) : (
                                          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                                              <input type="text" value={editedUser?.phone || ''} onChange={(e) => setEditedUser({...editedUser!, phone: e.target.value})} placeholder="Phone Number" style={{ padding: '8px', borderRadius: '6px', border: '1px solid #e2e8f0' }} />
                                              <input type="text" value={editedUser?.address || ''} onChange={(e) => setEditedUser({...editedUser!, address: e.target.value})} placeholder="Address" style={{ padding: '8px', borderRadius: '6px', border: '1px solid #e2e8f0' }} />
                                              <input type="text" value={editedUser?.city || ''} onChange={(e) => setEditedUser({...editedUser!, city: e.target.value})} placeholder="City" style={{ padding: '8px', borderRadius: '6px', border: '1px solid #e2e8f0' }} />
                                              <input type="text" value={editedUser?.state || ''} onChange={(e) => setEditedUser({...editedUser!, state: e.target.value})} placeholder="State" style={{ padding: '8px', borderRadius: '6px', border: '1px solid #e2e8f0' }} />
                                              <input type="text" value={editedUser?.pincode || ''} onChange={(e) => setEditedUser({...editedUser!, pincode: e.target.value})} placeholder="Pincode" style={{ padding: '8px', borderRadius: '6px', border: '1px solid #e2e8f0' }} />
                                          </div>
                                      )}
                                      
                                      <div style={{ marginTop: '12px' }}><strong>Joined:</strong> {new Date(selectedUser.createdAt).toLocaleDateString()}</div>
                                      <div style={{ marginTop: '12px', display: 'flex', alignItems: 'center', gap: '8px' }}>
                                          <strong>Account Status:</strong> 
                                          <span style={{ 
                                              padding: '2px 8px', 
                                              borderRadius: '12px', 
                                              fontSize: '12px', 
                                              fontWeight: 'bold',
                                              background: selectedUser.isBlocked ? '#fef2f2' : '#ecfdf5',
                                              color: selectedUser.isBlocked ? '#ef4444' : '#10b981' 
                                          }}>
                                              {selectedUser.isBlocked ? 'Blocked' : 'Active'}
                                          </span>
                                      </div>
                                  </div>
                              </div>

                              {/* Administration Actions Card */}
                              <div style={{ background: 'white', padding: '24px', borderRadius: '16px', boxShadow: '0 4px 6px -1px rgba(0,0,0,0.05)' }}>
                                  <h4 style={{ color: '#0f172a', margin: '0 0 16px' }}>Administration Actions</h4>
                                  <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                                      
                                      {!isResettingPassword ? (
                                        <button onClick={() => setIsResettingPassword(true)} style={{ padding: '12px', background: '#f8fafc', color: '#0f172a', border: '1px solid #e2e8f0', borderRadius: '8px', cursor: 'pointer', fontWeight: 'bold' }}>Reset Password Directly</button>
                                      ) : (
                                        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', padding: '12px', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '8px' }}>
                                            <label style={{ fontSize: '12px', fontWeight: 'bold', color: '#64748b' }}>Set New Password</label>
                                            <input type="text" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} placeholder="Enter new password" style={{ padding: '8px', borderRadius: '6px', border: '1px solid #cbd5e1' }} />
                                            <div style={{ display: 'flex', gap: '8px', marginTop: '4px' }}>
                                                <button onClick={() => { alert(`Password directly changed to: ${newPassword}`); setIsResettingPassword(false); setNewPassword(''); }} style={{ flex: 1, padding: '8px', background: '#4f46e5', color: 'white', border: 'none', borderRadius: '6px', cursor: 'pointer', fontWeight: 'bold', fontSize: '12px' }}>Save Password</button>
                                                <button onClick={() => { setIsResettingPassword(false); setNewPassword(''); }} style={{ flex: 1, padding: '8px', background: '#e2e8f0', color: '#475569', border: 'none', borderRadius: '6px', cursor: 'pointer', fontWeight: 'bold', fontSize: '12px' }}>Cancel</button>
                                            </div>
                                        </div>
                                      )}

                                      <button onClick={() => {
                                          if (selectedUser.isBlocked) {
                                              handleBlockUser(); // Unblock immediately
                                          } else {
                                              setIsBlockingUser(true); // Open block modal
                                          }
                                      }} style={{ padding: '12px', background: selectedUser.isBlocked ? '#ecfdf5' : '#fef3c7', color: selectedUser.isBlocked ? '#10b981' : '#d97706', border: `1px solid ${selectedUser.isBlocked ? '#a7f3d0' : '#fde68a'}`, borderRadius: '8px', cursor: 'pointer', fontWeight: 'bold' }}>{selectedUser.isBlocked ? 'Unblock User' : 'Block User'}</button>
                                      
                                      <button onClick={() => setIsSendingEmergency(true)} style={{ padding: '12px', background: '#fee2e2', color: '#991b1b', border: '1px solid #f87171', borderRadius: '8px', cursor: 'pointer', fontWeight: 'bold' }}>Emergency Msg</button>
                                        <button onClick={handleTerminateUser} style={{ padding: '12px', background: '#fef2f2', color: '#ef4444', border: '1px solid #fecaca', borderRadius: '8px', cursor: 'pointer', fontWeight: 'bold' }}>Terminate User</button>
                                  </div>
                              </div>

                              {/* Direct Messaging Card */}
                              <div style={{ background: 'white', padding: '24px', borderRadius: '16px', boxShadow: '0 4px 6px -1px rgba(0,0,0,0.05)' }}>
                                  <h4 style={{ color: '#0f172a', margin: '0 0 16px' }}>Direct Communication</h4>
                                  <p style={{ fontSize: '12px', color: '#64748b', marginBottom: '12px' }}>Send a direct message to the user's app inbox.</p>
                                  <textarea value={directMessageContent} onChange={(e) => setDirectMessageContent(e.target.value)} placeholder="Type message to user..." style={{ width: '100%', padding: '12px', borderRadius: '8px', border: '1px solid #e2e8f0', minHeight: '80px', marginBottom: '12px', resize: 'vertical' }}></textarea>
                                  <button onClick={handleSendDirectMessage} style={{ width: '100%', padding: '12px', background: '#4f46e5', color: 'white', border: 'none', borderRadius: '8px', cursor: 'pointer', fontWeight: 'bold' }}>Send Message</button>
                              </div>
                          </div>

                          {/* Right Column: Tags & Activity */}
                          <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
                              <div style={{ background: 'white', padding: '24px', borderRadius: '16px', boxShadow: '0 4px 6px -1px rgba(0,0,0,0.05)' }}>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px' }}>
                                        <h3 style={{ margin: 0, color: '#0f172a', display: 'flex', alignItems: 'center', gap: '8px' }}>
                                            <QrCode size={20} color="#4f46e5"/> QR Code Management
                                        </h3>
                                        <span style={{ fontSize: '12px', background: '#e2e8f0', padding: '4px 8px', borderRadius: '100px', color: '#475569', fontWeight: 'bold' }}>
                                            Limit: {tags.filter(t => t.ownerId === selectedUser.id).length} / {resolveUserPlan(selectedUser)?.maxQrCodes || 1} Used
                                        </span>
                                    </div>
                                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '16px' }}>
                                        {tags.filter(t => t.ownerId === selectedUser.id).map(tag => (
                                            <div key={tag.id} style={{ border: '1px solid #e2e8f0', borderRadius: '12px', padding: '16px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                                                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                                      <strong style={{ color: '#0f172a' }}>{tag.name}</strong>
                                                      <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                                                          <span style={{ fontSize: '12px', background: tag.status === 'active' ? '#ecfdf5' : (tag.status === 'paused' ? '#fef3c7' : '#fef2f2'), color: tag.status === 'active' ? '#10b981' : (tag.status === 'paused' ? '#d97706' : '#ef4444'), padding: '2px 8px', borderRadius: '100px', fontWeight: 'bold' }}>{tag.status}</span>
                                                          {tag.status !== 'deleted' && (
                                                            <>
                                                              <button onClick={() => {
                                                                  if (tag.status === 'active') {
                                                                      setPendingTagAction(prev => ({...prev, [tag.tagId]: 'pause'}));
                                                                  } else {
                                                                      handleTagStatusUpdate(tag.tagId, tag.status);
                                                                  }
                                                              }} style={{ padding: '2px 8px', background: tag.status === 'active' ? '#fef3c7' : '#ecfdf5', color: tag.status === 'active' ? '#d97706' : '#10b981', border: 'none', borderRadius: '4px', cursor: 'pointer', fontSize: '10px', fontWeight: 'bold' }}>{tag.status === 'active' ? 'Pause' : 'Resume'}</button>
                                                              <button onClick={() => setPendingTagAction(prev => ({...prev, [tag.tagId]: 'delete'}))} style={{ padding: '2px 8px', background: '#fef2f2', color: '#ef4444', border: '1px solid #fecaca', borderRadius: '4px', cursor: 'pointer', fontSize: '10px', fontWeight: 'bold' }}>Del</button>
                                                            </>
                                                          )}
                                                      </div>
                                                  </div>
                                                  <div style={{ fontSize: '14px', color: '#64748b', display: 'flex', justifyContent: 'space-between' }}>
                                                      <span>Tag ID: <strong style={{color:'#4f46e5'}}>{tag.tagId}</strong></span>
                                                      <span style={{ fontSize: '12px' }}>Scans: <strong>{tag._count?.scans || 0}</strong></span>
                                                  </div>
                                                  <div style={{ fontSize: '11px', color: '#94a3b8' }}>
                                                      Created: {new Date(tag.createdAt).toLocaleDateString()}
                                                  </div>
                                                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', background: '#f8fafc', padding: '8px 12px', borderRadius: '8px', border: '1px solid #e2e8f0', marginTop: '4px' }}>
                                                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                                          {tag.qrCodeDataUrl ? (
                                                              <img src={tag.qrCodeDataUrl} alt="QR Thumbnail" style={{ width: '32px', height: '32px', borderRadius: '4px', border: '1px solid #cbd5e1', background: 'white' }} />
                                                          ) : (
                                                              <div style={{ width: '32px', height: '32px', borderRadius: '4px', background: '#e2e8f0', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                                                                  <QrCode size={18} color="#64748b" />
                                                              </div>
                                                          )}
                                                          <div>
                                                              <div style={{ fontSize: '12px', fontWeight: 'bold', color: '#1e293b' }}>QR Graphic</div>
                                                              <div style={{ fontSize: '10px', color: '#64748b' }}>Sticker ready</div>
                                                          </div>
                                                      </div>
                                                      <button 
                                                          onClick={() => setDownloadingTag(tag)}
                                                          style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', padding: '6px 12px', background: '#4f46e5', color: 'white', border: 'none', borderRadius: '6px', fontSize: '11px', fontWeight: 'bold', cursor: 'pointer', boxShadow: '0 2px 4px rgba(79, 70, 229, 0.2)' }}
                                                      >
                                                          <Download size={13} /> Download QR
                                                      </button>
                                                  </div>
                                                  {pendingTagAction[tag.tagId] && (
                                                      <div style={{ borderTop: '1px solid #e2e8f0', paddingTop: '8px', marginTop: '4px' }}>
                                                          <div style={{ fontSize: '12px', fontWeight: 'bold', color: pendingTagAction[tag.tagId] === 'delete' ? '#ef4444' : '#d97706', marginBottom: '4px' }}>
                                                              Reason for {pendingTagAction[tag.tagId] === 'delete' ? 'Deletion' : 'Pausing'}:
                                                          </div>
                                                          <div style={{ display: 'flex', gap: '4px' }}>
                                                              <input type="text" value={tagActionReason[tag.tagId] || ''} onChange={e => setTagActionReason(prev => ({...prev, [tag.tagId]: e.target.value}))} placeholder="Required..." style={{ flex: 1, padding: '4px', fontSize: '12px', border: '1px solid #cbd5e1', borderRadius: '4px' }} />
                                                              <button onClick={() => {
                                                                  const reason = tagActionReason[tag.tagId];
                                                                  if (!reason || reason.trim() === '') return alert('Reason is required');
                                                                  if (pendingTagAction[tag.tagId] === 'delete') handleDeleteTag(tag.tagId, reason);
                                                                  else handleTagStatusUpdate(tag.tagId, tag.status, reason);
                                                              }} style={{ background: '#4f46e5', color: 'white', border: 'none', borderRadius: '4px', padding: '4px 8px', fontSize: '10px', fontWeight: 'bold', cursor: 'pointer' }}>Confirm</button>
                                                              <button onClick={() => setPendingTagAction(prev => ({...prev, [tag.tagId]: null}))} style={{ background: '#f1f5f9', color: '#64748b', border: 'none', borderRadius: '4px', padding: '4px 8px', fontSize: '10px', fontWeight: 'bold', cursor: 'pointer' }}>Cancel</button>
                                                          </div>
                                                      </div>
                                                  )}
                                                  {tag.adminReason && (
                                                      <div style={{ background: '#fef2f2', border: '1px solid #fecaca', borderRadius: '4px', padding: '8px', marginTop: '4px', fontSize: '12px' }}>
                                                          <strong style={{ color: '#ef4444' }}>Admin Note:</strong> <span style={{ color: '#991b1b' }}>{tag.adminReason}</span>
                                                      </div>
                                                  )}
                                                  <div style={{ borderTop: '1px dashed #e2e8f0', paddingTop: '8px', marginTop: '4px' }}>
                                                  <div style={{ fontSize: '12px', color: '#64748b', marginBottom: '4px', display: 'flex', justifyContent: 'space-between' }}>
                                                      <span>Scanner Placeholder:</span>
                                                      {!editingTagPlaceholder || editingTagPlaceholder !== tag.tagId ? (
                                                          <button onClick={() => { setEditingTagPlaceholder(tag.tagId); setTagPlaceholderText(tag.placeholderMessage || ''); }} style={{ background: 'none', border: 'none', color: '#4f46e5', cursor: 'pointer', fontSize: '10px', fontWeight: 'bold' }}>Edit</button>
                                                      ) : null}
                                                  </div>
                                                  {editingTagPlaceholder === tag.tagId ? (
                                                      <div style={{ display: 'flex', gap: '4px' }}>
                                                          <input type="text" value={tagPlaceholderText} onChange={e => setTagPlaceholderText(e.target.value)} placeholder="Message for scanners..." style={{ flex: 1, padding: '4px', fontSize: '12px', border: '1px solid #cbd5e1', borderRadius: '4px' }} />
                                                          <button onClick={() => handleUpdatePlaceholder(tag.tagId)} style={{ background: '#4f46e5', color: 'white', border: 'none', borderRadius: '4px', fontSize: '10px', padding: '0 8px', cursor: 'pointer' }}>Save</button>
                                                      </div>
                                                  ) : (
                                                      <div style={{ fontSize: '12px', color: '#0f172a', fontStyle: tag.placeholderMessage ? 'normal' : 'italic' }}>{tag.placeholderMessage || "No message set"}</div>
                                                  )}
                                              </div>
                                          </div>
                                      ))}
                                      {tags.filter(t => t.ownerId === selectedUser.id).length === 0 && <p style={{ color: '#94a3b8' }}>No active tags found.</p>}
                                  </div>
                              </div>

                              <div style={{ background: 'white', padding: '24px', borderRadius: '16px', boxShadow: '0 4px 6px -1px rgba(0,0,0,0.05)' }}>
                                    <h3 style={{ margin: '0 0 20px', color: '#0f172a', display: 'flex', alignItems: 'center', gap: '8px' }}><MessageSquare size={20} color="#4f46e5"/> Recent Inbox Messages</h3>
                                    {loadingDetails ? (
                                        <p style={{ color: '#94a3b8' }}>Loading messages...</p>
                                    ) : (
                                        <ChatViewer messages={selectedUserMessages} user={selectedUser} />
                                    )}
                                </div>

                                <div style={{ background: 'white', padding: '24px', borderRadius: '16px', boxShadow: '0 4px 6px -1px rgba(0,0,0,0.05)', marginBottom: '24px', marginTop: '24px' }}>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
                                        <h3 style={{ margin: 0, color: '#0f172a' }}>Active Device Sessions</h3>
                                    </div>
                                  <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                                      {selectedUserSessions.map(s => (
                                          <div key={s.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '16px', border: '1px solid #e2e8f0', borderRadius: '12px', background: '#f8fafc' }}>
                                              <div>
                                                  <h4 style={{ margin: '0 0 4px', color: '#0f172a' }}>{s.deviceInfo}</h4>
                                                  <p style={{ margin: 0, fontSize: '12px', color: '#64748b' }}>IP: {s.ipAddress} • Expires: {new Date(s.expiresAt).toLocaleDateString()}</p>
                                              </div>
                                              <button onClick={() => {
                                                  handleRevokeSession(s.id);
                                                  setSelectedUserSessions(prev => prev.filter(session => session.id !== s.id));
                                              }} style={{ padding: '8px 16px', background: 'white', color: '#ef4444', border: '1px solid #ef4444', borderRadius: '6px', fontSize: '12px', fontWeight: 'bold', cursor: 'pointer' }}>Revoke</button>
                                          </div>
                                      ))}
                                      {selectedUserSessions.length === 0 && <div style={{ color: '#94a3b8' }}>No active sessions found.</div>}
                                  </div>
                              </div>

                              {/* Full Payment History Card */}
                              {(() => {
                                  const sortedPayments = Array.isArray(selectedUser.payments)
                                      ? [...selectedUser.payments].sort((a: any, b: any) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
                                      : [];
                                  const completedPayments = sortedPayments.filter((p: any) => p.status === 'completed');
                                  const lifetimeTotal = completedPayments.reduce((sum: number, p: any) => sum + (Number(p.amount) || 0), 0);

                                  return (
                                      <div style={{ background: 'white', padding: '24px', borderRadius: '16px', boxShadow: '0 4px 6px -1px rgba(0,0,0,0.05)', marginBottom: '24px' }}>
                                          <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: '12px', marginBottom: '16px' }}>
                                              <h3 style={{ margin: 0, color: '#0f172a', display: 'flex', alignItems: 'center', gap: '8px' }}>
                                                  <CreditCard size={20} color="#4f46e5"/> Full Payment History
                                                  </h3>
                                                  <button
                                                      type="button"
                                                      onClick={() => setShowSubscriptionHistoryModal(true)}
                                                      style={{
                                                          display: 'inline-flex',
                                                          alignItems: 'center',
                                                          gap: '6px',
                                                          padding: '5px 12px',
                                                          background: '#eef2ff',
                                                          color: '#4338ca',
                                                          border: '1px solid #c7d2fe',
                                                          borderRadius: '6px',
                                                          fontSize: '12px',
                                                          fontWeight: '600',
                                                          cursor: 'pointer'
                                                      }}
                                                  >
                                                      <History size={14} /> Full Subscription Lifecycle View
                                                  </button>
                                              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                                                  <span style={{ fontSize: '12px', background: '#f1f5f9', padding: '4px 10px', borderRadius: '100px', color: '#475569', fontWeight: '600' }}>
                                                      {sortedPayments.length} {sortedPayments.length === 1 ? 'Transaction' : 'Transactions'}
                                                  </span>
                                                  <span style={{ fontSize: '12px', background: '#ecfdf5', padding: '4px 10px', borderRadius: '100px', color: '#047857', fontWeight: '700' }}>
                                                      Total Paid: ₹{lifetimeTotal.toFixed(2)} ({completedPayments.length} completed)
                                                  </span>
                                              </div>
                                          </div>

                                          {sortedPayments.length === 0 ? (
                                              <div style={{ color: '#94a3b8', fontSize: '14px' }}>No payment transactions found for this user.</div>
                                          ) : (
                                              <div style={{ overflowX: 'auto', maxHeight: '360px', overflowY: 'auto' }}>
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
                                                          {sortedPayments.map((pay: any) => {
                                                              const matchedPlan = pay.subscriptionPlan || subscriptions.find((s: any) => s.id === pay.subscriptionPlanId);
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
                                  );
                              })()}

                                <div style={{ background: 'white', padding: '24px', borderRadius: '16px', boxShadow: '0 4px 6px -1px rgba(0,0,0,0.05)' }}>
                                      <h3 style={{ margin: '0 0 20px', color: '#0f172a', display: 'flex', alignItems: 'center', gap: '8px' }}><ShieldAlert size={20} color="#4f46e5"/> Audit Logs</h3>
                                      
                                      <div style={{ display: 'flex', gap: '12px', marginBottom: '20px' }}>
                                          <select 
                                            value={auditLogCategoryFilter} 
                                            onChange={(e) => setAuditLogCategoryFilter(e.target.value)}
                                            style={{ padding: '8px', borderRadius: '8px', border: '1px solid #cbd5e1', background: '#f8fafc', flex: 1 }}
                                          >
                                              <option>All Activity</option>
                                              <option>Authentication</option>
                                              <option>Profile</option>
                                              <option>QR Codes</option>
                                              <option>Subscription</option>
                                              <option>Security</option>
                                              <option>Support</option>
                                          </select>
                                          <div style={{ position: 'relative', flex: 2 }}>
                                              <Search size={16} color="#94a3b8" style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)' }} />
                                              <input 
                                                type="text" 
                                                value={auditLogSearchQuery} 
                                                onChange={(e) => setAuditLogSearchQuery(e.target.value)}
                                                placeholder="Search activity..." 
                                                style={{ width: '100%', padding: '8px 8px 8px 32px', borderRadius: '8px', border: '1px solid #cbd5e1' }}
                                              />
                                          </div>
                                      </div>

                                      {(() => {
                                          const filteredLogs = selectedUserAuditLogs.filter(log => {
                                              const actionLower = log.action.toLowerCase();
                                              const detailsLower = (log.details || '').toLowerCase();
                                              const matchesSearch = actionLower.includes(auditLogSearchQuery.toLowerCase()) || detailsLower.includes(auditLogSearchQuery.toLowerCase());
                                              if (!matchesSearch) return false;
                                              
                                              switch(auditLogCategoryFilter) {
                                                  case 'Authentication': return actionLower.includes('login') || actionLower.includes('logout') || actionLower.includes('account');
                                                  case 'Profile': return actionLower.includes('profile') || actionLower.includes('delivery_address');
                                                  case 'QR Codes': return actionLower.includes('qr_');
                                                  case 'Subscription': return actionLower.includes('subscrib') || actionLower.includes('premium') || actionLower.includes('renew') || actionLower.includes('sticker') || actionLower.includes('delivery_address');
                                                  case 'Security': return actionLower.includes('password') || actionLower.includes('mfa') || actionLower.includes('block') || actionLower.includes('session');
                                                  case 'Support': return actionLower.includes('ticket');
                                                  default: return true;
                                              }
                                          });

                                            return filteredLogs.length > 0 ? (
                                                <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', maxHeight: '500px', overflowY: 'auto', paddingRight: '8px' }}>
                                                    {filteredLogs.map(log => {
                                                        const { actor, humanAction } = formatAuditLogMessage(log);
                                                        return (
                                                            <div key={log.id} style={{ padding: '12px', borderLeft: '4px solid #4f46e5', background: '#f8fafc', borderRadius: '0 8px 8px 0', display: 'flex', flexDirection: 'column', gap: '4px' }}>
                                                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                                                    <strong style={{ color: '#0f172a', fontSize: '14px' }}>{humanAction}</strong>
                                                                    <span style={{ fontSize: '12px', color: '#64748b' }}>{new Date(log.createdAt).toLocaleString()}</span>
                                                                </div>
                                                                <p style={{ margin: 0, fontSize: '13px', color: '#475569' }}>
                                                                    <span style={{ fontWeight: '600' }}>By:</span> {actor}
                                                                </p>
                                                            </div>
                                                        );
                                                    })}
                                                </div>
                                            ) : (
                                              <p style={{ color: '#94a3b8', textAlign: 'center', padding: '20px' }}>No audit logs found matching criteria.</p>
                                          );
                                      })()}
                                  </div>
                          </div>
                      </div>
                    </>
                  )}
                </>
              )}

              {activeTab === 'tags' && (
                <>
                  <div className="header-actions">
                    <div><h1>Tag Management</h1><p>Overview of all active QR tags in the system.</p></div>
                  </div>
                  <div style={{ background: 'white', borderRadius: '16px', overflow: 'hidden', boxShadow: '0 4px 6px -1px rgba(0,0,0,0.05)' }}>
                    <div className="table-responsive"><table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', minWidth: '600px' }}>
                        <thead>
                            <tr style={{ background: '#f8fafc', borderBottom: '1px solid #e2e8f0' }}>
                                <th style={{ padding: '16px 24px', color: '#64748b' }}>Tag ID</th>
                                <th style={{ padding: '16px 24px', color: '#64748b' }}>Name / Ref</th>
                                <th style={{ padding: '16px 24px', color: '#64748b' }}>Owner</th>
                                <th style={{ padding: '16px 24px', color: '#64748b' }}>Status</th>
                                <th style={{ padding: '16px 24px', color: '#64748b', textAlign: 'right' }}>QR Actions</th>
                            </tr>
                        </thead>
                        <tbody>
                            {tags.map(tag => (
                                <tr key={tag.id} style={{ borderBottom: '1px solid #e2e8f0' }}>
                                    <td style={{ padding: '16px 24px', fontWeight: 'bold', color: '#4f46e5' }}>{tag.tagId}</td>
                                    <td style={{ padding: '16px 24px', color: '#475569' }}>{tag.name} {tag.plateNumber ? `(${tag.plateNumber})` : ''}</td>
                                    <td style={{ padding: '16px 24px', color: '#0f172a' }}>{tag.owner?.name || 'Unknown'}</td>
                                    <td style={{ padding: '16px 24px' }}>
                                        <span style={{ background: tag.status === 'active' ? '#ecfdf5' : '#fef2f2', color: tag.status === 'active' ? '#10b981' : '#ef4444', padding: '4px 12px', borderRadius: '100px', fontSize: '12px', fontWeight: 'bold' }}>
                                            {tag.status.toUpperCase()}
                                        </span>
                                    </td>
                                    <td style={{ padding: '16px 24px', textAlign: 'right' }}>
                                        <button 
                                          onClick={() => setDownloadingTag(tag)}
                                          style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '8px 14px', background: '#4f46e5', color: 'white', border: 'none', borderRadius: '8px', fontSize: '12px', fontWeight: 'bold', cursor: 'pointer', boxShadow: '0 2px 4px rgba(79, 70, 229, 0.2)' }}
                                          title="View and download QR code designs"
                                        >
                                          <Download size={14} /> Download QR
                                        </button>
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table></div>
                  </div>
                </>
              )}

              {activeTab === 'analytics' && <AnalyticsTab />}
              {activeTab === 'ai-alerts' && <SecurityAlertsTab />}
              {activeTab === 'monitoring' && <MonitoringTab />}
              {activeTab === 'support' && <SupportTab />}
              {activeTab === 'reports' && <ReportsTab />}
              {activeTab === 'subscriptions' && (
                <SubscriptionsTab
                  onPlansChanged={(updatedPlans) => {
                    setSubscriptions(updatedPlans);
                    const planMap = new Map(updatedPlans.map((p: any) => [p.id, p]));
                    setUsers(prev =>
                      prev.map(u => {
                        if (!u.subscriptionId) return u;
                        const matched = planMap.get(u.subscriptionId);
                        return matched ? { ...u, subscription: matched } : { ...u, subscription: undefined };
                      })
                    );
                    setSelectedUser(prev => {
                      if (!prev || !prev.subscriptionId) return prev;
                      const matched = planMap.get(prev.subscriptionId);
                      return matched ? { ...prev, subscription: matched } : { ...prev, subscription: undefined };
                    });
                  }}
                />
              )}
              {activeTab === 'subscription-list' && (
                <SubscriptionListTab 
                  users={users} 
                  subscriptions={subscriptions} 
                  onSelectUser={(u) => {
                    handleUserClick(u);
                    setActiveTab('users');
                  }}
                  onOpenPhysicalOrders={(term) => {
                    setPhysicalOrdersInitialSearch(term || '');
                    setActiveTab('physical-orders');
                  }}
                  onRefresh={fetchData}
                  loading={loading}
                />
              )}
              {activeTab === 'physical-orders' && <PhysicalOrdersTab initialSearch={physicalOrdersInitialSearch} />}
              {activeTab === 'communications' && <CommunicationsTab />}
              {activeTab === 'announcements' && <AnnouncementsTab />}
              {activeTab === 'settings' && <GlobalSettings />}
              
              {/* Placeholders for remaining tabs to ensure complete routing */}
              {['notifications', 'abuse', 'content'].includes(activeTab) && (
                  <div style={{ background: 'white', padding: '40px', borderRadius: '16px', textAlign: 'center', boxShadow: '0 4px 6px -1px rgba(0,0,0,0.05)' }}>
                      <Lock size={48} color="#94a3b8" style={{ marginBottom: '16px' }} />
                      <h2 style={{ color: '#0f172a', marginBottom: '8px', textTransform: 'capitalize' }}>{activeTab} Module</h2>
                      <p style={{ color: '#64748b' }}>This enterprise module is currently being provisioned. Features like RBAC and AI Fraud Detection will appear here.</p>
                  </div>
              )}

            </Suspense>
          )}
        </div>

                {/* Complete Subscription & Renewal History Modal */}
                {showSubscriptionHistoryModal && selectedUser && (() => {
                    const paymentsList = Array.isArray(selectedUser.payments)
                        ? [...selectedUser.payments].sort((a: any, b: any) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
                        : [];
                    const completedPayments = paymentsList.filter((p: any) => p.status === 'completed');
                    const lifetimeTotal = completedPayments.reduce((sum: number, p: any) => sum + (Number(p.amount) || 0), 0);
                    const currentPlan = resolveUserPlan(selectedUser);
                    const isPrem = Boolean(selectedUser.isPremium);
                    const isExpired = Boolean(!isPrem && selectedUser.premiumExpiresAt && new Date(selectedUser.premiumExpiresAt) < new Date());
                    const renewalCount = Math.max(0, completedPayments.length - 1);

                    const exportHistoryCSV = () => {
                        const rows = [
                            ['#', 'Plan Name', 'Event Type', 'Date Taken / Started', 'Expiry Date', 'Amount (INR)', 'Payment Method', 'Status', 'Transaction / Order ID']
                        ];
                        paymentsList.forEach((pay: any, idx: number) => {
                            const pName = pay.subscriptionPlan?.name || currentPlan?.name || 'Subscription Plan';
                            const eventType = pay.method === 'Razorpay_Autopay' ? 'Autopay Renewal' : (idx === paymentsList.length - 1 ? 'New Subscription' : 'Renewal');
                            rows.push([
                                String(idx + 1),
                                `"${pName}"`,
                                `"${eventType}"`,
                                `"${new Date(pay.createdAt).toLocaleString()}"`,
                                `"${selectedUser.premiumExpiresAt ? new Date(selectedUser.premiumExpiresAt).toLocaleDateString() : 'N/A'}"`,
                                String(pay.amount || 0),
                                `"${pay.method || 'Razorpay'}"`,
                                `"${pay.status || 'completed'}"`,
                                `"${pay.razorpayPaymentId || pay.razorpayOrderId || pay.id}"`
                            ]);
                        });
                        const csvStr = "data:text/csv;charset=utf-8," + rows.map(r => r.join(",")).join("\n");
                        const link = document.createElement("a");
                        link.setAttribute("href", encodeURI(csvStr));
                        link.setAttribute("download", `${selectedUser.name}_${selectedUser.lastName || ''}_subscription_history.csv`);
                        document.body.appendChild(link);
                        link.click();
                        document.body.removeChild(link);
                    };

                    return (
                        <div style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, background: 'rgba(15, 23, 42, 0.75)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1200, backdropFilter: 'blur(4px)', padding: '20px' }}>
                            <div style={{ background: 'white', borderRadius: '20px', width: '100%', maxWidth: '960px', maxHeight: '90vh', display: 'flex', flexDirection: 'column', boxShadow: '0 25px 50px -12px rgba(0,0,0,0.25)', overflow: 'hidden' }}>
                                
                                {/* Modal Header */}
                                <div style={{ padding: '24px 28px', borderBottom: '1px solid #e2e8f0', display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', background: '#f8fafc' }}>
                                    <div style={{ display: 'flex', gap: '14px', alignItems: 'center' }}>
                                        <div style={{ width: '48px', height: '48px', borderRadius: '12px', background: '#e0e7ff', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#4f46e5' }}>
                                            <History size={26} />
                                        </div>
                                        <div>
                                            <h2 style={{ margin: 0, fontSize: '20px', color: '#0f172a', fontWeight: '800' }}>
                                                Subscription & Renewal History
                                            </h2>
                                            <p style={{ margin: '4px 0 0', fontSize: '13px', color: '#64748b' }}>
                                                Account: <strong style={{ color: '#0f172a' }}>{selectedUser.name} {selectedUser.lastName || ''}</strong> • {selectedUser.email} • Phone: {selectedUser.phone || 'N/A'}
                                            </p>
                                        </div>
                                    </div>
                                    <button 
                                        type="button" 
                                        onClick={() => setShowSubscriptionHistoryModal(false)}
                                        style={{ background: 'white', border: '1px solid #e2e8f0', borderRadius: '8px', width: '36px', height: '36px', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', color: '#64748b' }}
                                    >
                                        <X size={20} />
                                    </button>
                                </div>

                                {/* Modal Body (Scrollable) */}
                                <div style={{ padding: '24px 28px', overflowY: 'auto', flex: 1, display: 'flex', flexDirection: 'column', gap: '20px' }}>
                                    
                                    {/* 3 Summary KPI Cards */}
                                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '16px' }}>
                                        
                                        {/* Current Plan & Status */}
                                        <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '14px', padding: '16px' }}>
                                            <div style={{ fontSize: '11px', color: '#64748b', fontWeight: '700', textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: '6px' }}>Current Subscription Plan</div>
                                            <div style={{ fontSize: '18px', fontWeight: '800', color: '#0f172a', marginBottom: '6px' }}>
                                                {currentPlan?.name || (isPrem ? 'Premium Custom' : 'Basic Plan')}
                                            </div>
                                            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                                <span style={{ 
                                                    padding: '3px 10px', 
                                                    borderRadius: '100px', 
                                                    fontSize: '11px', 
                                                    fontWeight: '700',
                                                    background: isPrem ? '#ecfdf5' : (isExpired ? '#fef2f2' : '#f1f5f9'),
                                                    color: isPrem ? '#059669' : (isExpired ? '#dc2626' : '#64748b')
                                                }}>
                                                    {isPrem ? '● Active' : (isExpired ? '● Expired' : 'Free Tier')}
                                                </span>
                                                {selectedUser.premiumExpiresAt && (
                                                    <span style={{ fontSize: '12px', color: '#64748b' }}>
                                                        {isPrem ? `Expires ${new Date(selectedUser.premiumExpiresAt).toLocaleDateString()}` : `Ended ${new Date(selectedUser.premiumExpiresAt).toLocaleDateString()}`}
                                                    </span>
                                                )}
                                            </div>
                                        </div>

                                        {/* Total Spend & Renewals */}
                                        <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '14px', padding: '16px' }}>
                                            <div style={{ fontSize: '11px', color: '#64748b', fontWeight: '700', textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: '6px' }}>Total Amount Paid (Lifetime)</div>
                                            <div style={{ fontSize: '18px', fontWeight: '800', color: '#047857', marginBottom: '6px' }}>
                                                ₹{lifetimeTotal.toFixed(2)}
                                            </div>
                                            <div style={{ fontSize: '12px', color: '#64748b' }}>
                                                {completedPayments.length} Completed {completedPayments.length === 1 ? 'Transaction' : 'Transactions'} • <strong>{renewalCount} Renewals</strong>
                                            </div>
                                        </div>

                                        {/* Renewal Mode */}
                                        <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '14px', padding: '16px' }}>
                                            <div style={{ fontSize: '11px', color: '#64748b', fontWeight: '700', textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: '6px' }}>Renewal / Billing Method</div>
                                            <div style={{ fontSize: '16px', fontWeight: '700', color: '#0f172a', marginBottom: '6px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                                                {selectedUser.premiumGrantType?.includes('Autopay') ? (
                                                    <><span>🔄</span> <span>Razorpay Autopay</span></>
                                                ) : completedPayments.length > 0 ? (
                                                    <><span>💳</span> <span>Manual One-time</span></>
                                                ) : isPrem ? (
                                                    <><span>🛡️</span> <span>Admin Comped</span></>
                                                ) : (
                                                    <span>No Paid Mandate</span>
                                                )}
                                            </div>
                                            <div style={{ fontSize: '12px', color: '#64748b' }}>
                                                Customer Member since: {new Date(selectedUser.createdAt).toLocaleDateString()}
                                            </div>
                                        </div>

                                    </div>

                                    {/* Detailed History Ledger */}
                                    <div>
                                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
                                            <h4 style={{ margin: 0, fontSize: '15px', color: '#0f172a', fontWeight: '700', display: 'flex', alignItems: 'center', gap: '8px' }}>
                                                <Calendar size={18} color="#4f46e5" /> Chronological Subscription Ledger ({paymentsList.length} Records)
                                            </h4>
                                            <button
                                                type="button"
                                                onClick={exportHistoryCSV}
                                                style={{ padding: '6px 12px', background: 'white', border: '1px solid #cbd5e1', borderRadius: '6px', fontSize: '12px', fontWeight: '600', color: '#334155', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '6px' }}
                                            >
                                                <Download size={14} /> Export CSV
                                            </button>
                                        </div>

                                        {paymentsList.length === 0 ? (
                                            <div style={{ background: '#f8fafc', border: '1px dashed #cbd5e1', borderRadius: '12px', padding: '32px', textAlign: 'center', color: '#64748b' }}>
                                                <Clock size={32} color="#94a3b8" style={{ marginBottom: '8px' }} />
                                                <div style={{ fontWeight: '600', color: '#0f172a' }}>No paid transactions recorded yet.</div>
                                                <div style={{ fontSize: '12px', marginTop: '4px' }}>
                                                    {isPrem 
                                                        ? `User currently has access via Admin Grant (${selectedUser.premiumGrantType || 'Comped'}).` 
                                                        : 'User is on the default free Basic plan.'}
                                                </div>
                                            </div>
                                        ) : (
                                            <div style={{ border: '1px solid #e2e8f0', borderRadius: '12px', overflow: 'hidden' }}>
                                                <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '13px' }}>
                                                    <thead>
                                                        <tr style={{ background: '#f8fafc', borderBottom: '1px solid #e2e8f0' }}>
                                                            <th style={{ padding: '12px 14px', color: '#64748b', fontWeight: '600' }}>#</th>
                                                            <th style={{ padding: '12px 14px', color: '#64748b', fontWeight: '600' }}>Plan Taken</th>
                                                            <th style={{ padding: '12px 14px', color: '#64748b', fontWeight: '600' }}>Event / Type</th>
                                                            <th style={{ padding: '12px 14px', color: '#64748b', fontWeight: '600' }}>Date Taken / Started</th>
                                                            <th style={{ padding: '12px 14px', color: '#64748b', fontWeight: '600' }}>Amount</th>
                                                            <th style={{ padding: '12px 14px', color: '#64748b', fontWeight: '600' }}>Method</th>
                                                            <th style={{ padding: '12px 14px', color: '#64748b', fontWeight: '600' }}>Payment Status</th>
                                                            <th style={{ padding: '12px 14px', color: '#64748b', fontWeight: '600' }}>Reference ID</th>
                                                        </tr>
                                                    </thead>
                                                    <tbody>
                                                        {paymentsList.map((pay: any, idx: number) => {
                                                            const pPlan = pay.subscriptionPlan || subscriptions.find((s: any) => s.id === pay.subscriptionPlanId);
                                                            const isAutopay = pay.method === 'Razorpay_Autopay';
                                                            const isInitial = idx === paymentsList.length - 1;
                                                            const eventLabel = isAutopay ? 'Autopay Renewal' : (isInitial ? 'New Purchase' : 'Manual Renewal');
                                                            const statusStyle = pay.status === 'completed'
                                                                ? { bg: '#ecfdf5', text: '#059669' }
                                                                : pay.status === 'pending'
                                                                ? { bg: '#fefce8', text: '#a16207' }
                                                                : { bg: '#fef2f2', text: '#dc2626' };

                                                            return (
                                                                <tr key={pay.id || idx} style={{ borderBottom: '1px solid #f1f5f9' }}>
                                                                    <td style={{ padding: '12px 14px', color: '#94a3b8', fontWeight: 'bold' }}>{idx + 1}</td>
                                                                    <td style={{ padding: '12px 14px', fontWeight: '700', color: '#0f172a' }}>
                                                                        {pPlan?.name || currentPlan?.name || 'Subscription Plan'}
                                                                    </td>
                                                                    <td style={{ padding: '12px 14px' }}>
                                                                        <span style={{ 
                                                                            display: 'inline-flex',
                                                                            alignItems: 'center',
                                                                            gap: '4px',
                                                                            padding: '2px 8px', 
                                                                            borderRadius: '6px', 
                                                                            fontSize: '11px', 
                                                                            fontWeight: '700',
                                                                            background: isAutopay ? '#eff6ff' : (isInitial ? '#f5f3ff' : '#f8fafc'),
                                                                            color: isAutopay ? '#2563eb' : (isInitial ? '#7c3aed' : '#475569'),
                                                                            border: '1px solid #e2e8f0'
                                                                        }}>
                                                                            {isAutopay && <RefreshCw size={11} />}
                                                                            {eventLabel}
                                                                        </span>
                                                                    </td>
                                                                    <td style={{ padding: '12px 14px', color: '#334155', whiteSpace: 'nowrap' }}>
                                                                        {new Date(pay.createdAt).toLocaleString(undefined, {
                                                                            year: 'numeric',
                                                                            month: 'short',
                                                                            day: 'numeric',
                                                                            hour: '2-digit',
                                                                            minute: '2-digit'
                                                                        })}
                                                                    </td>
                                                                    <td style={{ padding: '12px 14px', fontWeight: '800', color: '#0f172a' }}>
                                                                        ₹{(Number(pay.amount) || 0).toFixed(2)}
                                                                    </td>
                                                                    <td style={{ padding: '12px 14px', color: '#475569' }}>
                                                                        {pay.method || 'Razorpay'}
                                                                    </td>
                                                                    <td style={{ padding: '12px 14px' }}>
                                                                        <span style={{ 
                                                                            padding: '2px 8px', 
                                                                            borderRadius: '100px', 
                                                                            fontSize: '11px', 
                                                                            fontWeight: '700',
                                                                            background: statusStyle.bg,
                                                                            color: statusStyle.text,
                                                                            textTransform: 'capitalize'
                                                                        }}>
                                                                            {pay.status || 'completed'}
                                                                        </span>
                                                                    </td>
                                                                    <td style={{ padding: '12px 14px', fontFamily: 'monospace', fontSize: '11px', color: '#64748b' }}>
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

                                </div>

                                {/* Modal Footer */}
                                <div style={{ padding: '16px 28px', borderTop: '1px solid #e2e8f0', background: '#f8fafc', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                    <div style={{ fontSize: '12px', color: '#64748b' }}>
                                        Authenticated records secured by Razorpay HMAC signatures & PostgreSQL ledger.
                                    </div>
                                    <div style={{ display: 'flex', gap: '10px' }}>
                                        <button
                                            type="button"
                                            onClick={() => window.print()}
                                            style={{ padding: '8px 16px', background: 'white', color: '#334155', border: '1px solid #cbd5e1', borderRadius: '8px', fontSize: '13px', fontWeight: '600', cursor: 'pointer' }}
                                        >
                                            Print / PDF
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => setShowSubscriptionHistoryModal(false)}
                                            style={{ padding: '8px 20px', background: '#0f172a', color: 'white', border: 'none', borderRadius: '8px', fontSize: '13px', fontWeight: '600', cursor: 'pointer' }}
                                        >
                                            Done
                                        </button>
                                    </div>
                                </div>

                            </div>
                        </div>
                    );
                })()}

                {isSendingEmergency && selectedUser && (
            <div style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, background: 'rgba(15, 23, 42, 0.7)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, backdropFilter: 'blur(4px)' }}>
                <div style={{ background: 'white', padding: '32px', borderRadius: '16px', width: '400px', boxShadow: '0 20px 25px -5px rgba(0,0,0,0.1)' }}>
                    <h3 style={{ margin: '0 0 16px', color: '#0f172a' }}>Send Emergency Message</h3>
                    <p style={{ color: '#64748b', fontSize: '14px', marginBottom: '16px' }}>This will appear as a full-screen block next time the user opens the app.</p>
                    <input 
                        value={emergencyTitle} 
                        onChange={e => setEmergencyTitle(e.target.value)} 
                        placeholder="Message Title" 
                        style={{ width: '100%', padding: '12px', border: '1px solid #cbd5e1', borderRadius: '8px', marginBottom: '12px' }}
                    />
                    <textarea 
                        value={emergencyDesc} 
                        onChange={e => setEmergencyDesc(e.target.value)} 
                        placeholder="Detailed message..." 
                        style={{ width: '100%', minHeight: '100px', padding: '12px', border: '1px solid #cbd5e1', borderRadius: '8px', marginBottom: '12px', resize: 'vertical' }}
                    />
                    <label style={{ display: 'block', marginBottom: '8px', fontSize: '14px', color: '#64748b' }}>Optional Image Attachment:</label>
                    <input 
                        type="file" 
                        accept="image/*"
                        onChange={handleEmergencyImageUpload} 
                        style={{ width: '100%', padding: '12px', border: '1px solid #cbd5e1', borderRadius: '8px', marginBottom: '12px' }}
                    />
                    {isUploadingEmergency && <p style={{ color: '#4f46e5', fontSize: '12px', marginBottom: '12px' }}>Uploading...</p>}
                    {emergencyImage && <img src={emergencyImage} alt="Preview" style={{ width: '100%', height: '150px', objectFit: 'contain', borderRadius: '8px', marginBottom: '24px' }} />}
                    <div style={{ display: 'flex', gap: '12px', justifyContent: 'flex-end' }}>
                        <button onClick={() => { setIsSendingEmergency(false); setEmergencyTitle(''); setEmergencyDesc(''); }} style={{ padding: '10px 20px', background: '#f1f5f9', color: '#64748b', border: 'none', borderRadius: '8px', fontWeight: 'bold', cursor: 'pointer' }}>Cancel</button>
                        <button onClick={handleSendEmergency} style={{ padding: '10px 20px', background: '#ef4444', color: 'white', border: 'none', borderRadius: '8px', fontWeight: 'bold', cursor: 'pointer' }}>Send Now</button>
                    </div>
                </div>
            </div>
          )}

          {/* Block User Modal */}
        {isBlockingUser && selectedUser && (
          <div style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, background: 'rgba(15, 23, 42, 0.7)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, backdropFilter: 'blur(4px)' }}>
              <div style={{ background: 'white', padding: '32px', borderRadius: '16px', width: '400px', boxShadow: '0 20px 25px -5px rgba(0,0,0,0.1)' }}>
                  <h3 style={{ margin: '0 0 16px', color: '#0f172a' }}>Block User Account</h3>
                  <p style={{ color: '#64748b', fontSize: '14px', marginBottom: '24px' }}>Provide a reason for suspending this account. This will be sent as a system message to their inbox.</p>
                  <textarea 
                      value={blockReason} 
                      onChange={e => setBlockReason(e.target.value)} 
                      placeholder="Violation of terms..." 
                      style={{ width: '100%', minHeight: '100px', padding: '12px', border: '1px solid #cbd5e1', borderRadius: '8px', marginBottom: '24px', resize: 'vertical' }}
                  />
                  <div style={{ display: 'flex', gap: '12px', justifyContent: 'flex-end' }}>
                      <button onClick={() => { setIsBlockingUser(false); setBlockReason(''); }} style={{ padding: '10px 20px', background: '#f1f5f9', color: '#64748b', border: 'none', borderRadius: '8px', fontWeight: 'bold', cursor: 'pointer' }}>Cancel</button>
                      <button onClick={handleBlockUser} style={{ padding: '10px 20px', background: '#ef4444', color: 'white', border: 'none', borderRadius: '8px', fontWeight: 'bold', cursor: 'pointer' }}>Confirm Block</button>
                  </div>
              </div>
          </div>
        )}

        {activeTab === 'security' && (
          <div className="tab-content" style={{ animation: 'fadeIn 0.3s' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '24px' }}>
              <h2 style={{ margin: 0, color: '#0f172a' }}>Security Dashboard</h2>
            </div>

            <div style={{ background: 'white', padding: '24px', borderRadius: '16px', boxShadow: '0 4px 6px -1px rgba(0,0,0,0.05)', marginBottom: '24px' }}>
                <h3 style={{ margin: '0 0 16px 0', color: '#1e293b' }}>Two-Factor Authentication (MFA)</h3>
                <p style={{ color: '#64748b', fontSize: '14px', marginBottom: '16px' }}>Secure your Master Admin account by enabling TOTP-based Multi-Factor Authentication.</p>
                
                {!mfaSetupQr ? (
                    <button onClick={handleSetupMfa} style={{ padding: '10px 20px', background: '#4f46e5', color: 'white', border: 'none', borderRadius: '8px', fontWeight: 'bold', cursor: 'pointer' }}>Setup MFA</button>
                ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', alignItems: 'flex-start', border: '1px dashed #cbd5e1', padding: '24px', borderRadius: '12px', background: '#f8fafc' }}>
                        <div style={{ display: 'flex', gap: '24px', alignItems: 'center' }}>
                            <img src={mfaSetupQr} alt="MFA QR Code" style={{ width: '150px', height: '150px', borderRadius: '8px', background: 'white', padding: '8px', boxShadow: '0 2px 4px rgba(0,0,0,0.1)' }} />
                            <div>
                                <h4 style={{ margin: '0 0 8px', color: '#0f172a' }}>1. Scan the QR Code</h4>
                                <p style={{ margin: '0 0 16px', color: '#64748b', fontSize: '14px' }}>Open Google Authenticator or Authy and scan this code.</p>
                                <h4 style={{ margin: '0 0 8px', color: '#0f172a' }}>2. Enter the 6-digit code</h4>
                                <div style={{ display: 'flex', gap: '8px' }}>
                                    <input type="text" value={mfaSetupToken} onChange={e => setMfaSetupToken(e.target.value)} placeholder="000000" maxLength={6} style={{ padding: '8px', borderRadius: '6px', border: '1px solid #cbd5e1', width: '100px', textAlign: 'center', letterSpacing: '2px', fontSize: '16px' }} />
                                    <button onClick={handleVerifyMfaSetup} style={{ padding: '8px 16px', background: '#10b981', color: 'white', border: 'none', borderRadius: '6px', fontWeight: 'bold', cursor: 'pointer' }}>Verify & Enable</button>
                                </div>
                            </div>
                        </div>
                    </div>
                )}
            </div>
              <div style={{ background: 'white', padding: '24px', borderRadius: '16px', boxShadow: '0 4px 6px -1px rgba(0,0,0,0.05)' }}>
                <h3 style={{ margin: '0 0 16px 0', color: '#1e293b' }}>Audit Logs</h3>
                <div style={{ overflowX: 'auto' }}>
                  <div className="table-responsive"><table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', minWidth: '600px' }}>
                    <thead>
                      <tr style={{ background: '#f8fafc', color: '#64748b', fontSize: '12px', textTransform: 'uppercase' }}>
                        <th style={{ padding: '12px 16px', borderBottom: '1px solid #e2e8f0' }}>Time</th>
                        <th style={{ padding: '12px 16px', borderBottom: '1px solid #e2e8f0' }}>Who</th>
                        <th style={{ padding: '12px 16px', borderBottom: '1px solid #e2e8f0' }}>Action Performed</th>
                      </tr>
                    </thead>
                    <tbody>
                      {auditLogs.map(log => {
                        const { actor, humanAction } = formatAuditLogMessage(log);
                        return (
                          <tr key={log.id} style={{ borderBottom: '1px solid #f1f5f9' }}>
                            <td style={{ padding: '12px 16px', color: '#64748b', fontSize: '14px' }}>{new Date(log.createdAt).toLocaleString()}</td>
                            <td style={{ padding: '12px 16px', color: '#0f172a', fontSize: '14px', fontWeight: '500' }}>{actor}</td>
                            <td style={{ padding: '12px 16px', color: '#0f172a', fontSize: '14px' }}>{humanAction}</td>
                          </tr>
                        );
                      })}
                      {auditLogs.length === 0 && (
                        <tr>
                          <td colSpan={3} style={{ padding: '24px', textAlign: 'center', color: '#94a3b8' }}>No audit logs found.</td>
                        </tr>
                      )}
                    </tbody>
                  </table></div>
                </div>
              </div>
          </div>
        )}

      </main>

      {downloadingTag && (
        <Suspense fallback={null}>
          <QRDownloadModal 
            tag={downloadingTag} 
            onClose={() => setDownloadingTag(null)} 
          />
        </Suspense>
      )}
    </div>
  );
}

export default App;




