import React, { useState, useEffect, useCallback, useRef } from 'react';
import axios from 'axios';
import { io, Socket } from 'socket.io-client';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
} from 'recharts';
import {
  ShieldAlert,
  ShieldCheck,
  AlertOctagon,
  Flame,
  AlertTriangle,
  Bot,
  Search,
  RefreshCw,
  ChevronLeft,
  ChevronRight,
  UserCheck,
  X,
  Lock,
  Unlock,
  LogOut,
  ExternalLink,
  MessageSquarePlus,
} from 'lucide-react';
import { getAdminAuthHeaders, getAdminToken } from '../utils/adminAuth';

const API_BASE = import.meta.env.VITE_API_URL || 'https://notifyme-api-px9n.onrender.com/api';
const SOCKET_URL = import.meta.env.VITE_SOCKET_URL || API_BASE.replace(/\/api\/?$/, '');

export interface SecurityAlertRecord {
  id: string;
  userId?: string | null;
  riskLevel: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL' | string;
  riskScore?: number;
  threatCategory?: string | null;
  reason: string;
  explanation?: string | null;
  ipAddress?: string | null;
  deviceInfo?: string | null;
  affectedEndpoint?: string | null;
  auditLogId?: string | null;
  requestId?: string | null;
  occurrenceCount?: number;
  status: string;
  anonymizedAt?: string | null;
  createdAt: string;
  updatedAt: string;
  notesList?: Array<{ id: string; byEmail?: string; note: string; createdAt: string; statusChangedTo?: string }>;
  user?: {
    id: string;
    name?: string | null;
    lastName?: string | null;
    email?: string | null;
    role?: string | null;
    isBlocked?: boolean;
    aiDisabled?: boolean;
    restrictedUntil?: string | null;
  } | null;
}

interface SecurityAlertsTabProps {
  initialAlertId?: string | null;
  onOpenUserProfile?: (userId: string, alertId?: string) => void;
  onOpenCountChange?: (openCount: number) => void;
}

const RISK_STYLE: Record<string, { bg: string; color: string; border: string }> = {
  CRITICAL: { bg: '#fef2f2', color: '#991b1b', border: '#fecaca' },
  HIGH: { bg: '#fff1f2', color: '#be123c', border: '#fda4af' },
  MEDIUM: { bg: '#fffbeb', color: '#b45309', border: '#fde68a' },
  LOW: { bg: '#eff6ff', color: '#1d4ed8', border: '#bfdbfe' },
};

const SecurityAlertsTab: React.FC<SecurityAlertsTabProps> = ({
  initialAlertId,
  onOpenUserProfile,
  onOpenCountChange,
}) => {
  const [alerts, setAlerts] = useState<SecurityAlertRecord[]>([]);
  const [summary, setSummary] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [liveConnected, setLiveConnected] = useState(false);

  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [totalAlerts, setTotalAlerts] = useState(0);

  // Filters
  const [riskFilter, setRiskFilter] = useState('ALL');
  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [userIdFilter, setUserIdFilter] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [searchQuery, setSearchQuery] = useState('');

  // Detail & Incident Drawer
  const [selectedAlertDetail, setSelectedAlertDetail] = useState<{ alert: SecurityAlertRecord; relatedAudits: any[] } | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [noteInput, setNoteInput] = useState('');
  const [pendingAction, setPendingAction] = useState<string | null>(null);
  const [actionReason, setActionReason] = useState('');
  const [busyAction, setBusyAction] = useState(false);

  const socketRef = useRef<Socket | null>(null);

  const fetchSummary = useCallback(async () => {
    try {
      const res = await axios.get(`${API_BASE}/admin/security-alerts/summary`, {
        headers: getAdminAuthHeaders(),
        params: { days: 14 },
      });
      setSummary(res.data);
      if (onOpenCountChange && typeof res.data?.counts?.unresolved === 'number') {
        onOpenCountChange(res.data.counts.unresolved);
      }
    } catch {
      // Handled via fetchAlerts error state if RBAC fails
    }
  }, [onOpenCountChange]);

  const fetchAlerts = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params: Record<string, any> = { page, limit: 20 };
      if (riskFilter !== 'ALL') params.riskLevel = riskFilter;
      if (categoryFilter !== 'ALL') params.threatCategory = categoryFilter;
      if (statusFilter !== 'ALL') params.status = statusFilter;
      if (userIdFilter.trim()) params.userId = userIdFilter.trim();
      if (startDate) params.startDate = startDate;
      if (endDate) params.endDate = endDate;
      if (searchQuery.trim()) params.search = searchQuery.trim();

      const res = await axios.get(`${API_BASE}/admin/security-alerts`, {
        headers: getAdminAuthHeaders(),
        params,
      });

      const list = Array.isArray(res.data?.alerts) ? res.data.alerts : (Array.isArray(res.data) ? res.data : []);
      setAlerts(list);
      setTotalPages(res.data?.pagination?.totalPages || 1);
      setTotalAlerts(res.data?.pagination?.total ?? list.length);
      if (onOpenCountChange && typeof res.data?.openCount === 'number') {
        onOpenCountChange(res.data.openCount);
      }
    } catch (err: any) {
      if (err?.response?.status === 403) {
        setError('Access denied: Security Alerts & Incident Management are strictly restricted to Master Admin accounts.');
      } else {
        setError(err?.response?.data?.error || 'Failed to load security alerts.');
      }
    } finally {
      setLoading(false);
    }
  }, [page, riskFilter, categoryFilter, statusFilter, userIdFilter, startDate, endDate, searchQuery, onOpenCountChange]);

  const openAlertDetail = useCallback(async (alertId: string) => {
    setDetailLoading(true);
    setPendingAction(null);
    setNoteInput('');
    try {
      const res = await axios.get(`${API_BASE}/admin/security-alerts/${alertId}`, {
        headers: getAdminAuthHeaders(),
      });
      setSelectedAlertDetail(res.data);
    } catch (err: any) {
      window.alert(err?.response?.data?.error || 'Failed to load alert details.');
    } finally {
      setDetailLoading(false);
    }
  }, []);

  useEffect(() => {
    setPage(1);
  }, [riskFilter, categoryFilter, statusFilter, userIdFilter, startDate, endDate, searchQuery]);

  useEffect(() => {
    fetchAlerts();
    fetchSummary();
  }, [fetchAlerts, fetchSummary]);

  useEffect(() => {
    if (initialAlertId) {
      openAlertDetail(initialAlertId);
    }
  }, [initialAlertId, openAlertDetail]);

  // Real-time Socket.IO subscription (master-admin-room)
  useEffect(() => {
    const token = getAdminToken();
    if (!token) return;

    const sock = io(SOCKET_URL, { transports: ['websocket', 'polling'] });
    socketRef.current = sock;

    sock.on('connect', () => {
      setLiveConnected(true);
      sock.emit('join-admin-room', { token });
    });

    sock.on('disconnect', () => setLiveConnected(false));

    sock.on('security:alert:new', () => {
      fetchAlerts();
      fetchSummary();
    });

    sock.on('security:alert:updated', (updated: SecurityAlertRecord) => {
      setAlerts((prev) => prev.map((a) => (a.id === updated.id ? { ...a, ...updated } : a)));
      fetchSummary();
    });

    return () => {
      sock.disconnect();
      socketRef.current = null;
    };
  }, [fetchAlerts, fetchSummary]);

  const handleStatusUpdate = async (alertId: string, status: string, note?: string) => {
    try {
      await axios.put(
        `${API_BASE}/admin/security-alerts/${alertId}/status`,
        { status, note },
        { headers: getAdminAuthHeaders() }
      );
      await Promise.all([fetchAlerts(), fetchSummary()]);
      if (selectedAlertDetail?.alert?.id === alertId) {
        await openAlertDetail(alertId);
      }
    } catch (err: any) {
      window.alert(err?.response?.data?.error || 'Failed to update alert status');
    }
  };

  const handleAddNote = async () => {
    if (!selectedAlertDetail?.alert?.id || !noteInput.trim()) return;
    setBusyAction(true);
    try {
      await axios.post(
        `${API_BASE}/admin/security-alerts/${selectedAlertDetail.alert.id}/notes`,
        { note: noteInput.trim() },
        { headers: getAdminAuthHeaders() }
      );
      setNoteInput('');
      await openAlertDetail(selectedAlertDetail.alert.id);
    } catch (err: any) {
      window.alert(err?.response?.data?.error || 'Failed to add note');
    } finally {
      setBusyAction(false);
    }
  };

  const handleUserIncidentAction = async () => {
    const targetUserId = selectedAlertDetail?.alert?.userId;
    if (!targetUserId || !pendingAction) return;
    setBusyAction(true);
    try {
      await axios.post(
        `${API_BASE}/admin/users/${targetUserId}/security-action`,
        {
          action: pendingAction,
          reason: actionReason.trim() || `Action taken from alert ${selectedAlertDetail?.alert?.id}`,
          confirmAction: true,
        },
        { headers: getAdminAuthHeaders() }
      );
      setPendingAction(null);
      setActionReason('');
      await Promise.all([openAlertDetail(selectedAlertDetail!.alert.id), fetchAlerts()]);
    } catch (err: any) {
      window.alert(err?.response?.data?.error || 'Failed to apply security action');
    } finally {
      setBusyAction(false);
    }
  };

  const counts = summary?.counts || { CRITICAL: 0, HIGH: 0, MEDIUM: 0, LOW: 0, unresolved: 0, resolved: 0, total: 0 };

  return (
    <div className="tab-content" style={{ animation: 'fadeIn 0.25s' }}>
      <div className="header-actions" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px' }}>
        <div>
          <h1 style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            Security Alerts & Threat Operations
            <span style={{
              fontSize: '11px',
              padding: '3px 10px',
              borderRadius: '999px',
              background: liveConnected ? '#ecfdf5' : '#f1f5f9',
              color: liveConnected ? '#047857' : '#64748b',
              fontWeight: 700,
            }}>
              {liveConnected ? 'LIVE MONITOR ACTIVE' : 'RECONNECTING'}
            </span>
          </h1>
          <p>Real-time Master Admin monitoring of AI probes, injection attempts, auth attacks, and access-control violations.</p>
        </div>
        <button
          type="button"
          onClick={() => { fetchAlerts(); fetchSummary(); }}
          style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '9px 14px', borderRadius: '8px', border: '1px solid #cbd5e1', background: 'white', cursor: 'pointer', fontWeight: 600 }}
        >
          <RefreshCw size={15} /> Refresh
        </button>
      </div>

      {error && (
        <div style={{ padding: '20px', borderRadius: '12px', background: '#fef2f2', border: '1px solid #fecaca', color: '#991b1b', marginBottom: '24px', fontWeight: 600 }}>
          {error}
        </div>
      )}

      {/* KPI Cards */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(165px, 1fr))', gap: '16px', marginBottom: '24px' }}>
        <div style={{ background: 'white', padding: '18px', borderRadius: '14px', borderLeft: '4px solid #991b1b', boxShadow: '0 4px 6px -1px rgba(0,0,0,0.05)' }}>
          <div style={{ color: '#64748b', fontSize: '12px', fontWeight: 700, display: 'flex', alignItems: 'center', gap: '6px' }}>
            <AlertOctagon size={16} color="#991b1b" /> CRITICAL ALERTS
          </div>
          <div style={{ fontSize: '28px', fontWeight: 800, color: '#991b1b', marginTop: '6px' }}>{counts.CRITICAL}</div>
        </div>
        <div style={{ background: 'white', padding: '18px', borderRadius: '14px', borderLeft: '4px solid #e11d48', boxShadow: '0 4px 6px -1px rgba(0,0,0,0.05)' }}>
          <div style={{ color: '#64748b', fontSize: '12px', fontWeight: 700, display: 'flex', alignItems: 'center', gap: '6px' }}>
            <Flame size={16} color="#e11d48" /> HIGH RISK
          </div>
          <div style={{ fontSize: '28px', fontWeight: 800, color: '#be123c', marginTop: '6px' }}>{counts.HIGH}</div>
        </div>
        <div style={{ background: 'white', padding: '18px', borderRadius: '14px', borderLeft: '4px solid #d97706', boxShadow: '0 4px 6px -1px rgba(0,0,0,0.05)' }}>
          <div style={{ color: '#64748b', fontSize: '12px', fontWeight: 700, display: 'flex', alignItems: 'center', gap: '6px' }}>
            <AlertTriangle size={16} color="#d97706" /> MEDIUM RISK
          </div>
          <div style={{ fontSize: '28px', fontWeight: 800, color: '#b45309', marginTop: '6px' }}>{counts.MEDIUM}</div>
        </div>
        <div style={{ background: 'white', padding: '18px', borderRadius: '14px', borderLeft: '4px solid #2563eb', boxShadow: '0 4px 6px -1px rgba(0,0,0,0.05)' }}>
          <div style={{ color: '#64748b', fontSize: '12px', fontWeight: 700, display: 'flex', alignItems: 'center', gap: '6px' }}>
            <ShieldAlert size={16} color="#2563eb" /> LOW RISK
          </div>
          <div style={{ fontSize: '28px', fontWeight: 800, color: '#1d4ed8', marginTop: '6px' }}>{counts.LOW}</div>
        </div>
        <div style={{ background: 'white', padding: '18px', borderRadius: '14px', borderLeft: '4px solid #f59e0b', boxShadow: '0 4px 6px -1px rgba(0,0,0,0.05)' }}>
          <div style={{ color: '#64748b', fontSize: '12px', fontWeight: 700 }}>UNRESOLVED</div>
          <div style={{ fontSize: '28px', fontWeight: 800, color: '#0f172a', marginTop: '6px' }}>{counts.unresolved}</div>
        </div>
        <div style={{ background: 'white', padding: '18px', borderRadius: '14px', borderLeft: '4px solid #10b981', boxShadow: '0 4px 6px -1px rgba(0,0,0,0.05)' }}>
          <div style={{ color: '#64748b', fontSize: '12px', fontWeight: 700, display: 'flex', alignItems: 'center', gap: '6px' }}>
            <ShieldCheck size={16} color="#10b981" /> RESOLVED
          </div>
          <div style={{ fontSize: '28px', fontWeight: 800, color: '#047857', marginTop: '6px' }}>{counts.resolved}</div>
        </div>
      </div>

      {/* Trends + Intelligence Row */}
      {summary && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(290px, 1fr))', gap: '18px', marginBottom: '24px' }}>
          <div style={{ background: 'white', padding: '20px', borderRadius: '14px', boxShadow: '0 4px 6px -1px rgba(0,0,0,0.05)' }}>
            <h3 style={{ margin: '0 0 12px', fontSize: '15px', color: '#0f172a' }}>Alert Trends Over Time (14 Days)</h3>
            <div style={{ width: '100%', height: 190 }}>
              <ResponsiveContainer>
                <AreaChart data={summary.trends || []}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="date" tickFormatter={(v) => String(v).slice(5)} fontSize={11} />
                  <YAxis allowDecimals={false} fontSize={11} />
                  <Tooltip />
                  <Area type="monotone" dataKey="CRITICAL" stackId="1" stroke="#991b1b" fill="#fecaca" />
                  <Area type="monotone" dataKey="HIGH" stackId="1" stroke="#e11d48" fill="#fda4af" />
                  <Area type="monotone" dataKey="MEDIUM" stackId="1" stroke="#d97706" fill="#fde68a" />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div style={{ background: 'white', padding: '20px', borderRadius: '14px', boxShadow: '0 4px 6px -1px rgba(0,0,0,0.05)' }}>
            <h3 style={{ margin: '0 0 12px', fontSize: '15px', color: '#0f172a' }}>Common Attack Categories & Top Flagged Users</h3>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginBottom: '14px' }}>
              {(summary.topCategories || []).map((c: any) => (
                <span key={c.category} style={{ padding: '4px 10px', borderRadius: '999px', background: '#f1f5f9', fontSize: '12px', fontWeight: 600, color: '#334155' }}>
                  {c.category}: <strong>{c.count}</strong>
                </span>
              ))}
              {(!summary.topCategories || summary.topCategories.length === 0) && (
                <span style={{ fontSize: '12px', color: '#94a3b8' }}>No threat categories recorded yet.</span>
              )}
            </div>
            <div style={{ fontSize: '12px', fontWeight: 700, color: '#64748b', marginBottom: '8px' }}>MOST FLAGGED ACCOUNTS</div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', maxHeight: '115px', overflowY: 'auto' }}>
              {(summary.topFlaggedAccounts || []).slice(0, 5).map((acc: any) => (
                <div key={acc.userId} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '12px', padding: '6px 8px', background: '#f8fafc', borderRadius: '8px' }}>
                  <div>
                    <strong>{acc.user?.name || acc.userId}</strong>{' '}
                    <span style={{ color: '#64748b' }}>({acc.alertCount} alerts · max score {acc.maxRiskScore})</span>
                  </div>
                  {onOpenUserProfile && (
                    <button
                      type="button"
                      onClick={() => onOpenUserProfile(acc.userId)}
                      style={{ background: 'none', border: 'none', color: '#4f46e5', fontWeight: 600, cursor: 'pointer', fontSize: '11px' }}
                    >
                      Profile →
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>

          <div style={{ background: 'white', padding: '20px', borderRadius: '14px', boxShadow: '0 4px 6px -1px rgba(0,0,0,0.05)' }}>
            <h3 style={{ margin: '0 0 12px', fontSize: '15px', color: '#0f172a', display: 'flex', alignItems: 'center', gap: '6px' }}>
              <Bot size={17} color="#4f46e5" /> Recent Suspicious AI Activity
            </h3>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', maxHeight: '175px', overflowY: 'auto' }}>
              {(summary.recentAiActivity || []).slice(0, 5).map((aiAlert: any) => (
                <div
                  key={aiAlert.id}
                  onClick={() => openAlertDetail(aiAlert.id)}
                  style={{ padding: '8px 10px', borderRadius: '8px', background: '#f8fafc', border: '1px solid #e2e8f0', cursor: 'pointer', fontSize: '12px' }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 700, color: '#0f172a' }}>
                    <span>{aiAlert.user?.name || aiAlert.userId || 'User'}</span>
                    <span style={{ color: RISK_STYLE[aiAlert.riskLevel]?.color || '#64748b' }}>{aiAlert.riskLevel}</span>
                  </div>
                  <div style={{ color: '#475569', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {aiAlert.reason}
                  </div>
                </div>
              ))}
              {(!summary.recentAiActivity || summary.recentAiActivity.length === 0) && (
                <span style={{ fontSize: '12px', color: '#94a3b8' }}>No recent suspicious AI prompts.</span>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Filter Bar */}
      <div style={{ background: 'white', padding: '16px', borderRadius: '14px', boxShadow: '0 4px 6px -1px rgba(0,0,0,0.05)', marginBottom: '18px', display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '10px' }}>
        <select value={riskFilter} onChange={(e) => setRiskFilter(e.target.value)} style={{ padding: '8px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '13px' }}>
          <option value="ALL">All Severities</option>
          <option value="CRITICAL">Critical</option>
          <option value="HIGH">High</option>
          <option value="MEDIUM">Medium</option>
          <option value="LOW">Low</option>
        </select>
        <select value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)} style={{ padding: '8px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '13px' }}>
          <option value="ALL">All Threat Categories</option>
          <option value="AI_SECURITY">AI Security</option>
          <option value="DB_ACCESS">DB Access Attempt</option>
          <option value="AUTH_ATTACK">Authentication Attack</option>
          <option value="API_ABUSE">API / Upload Abuse</option>
          <option value="ACCESS_CONTROL">IDOR / Access Control</option>
          <option value="INJECTION">SQLi / NoSQLi / XSS</option>
          <option value="SUSPICIOUS_USER">Suspicious Activity</option>
        </select>
        <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} style={{ padding: '8px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '13px' }}>
          <option value="ALL">All Statuses</option>
          <option value="unresolved">Unresolved Only</option>
          <option value="resolved_all">Resolved / Dismissed</option>
          <option value="new">New</option>
          <option value="investigating">Investigating</option>
          <option value="escalated">Escalated</option>
          <option value="resolved">Resolved</option>
        </select>
        <input
          type="text"
          value={userIdFilter}
          onChange={(e) => setUserIdFilter(e.target.value)}
          placeholder="Filter by User ID..."
          style={{ padding: '8px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '13px' }}
        />
        <input
          type="date"
          value={startDate}
          onChange={(e) => setStartDate(e.target.value)}
          title="Start Date"
          style={{ padding: '8px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '13px' }}
        />
        <input
          type="date"
          value={endDate}
          onChange={(e) => setEndDate(e.target.value)}
          title="End Date"
          style={{ padding: '8px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '13px' }}
        />
        <div style={{ position: 'relative' }}>
          <Search size={15} color="#94a3b8" style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)' }} />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search reason, endpoint..."
            style={{ width: '100%', padding: '8px 8px 8px 32px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '13px' }}
          />
        </div>
      </div>

      {/* Alerts Table */}
      <div style={{ background: 'white', borderRadius: '16px', overflow: 'hidden', boxShadow: '0 4px 6px -1px rgba(0,0,0,0.05)' }}>
        <div style={{ padding: '16px 24px', borderBottom: '1px solid #e2e8f0', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <h3 style={{ margin: 0, color: '#0f172a', fontSize: '16px' }}>Security Incident Feed ({totalAlerts})</h3>
          <span style={{ fontSize: '12px', color: '#64748b' }}>Page {page} of {totalPages}</span>
        </div>

        {loading ? (
          <div style={{ padding: '40px', textAlign: 'center', color: '#64748b' }}>Loading security alerts...</div>
        ) : alerts.length === 0 ? (
          <div style={{ padding: '40px', textAlign: 'center', color: '#64748b' }}>No security alerts matching the current filters.</div>
        ) : (
          <div className="table-responsive">
            <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', minWidth: '920px' }}>
              <thead>
                <tr style={{ background: '#f8fafc', borderBottom: '1px solid #e2e8f0', fontSize: '12px', color: '#64748b' }}>
                  <th style={{ padding: '14px 16px' }}>Alert / Timestamp (UTC)</th>
                  <th style={{ padding: '14px 16px' }}>User</th>
                  <th style={{ padding: '14px 16px' }}>Category & Endpoint</th>
                  <th style={{ padding: '14px 16px' }}>Risk</th>
                  <th style={{ padding: '14px 16px' }}>Detection Reason & Source</th>
                  <th style={{ padding: '14px 16px' }}>Status</th>
                  <th style={{ padding: '14px 16px', textAlign: 'right' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {alerts.map((alert) => {
                  const style = RISK_STYLE[alert.riskLevel] || RISK_STYLE.LOW;
                  return (
                    <tr key={alert.id} style={{ borderBottom: '1px solid #e2e8f0', fontSize: '13px' }}>
                      <td style={{ padding: '14px 16px', whiteSpace: 'nowrap' }}>
                        <div style={{ fontWeight: 700, color: '#0f172a' }}>#{alert.id.slice(0, 8)}</div>
                        <div style={{ fontSize: '11px', color: '#64748b' }}>{new Date(alert.createdAt).toISOString().replace('T', ' ').slice(0, 19)} UTC</div>
                        {alert.occurrenceCount && alert.occurrenceCount > 1 && (
                          <span style={{ fontSize: '10px', fontWeight: 700, background: '#fef3c7', color: '#92400e', padding: '1px 6px', borderRadius: '999px' }}>
                            {alert.occurrenceCount} grouped events
                          </span>
                        )}
                      </td>
                      <td style={{ padding: '14px 16px' }}>
                        {alert.user ? (
                          <>
                            <div style={{ fontWeight: 700, color: '#0f172a' }}>{alert.user.name || 'User'} {alert.user.lastName || ''}</div>
                            <div style={{ fontSize: '11px', color: '#64748b' }}>{alert.user.email}</div>
                            <div style={{ fontSize: '10px', color: '#94a3b8' }}>ID: {alert.user.id.slice(0, 10)}…</div>
                          </>
                        ) : (
                          <span style={{ fontSize: '12px', color: '#64748b', fontStyle: 'italic' }}>
                            {alert.anonymizedAt ? 'Anonymized User' : 'Pre-Auth / Anonymous'}
                          </span>
                        )}
                      </td>
                      <td style={{ padding: '14px 16px' }}>
                        <span style={{ padding: '3px 8px', borderRadius: '6px', background: '#eef2ff', color: '#4338ca', fontSize: '11px', fontWeight: 700 }}>
                          {alert.threatCategory || 'SECURITY'}
                        </span>
                        <div style={{ fontSize: '11px', color: '#475569', marginTop: '4px' }}>
                          <code>{alert.affectedEndpoint || 'API'}</code>
                        </div>
                      </td>
                      <td style={{ padding: '14px 16px' }}>
                        <span style={{ padding: '4px 10px', borderRadius: '999px', fontSize: '11px', fontWeight: 800, background: style.bg, color: style.color, border: `1px solid ${style.border}` }}>
                          {alert.riskLevel} · {alert.riskScore ?? 50}
                        </span>
                      </td>
                      <td style={{ padding: '14px 16px', maxWidth: '280px' }}>
                        <div style={{ fontWeight: 700, color: '#0f172a' }}>{alert.reason}</div>
                        <div style={{ fontSize: '11px', color: '#64748b', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={alert.explanation || ''}>
                          {alert.ipAddress ? `IP ${alert.ipAddress} · ` : ''}{alert.explanation || ''}
                        </div>
                      </td>
                      <td style={{ padding: '14px 16px' }}>
                        <select
                          value={alert.status}
                          onChange={(e) => handleStatusUpdate(alert.id, e.target.value)}
                          style={{ padding: '6px 8px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '12px', fontWeight: 600, background: alert.status === 'new' ? '#fffbeb' : '#f8fafc' }}
                        >
                          <option value="new">New</option>
                          <option value="investigating">Investigating</option>
                          <option value="escalated">Escalated</option>
                          <option value="resolved">Resolved</option>
                          <option value="dismissed">Dismissed</option>
                        </select>
                      </td>
                      <td style={{ padding: '14px 16px', textAlign: 'right', whiteSpace: 'nowrap' }}>
                        <div style={{ display: 'inline-flex', gap: '6px' }}>
                          <button
                            type="button"
                            onClick={() => openAlertDetail(alert.id)}
                            style={{ padding: '6px 10px', borderRadius: '6px', border: '1px solid #cbd5e1', background: 'white', cursor: 'pointer', fontSize: '12px', fontWeight: 600 }}
                          >
                            Investigate
                          </button>
                          {alert.userId && onOpenUserProfile && (
                            <button
                              type="button"
                              onClick={() => onOpenUserProfile(alert.userId!, alert.id)}
                              style={{ padding: '6px 10px', borderRadius: '6px', border: 'none', background: '#4f46e5', color: 'white', cursor: 'pointer', fontSize: '12px', fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                            >
                              <UserCheck size={13} /> Audit
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination */}
        <div style={{ padding: '14px 24px', borderTop: '1px solid #e2e8f0', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span style={{ fontSize: '12px', color: '#64748b' }}>Showing {alerts.length} of {totalAlerts} incidents</span>
          <div style={{ display: 'flex', gap: '8px' }}>
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              style={{ padding: '6px 12px', borderRadius: '6px', border: '1px solid #cbd5e1', background: 'white', cursor: page <= 1 ? 'not-allowed' : 'pointer', opacity: page <= 1 ? 0.5 : 1 }}
            >
              <ChevronLeft size={15} />
            </button>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              style={{ padding: '6px 12px', borderRadius: '6px', border: '1px solid #cbd5e1', background: 'white', cursor: page >= totalPages ? 'not-allowed' : 'pointer', opacity: page >= totalPages ? 0.5 : 1 }}
            >
              <ChevronRight size={15} />
            </button>
          </div>
        </div>
      </div>

      {/* Incident Investigation Drawer / Modal */}
      {(selectedAlertDetail || detailLoading) && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(15, 23, 42, 0.55)', display: 'flex', justifyContent: 'flex-end', zIndex: 1200 }}>
          <div style={{ background: 'white', width: '100%', maxWidth: '580px', height: '100%', overflowY: 'auto', padding: '24px', boxShadow: '-8px 0 30px rgba(0,0,0,0.15)' }}>
            {detailLoading && !selectedAlertDetail ? (
              <div style={{ padding: '40px', textAlign: 'center', color: '#64748b' }}>Loading incident details...</div>
            ) : selectedAlertDetail && (
              <>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
                  <div>
                    <div style={{ fontSize: '12px', color: '#64748b' }}>INCIDENT #{selectedAlertDetail.alert.id}</div>
                    <h2 style={{ margin: '2px 0 0', color: '#0f172a', fontSize: '20px' }}>{selectedAlertDetail.alert.reason}</h2>
                  </div>
                  <button type="button" onClick={() => setSelectedAlertDetail(null)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#64748b' }}>
                    <X size={22} />
                  </button>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px', padding: '14px', background: '#f8fafc', borderRadius: '10px', fontSize: '13px', marginBottom: '16px' }}>
                  <div><strong>Severity:</strong> {selectedAlertDetail.alert.riskLevel} ({selectedAlertDetail.alert.riskScore ?? 50}/100)</div>
                  <div><strong>Category:</strong> {selectedAlertDetail.alert.threatCategory || 'SECURITY'}</div>
                  <div><strong>Endpoint:</strong> <code>{selectedAlertDetail.alert.affectedEndpoint || 'N/A'}</code></div>
                  <div><strong>Source IP:</strong> {selectedAlertDetail.alert.ipAddress || 'N/A'}</div>
                  <div><strong>Correlation ID:</strong> <code>{selectedAlertDetail.alert.requestId || 'N/A'}</code></div>
                  <div><strong>Occurrences:</strong> {selectedAlertDetail.alert.occurrenceCount || 1}</div>
                  <div style={{ gridColumn: '1 / -1' }}><strong>Device:</strong> {selectedAlertDetail.alert.deviceInfo || 'N/A'}</div>
                  {selectedAlertDetail.alert.explanation && (
                    <div style={{ gridColumn: '1 / -1' }}><strong>Redacted Evidence / Reason:</strong> {selectedAlertDetail.alert.explanation}</div>
                  )}
                </div>

                {/* Quick User Actions */}
                {selectedAlertDetail.alert.userId && (
                  <div style={{ padding: '12px', border: '1px solid #e2e8f0', borderRadius: '10px', marginBottom: '16px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
                      <strong style={{ fontSize: '13px', color: '#0f172a' }}>
                        Account: {selectedAlertDetail.alert.user?.name || selectedAlertDetail.alert.userId}
                      </strong>
                      {onOpenUserProfile && (
                        <button
                          type="button"
                          onClick={() => {
                            const uid = selectedAlertDetail.alert.userId!;
                            const aid = selectedAlertDetail.alert.id;
                            setSelectedAlertDetail(null);
                            onOpenUserProfile(uid, aid);
                          }}
                          style={{ background: 'none', border: 'none', color: '#4f46e5', fontWeight: 700, cursor: 'pointer', fontSize: '12px', display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                        >
                          Open User Security Profile <ExternalLink size={12} />
                        </button>
                      )}
                    </div>
                    <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                      <button type="button" onClick={() => setPendingAction('restrict')} style={{ padding: '6px 10px', borderRadius: '6px', border: 'none', background: '#fff7ed', color: '#c2410c', fontSize: '12px', fontWeight: 600, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                        <Lock size={13} /> Restrict 24h
                      </button>
                      <button type="button" onClick={() => setPendingAction('revoke_sessions')} style={{ padding: '6px 10px', borderRadius: '6px', border: '1px solid #fecaca', background: '#fef2f2', color: '#b91c1c', fontSize: '12px', fontWeight: 600, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                        <LogOut size={13} /> Revoke Sessions
                      </button>
                      <button type="button" onClick={() => setPendingAction(selectedAlertDetail.alert.user?.aiDisabled ? 'enable_ai' : 'disable_ai')} style={{ padding: '6px 10px', borderRadius: '6px', border: '1px solid #cbd5e1', background: 'white', fontSize: '12px', fontWeight: 600, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                        <Bot size={13} /> {selectedAlertDetail.alert.user?.aiDisabled ? 'Enable AI' : 'Disable AI'}
                      </button>
                      <button type="button" onClick={() => setPendingAction('restore_access')} style={{ padding: '6px 10px', borderRadius: '6px', border: 'none', background: '#ecfdf5', color: '#047857', fontSize: '12px', fontWeight: 600, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                        <Unlock size={13} /> Restore Access
                      </button>
                    </div>

                    {pendingAction && (
                      <div style={{ marginTop: '10px', padding: '10px', background: '#fffbeb', borderRadius: '8px', border: '1px solid #fcd34d' }}>
                        <div style={{ fontSize: '12px', fontWeight: 700, color: '#92400e', marginBottom: '6px' }}>
                          Confirm {pendingAction.replace(/_/g, ' ').toUpperCase()}?
                        </div>
                        <div style={{ display: 'flex', gap: '6px' }}>
                          <input
                            type="text"
                            value={actionReason}
                            onChange={(e) => setActionReason(e.target.value)}
                            placeholder="Reason (optional)..."
                            style={{ flex: 1, padding: '6px 8px', borderRadius: '6px', border: '1px solid #cbd5e1', fontSize: '12px' }}
                          />
                          <button type="button" disabled={busyAction} onClick={handleUserIncidentAction} style={{ padding: '6px 12px', borderRadius: '6px', border: 'none', background: '#b45309', color: 'white', fontWeight: 700, fontSize: '12px', cursor: 'pointer' }}>
                            Confirm
                          </button>
                          <button type="button" onClick={() => setPendingAction(null)} style={{ padding: '6px 10px', borderRadius: '6px', border: '1px solid #cbd5e1', background: 'white', fontSize: '12px', cursor: 'pointer' }}>
                            Cancel
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* Workflow Status Buttons */}
                <div style={{ display: 'flex', gap: '8px', marginBottom: '18px', flexWrap: 'wrap' }}>
                  <button type="button" onClick={() => handleStatusUpdate(selectedAlertDetail.alert.id, 'investigating')} style={{ padding: '8px 12px', borderRadius: '8px', border: 'none', background: '#e0e7ff', color: '#3730a3', fontWeight: 700, fontSize: '12px', cursor: 'pointer' }}>
                    Mark Investigating
                  </button>
                  <button type="button" onClick={() => handleStatusUpdate(selectedAlertDetail.alert.id, 'resolved')} style={{ padding: '8px 12px', borderRadius: '8px', border: 'none', background: '#d1fae5', color: '#065f46', fontWeight: 700, fontSize: '12px', cursor: 'pointer' }}>
                    Mark Resolved
                  </button>
                  <button type="button" onClick={() => handleStatusUpdate(selectedAlertDetail.alert.id, 'dismissed')} style={{ padding: '8px 12px', borderRadius: '8px', border: '1px solid #cbd5e1', background: 'white', color: '#475569', fontWeight: 600, fontSize: '12px', cursor: 'pointer' }}>
                    Dismiss
                  </button>
                </div>

                {/* Investigation Notes */}
                <div style={{ marginBottom: '18px' }}>
                  <h4 style={{ margin: '0 0 8px', fontSize: '13px', color: '#0f172a' }}>Investigation Notes</h4>
                  <div style={{ display: 'flex', gap: '8px', marginBottom: '10px' }}>
                    <input
                      type="text"
                      value={noteInput}
                      onChange={(e) => setNoteInput(e.target.value)}
                      placeholder="Add redacted investigation note..."
                      style={{ flex: 1, padding: '8px 10px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '13px' }}
                    />
                    <button
                      type="button"
                      disabled={busyAction || !noteInput.trim()}
                      onClick={handleAddNote}
                      style={{ padding: '8px 12px', borderRadius: '8px', border: 'none', background: '#4f46e5', color: 'white', fontWeight: 600, fontSize: '12px', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                    >
                      <MessageSquarePlus size={14} /> Add Note
                    </button>
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                    {(selectedAlertDetail.alert.notesList || []).map((n) => (
                      <div key={n.id} style={{ padding: '8px 10px', background: '#f8fafc', borderRadius: '8px', fontSize: '12px', border: '1px solid #e2e8f0' }}>
                        <div style={{ color: '#0f172a' }}>{n.note}</div>
                        <div style={{ fontSize: '11px', color: '#64748b', marginTop: '2px' }}>
                          {n.byEmail || 'Master Admin'} · {new Date(n.createdAt).toLocaleString()}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Related Audit Events */}
                <div>
                  <h4 style={{ margin: '0 0 8px', fontSize: '13px', color: '#0f172a' }}>
                    Related Immutable Audit Events ({selectedAlertDetail.relatedAudits.length})
                  </h4>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                    {selectedAlertDetail.relatedAudits.map((log) => (
                      <div key={log.id} style={{ padding: '8px 10px', background: '#f8fafc', borderRadius: '8px', fontSize: '12px', borderLeft: '3px solid #4f46e5' }}>
                        <div style={{ fontWeight: 700, color: '#0f172a' }}>{log.actionDescription || log.action}</div>
                        <div style={{ fontSize: '11px', color: '#64748b' }}>
                          {new Date(log.createdAt).toISOString()} · IP {log.ipAddress || 'N/A'} · Req {log.requestId || 'N/A'}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export default SecurityAlertsTab;
