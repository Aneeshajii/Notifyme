import React, { useState, useEffect, useCallback } from 'react';
import axios from 'axios';
import {
  ShieldAlert,
  ShieldCheck,
  Search,
  Lock,
  Unlock,
  Bot,
  LogOut,
  ExternalLink,
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Clock,
  Eye,
  X,
} from 'lucide-react';
import { getAdminAuthHeaders } from '../utils/adminAuth';

const API_BASE = import.meta.env.VITE_API_URL || 'https://notifyme-api-px9n.onrender.com/api';

interface Props {
  userId: string;
  focusAlertId?: string | null;
  onNavigateToAlert?: (alertId: string) => void;
  onUserUpdated?: (patch: Record<string, any>) => void;
}

const RISK_COLORS: Record<string, { bg: string; fg: string; border: string }> = {
  CRITICAL: { bg: '#fef2f2', fg: '#991b1b', border: '#fecaca' },
  HIGH: { bg: '#fff1f2', fg: '#be123c', border: '#fda4af' },
  MEDIUM: { bg: '#fffbeb', fg: '#b45309', border: '#fde68a' },
  LOW: { bg: '#eff6ff', fg: '#1d4ed8', border: '#bfdbfe' },
};

const STATUS_COLORS: Record<string, { bg: string; fg: string }> = {
  SUCCESS: { bg: '#ecfdf5', fg: '#047857' },
  FAILURE: { bg: '#fef2f2', fg: '#b91c1c' },
  BLOCKED: { bg: '#fff7ed', fg: '#c2410c' },
};

export const UserSecurityAuditSection: React.FC<Props> = ({
  userId,
  focusAlertId,
  onNavigateToAlert,
  onUserUpdated,
}) => {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [userInfo, setUserInfo] = useState<any>(null);
  const [summary, setSummary] = useState<{
    openAlertsCount: number;
    totalAlertsCount: number;
    highestOpenSeverity: string | null;
  }>({ openAlertsCount: 0, totalAlertsCount: 0, highestOpenSeverity: null });
  const [alerts, setAlerts] = useState<any[]>([]);
  const [logs, setLogs] = useState<any[]>([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [totalLogs, setTotalLogs] = useState(0);

  const [category, setCategory] = useState('ALL');
  const [riskLevel, setRiskLevel] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [search, setSearch] = useState('');
  const [selectedLog, setSelectedLog] = useState<any | null>(null);

  const [pendingAction, setPendingAction] = useState<string | null>(null);
  const [actionReason, setActionReason] = useState('');
  const [actionDurationHours, setActionDurationHours] = useState(24);
  const [actionBusy, setActionBusy] = useState(false);

  const fetchAudit = useCallback(async () => {
    if (!userId) return;
    setLoading(true);
    setError(null);
    try {
      const params: Record<string, any> = { page, limit: 15 };
      if (category !== 'ALL') params.category = category;
      if (riskLevel !== 'ALL') params.riskLevel = riskLevel;
      if (statusFilter !== 'ALL') params.status = statusFilter;
      if (search.trim()) params.search = search.trim();

      const res = await axios.get(`${API_BASE}/admin/users/${userId}/security-audit`, {
        headers: getAdminAuthHeaders(),
        params,
      });
      setUserInfo(res.data.user);
      setSummary(res.data.securitySummary || { openAlertsCount: 0, totalAlertsCount: 0, highestOpenSeverity: null });
      setAlerts(Array.isArray(res.data.alerts) ? res.data.alerts : []);
      setLogs(Array.isArray(res.data.logs) ? res.data.logs : []);
      setTotalPages(res.data.pagination?.totalPages || 1);
      setTotalLogs(res.data.pagination?.total || 0);
    } catch (err: any) {
      const msg = err?.response?.status === 403
        ? 'Master Admin privileges required to view Security & Audit history.'
        : (err?.response?.data?.error || 'Failed to load user security audit logs.');
      setError(msg);
    } finally {
      setLoading(false);
    }
  }, [userId, page, category, riskLevel, statusFilter, search]);

  useEffect(() => {
    setPage(1);
  }, [userId, category, riskLevel, statusFilter, search]);

  useEffect(() => {
    fetchAudit();
  }, [fetchAudit]);

  const executeSecurityAction = async () => {
    if (!pendingAction || !userId) return;
    setActionBusy(true);
    try {
      const res = await axios.post(
        `${API_BASE}/admin/users/${userId}/security-action`,
        {
          action: pendingAction,
          reason: actionReason.trim() || undefined,
          durationHours: actionDurationHours,
          confirmAction: true,
        },
        { headers: getAdminAuthHeaders() }
      );
      setPendingAction(null);
      setActionReason('');
      if (res.data?.user && onUserUpdated) {
        onUserUpdated(res.data.user);
      }
      await fetchAudit();
    } catch (err: any) {
      window.alert(err?.response?.data?.error || 'Failed to execute security action.');
    } finally {
      setActionBusy(false);
    }
  };

  const isRestricted = Boolean(userInfo?.restrictedUntil && new Date(userInfo.restrictedUntil) > new Date());
  const isAiDisabled = Boolean(userInfo?.aiDisabled);

  return (
    <div style={{ background: 'white', padding: '24px', borderRadius: '16px', boxShadow: '0 4px 6px -1px rgba(0,0,0,0.05)' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px', marginBottom: '16px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          <ShieldAlert size={20} color={summary.openAlertsCount > 0 ? '#dc2626' : '#4f46e5'} />
          <div>
            <h3 style={{ margin: 0, color: '#0f172a' }}>Security & Audit</h3>
            <span style={{ fontSize: '12px', color: '#64748b' }}>
              Paginated immutable event log ({totalLogs} total events)
            </span>
          </div>
        </div>

        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          {summary.openAlertsCount > 0 ? (
            <span style={{
              padding: '5px 12px',
              borderRadius: '999px',
              fontSize: '12px',
              fontWeight: 700,
              background: '#fef2f2',
              color: '#b91c1c',
              border: '1px solid #fecaca',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
            }}>
              <AlertTriangle size={14} />
              {summary.openAlertsCount} Open Security Alert{summary.openAlertsCount > 1 ? 's' : ''} ({summary.highestOpenSeverity})
            </span>
          ) : (
            <span style={{
              padding: '5px 12px',
              borderRadius: '999px',
              fontSize: '12px',
              fontWeight: 600,
              background: '#ecfdf5',
              color: '#047857',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
            }}>
              <ShieldCheck size={14} /> No Open Alerts
            </span>
          )}
          {isRestricted && (
            <span style={{ padding: '5px 10px', borderRadius: '999px', fontSize: '12px', fontWeight: 700, background: '#fff7ed', color: '#c2410c', border: '1px solid #fed7aa' }}>
              Restricted until {new Date(userInfo.restrictedUntil).toLocaleString()}
            </span>
          )}
          {isAiDisabled && (
            <span style={{ padding: '5px 10px', borderRadius: '999px', fontSize: '12px', fontWeight: 700, background: '#fef2f2', color: '#991b1b', border: '1px solid #fecaca' }}>
              AI Access Disabled
            </span>
          )}
        </div>
      </div>

      {error ? (
        <div style={{ padding: '16px', borderRadius: '10px', background: '#fef2f2', color: '#991b1b', fontSize: '13px' }}>
          {error}
        </div>
      ) : (
        <>
          {/* Master Admin Incident Actions */}
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', padding: '12px', background: '#f8fafc', borderRadius: '10px', border: '1px solid #e2e8f0', marginBottom: '16px' }}>
            <button
              type="button"
              onClick={() => setPendingAction(isRestricted || userInfo?.isBlocked ? 'restore_access' : 'restrict')}
              style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '7px 12px', borderRadius: '8px', border: 'none', cursor: 'pointer', fontSize: '12px', fontWeight: 600, background: isRestricted ? '#ecfdf5' : '#fff7ed', color: isRestricted ? '#047857' : '#c2410c' }}
            >
              {isRestricted || userInfo?.isBlocked ? <Unlock size={14} /> : <Lock size={14} />}
              {isRestricted || userInfo?.isBlocked ? 'Restore Access' : 'Restrict Temporarily'}
            </button>
            <button
              type="button"
              onClick={() => setPendingAction('revoke_sessions')}
              style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '7px 12px', borderRadius: '8px', border: '1px solid #fecaca', cursor: 'pointer', fontSize: '12px', fontWeight: 600, background: '#fef2f2', color: '#b91c1c' }}
            >
              <LogOut size={14} /> Revoke Active Sessions
            </button>
            <button
              type="button"
              onClick={() => setPendingAction(isAiDisabled ? 'enable_ai' : 'disable_ai')}
              style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '7px 12px', borderRadius: '8px', border: '1px solid #cbd5e1', cursor: 'pointer', fontSize: '12px', fontWeight: 600, background: 'white', color: '#0f172a' }}
            >
              <Bot size={14} /> {isAiDisabled ? 'Enable AI Access' : 'Disable AI Access'}
            </button>
          </div>

          {/* Confirmation Box */}
          {pendingAction && (
            <div style={{ padding: '14px', borderRadius: '10px', background: '#fffbeb', border: '1px solid #fcd34d', marginBottom: '16px' }}>
              <div style={{ fontWeight: 700, fontSize: '13px', color: '#92400e', marginBottom: '8px' }}>
                Confirm Security Action: {pendingAction.replace(/_/g, ' ').toUpperCase()}
              </div>
              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
                {pendingAction === 'restrict' && (
                  <select
                    value={actionDurationHours}
                    onChange={(e) => setActionDurationHours(Number(e.target.value))}
                    style={{ padding: '7px 10px', borderRadius: '6px', border: '1px solid #d97706', fontSize: '12px' }}
                  >
                    <option value={1}>1 Hour</option>
                    <option value={6}>6 Hours</option>
                    <option value={24}>24 Hours</option>
                    <option value={72}>3 Days</option>
                    <option value={168}>7 Days</option>
                  </select>
                )}
                <input
                  type="text"
                  value={actionReason}
                  onChange={(e) => setActionReason(e.target.value)}
                  placeholder="Investigation note / reason (audited)..."
                  style={{ flex: 1, minWidth: '200px', padding: '7px 10px', borderRadius: '6px', border: '1px solid #cbd5e1', fontSize: '12px' }}
                />
                <button
                  type="button"
                  disabled={actionBusy}
                  onClick={executeSecurityAction}
                  style={{ padding: '7px 14px', borderRadius: '6px', border: 'none', background: '#b45309', color: 'white', fontWeight: 700, fontSize: '12px', cursor: 'pointer' }}
                >
                  {actionBusy ? 'Applying...' : 'Confirm & Audit'}
                </button>
                <button
                  type="button"
                  onClick={() => { setPendingAction(null); setActionReason(''); }}
                  style={{ padding: '7px 12px', borderRadius: '6px', border: '1px solid #cbd5e1', background: 'white', color: '#475569', fontSize: '12px', cursor: 'pointer' }}
                >
                  Cancel
                </button>
              </div>
            </div>
          )}

          {/* User's Linked Security Alerts */}
          {alerts.length > 0 && (
            <div style={{ marginBottom: '18px' }}>
              <div style={{ fontSize: '12px', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: '#64748b', marginBottom: '8px' }}>
                Previous & Active Security Incidents ({alerts.length})
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', maxHeight: '200px', overflowY: 'auto' }}>
                {alerts.slice(0, 6).map((al) => {
                  const palette = RISK_COLORS[al.riskLevel] || RISK_COLORS.LOW;
                  const isFocused = focusAlertId && focusAlertId === al.id;
                  return (
                    <div
                      key={al.id}
                      style={{
                        padding: '10px 12px',
                        borderRadius: '8px',
                        background: isFocused ? '#fef3c7' : palette.bg,
                        border: `1px solid ${isFocused ? '#f59e0b' : palette.border}`,
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: '10px',
                      }}
                    >
                      <div style={{ minWidth: 0 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                          <span style={{ fontSize: '11px', fontWeight: 800, color: palette.fg }}>{al.riskLevel} ({al.riskScore ?? 50})</span>
                          <span style={{ fontSize: '11px', fontWeight: 600, color: '#475569' }}>{al.threatCategory || 'SECURITY'}</span>
                          <span style={{ fontSize: '11px', color: '#64748b' }}>Status: {al.status}</span>
                          {al.occurrenceCount > 1 && (
                            <span style={{ fontSize: '10px', fontWeight: 700, background: 'white', padding: '1px 6px', borderRadius: '999px' }}>
                              ×{al.occurrenceCount}
                            </span>
                          )}
                        </div>
                        <div style={{ fontSize: '13px', fontWeight: 600, color: '#0f172a', marginTop: '2px' }}>{al.reason}</div>
                      </div>
                      {onNavigateToAlert && (
                        <button
                          type="button"
                          onClick={() => onNavigateToAlert(al.id)}
                          style={{
                            flexShrink: 0,
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '4px',
                            padding: '6px 10px',
                            borderRadius: '6px',
                            border: '1px solid #cbd5e1',
                            background: 'white',
                            color: '#1e293b',
                            fontSize: '11px',
                            fontWeight: 600,
                            cursor: 'pointer',
                          }}
                        >
                          View Alert <ExternalLink size={12} />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Filters */}
          <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', marginBottom: '16px' }}>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              style={{ padding: '8px', borderRadius: '8px', border: '1px solid #cbd5e1', background: '#f8fafc', fontSize: '13px' }}
            >
              <option value="ALL">All Categories</option>
              <option value="AUTH">Authentication</option>
              <option value="AI_SECURITY">AI Security & Usage</option>
              <option value="ACCESS_CONTROL">Access Control / IDOR</option>
              <option value="INJECTION">Injection Probes</option>
              <option value="API_ABUSE">API / Upload Abuse</option>
              <option value="ADMIN">Admin Actions</option>
            </select>
            <select
              value={riskLevel}
              onChange={(e) => setRiskLevel(e.target.value)}
              style={{ padding: '8px', borderRadius: '8px', border: '1px solid #cbd5e1', background: '#f8fafc', fontSize: '13px' }}
            >
              <option value="ALL">All Risk Levels</option>
              <option value="CRITICAL">Critical</option>
              <option value="HIGH">High</option>
              <option value="MEDIUM">Medium</option>
              <option value="LOW">Low</option>
            </select>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              style={{ padding: '8px', borderRadius: '8px', border: '1px solid #cbd5e1', background: '#f8fafc', fontSize: '13px' }}
            >
              <option value="ALL">All Outcomes</option>
              <option value="SUCCESS">Success</option>
              <option value="FAILURE">Failure</option>
              <option value="BLOCKED">Blocked</option>
            </select>
            <div style={{ position: 'relative', flex: 1, minWidth: '180px' }}>
              <Search size={15} color="#94a3b8" style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)' }} />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search action, correlation ID, reason..."
                style={{ width: '100%', padding: '8px 8px 8px 32px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '13px' }}
              />
            </div>
          </div>

          {/* Audit Timeline */}
          {loading ? (
            <div style={{ padding: '24px', textAlign: 'center', color: '#64748b' }}>Loading paginated security audit...</div>
          ) : logs.length === 0 ? (
            <p style={{ color: '#94a3b8', textAlign: 'center', padding: '20px' }}>No audit entries match these filters.</p>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', maxHeight: '420px', overflowY: 'auto', paddingRight: '4px' }}>
              {logs.map((log) => {
                const riskStyle = RISK_COLORS[log.riskLevel || 'LOW'] || RISK_COLORS.LOW;
                const statusStyle = STATUS_COLORS[log.status || 'SUCCESS'] || STATUS_COLORS.SUCCESS;
                return (
                  <div
                    key={log.id}
                    onClick={() => setSelectedLog(log)}
                    style={{
                      padding: '12px',
                      borderLeft: `4px solid ${riskStyle.fg}`,
                      background: '#f8fafc',
                      borderRadius: '0 8px 8px 0',
                      cursor: 'pointer',
                      border: '1px solid #e2e8f0',
                      borderLeftWidth: '4px',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                        <strong style={{ color: '#0f172a', fontSize: '13px' }}>{log.actionDescription || log.action}</strong>
                        <span style={{ fontSize: '10px', fontWeight: 700, padding: '2px 7px', borderRadius: '999px', background: riskStyle.bg, color: riskStyle.fg }}>
                          {log.riskLevel || 'LOW'}
                        </span>
                        {log.status && (
                          <span style={{ fontSize: '10px', fontWeight: 700, padding: '2px 7px', borderRadius: '999px', background: statusStyle.bg, color: statusStyle.fg }}>
                            {log.status}
                          </span>
                        )}
                      </div>
                      <span style={{ fontSize: '11px', color: '#64748b', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                        <Clock size={12} /> {new Date(log.createdAt).toUTCString()}
                      </span>
                    </div>
                    <div style={{ fontSize: '12px', color: '#475569', marginTop: '4px', display: 'flex', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap' }}>
                      <span>
                        Action: <code>{log.action}</code> · IP: {log.ipAddress || 'N/A'} {log.platform ? `· ${log.platform}` : ''}
                      </span>
                      <span style={{ color: '#4f46e5', fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                        <Eye size={12} /> Inspect
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Pagination */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '14px', paddingTop: '12px', borderTop: '1px solid #e2e8f0' }}>
            <span style={{ fontSize: '12px', color: '#64748b' }}>Page {page} of {totalPages}</span>
            <div style={{ display: 'flex', gap: '8px' }}>
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                style={{ padding: '6px 10px', borderRadius: '6px', border: '1px solid #cbd5e1', background: 'white', cursor: page <= 1 ? 'not-allowed' : 'pointer', opacity: page <= 1 ? 0.5 : 1 }}
              >
                <ChevronLeft size={14} />
              </button>
              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                style={{ padding: '6px 10px', borderRadius: '6px', border: '1px solid #cbd5e1', background: 'white', cursor: page >= totalPages ? 'not-allowed' : 'pointer', opacity: page >= totalPages ? 0.5 : 1 }}
              >
                <ChevronRight size={14} />
              </button>
            </div>
          </div>
        </>
      )}

      {/* Detailed Audit Event Inspection Modal */}
      {selectedLog && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(15, 23, 42, 0.55)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1200, padding: '16px' }}>
          <div style={{ background: 'white', borderRadius: '14px', maxWidth: '620px', width: '100%', padding: '24px', maxHeight: '85vh', overflowY: 'auto' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
              <h3 style={{ margin: 0, color: '#0f172a' }}>Audit Event Details</h3>
              <button type="button" onClick={() => setSelectedLog(null)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#64748b' }}>
                <X size={20} />
              </button>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px', fontSize: '13px', marginBottom: '16px' }}>
              <div><strong>Event ID:</strong> <code>{selectedLog.id}</code></div>
              <div><strong>UTC Timestamp:</strong> {new Date(selectedLog.createdAt).toISOString()}</div>
              <div><strong>Action:</strong> <code>{selectedLog.action}</code></div>
              <div><strong>Category:</strong> {selectedLog.eventType || 'GENERAL'}</div>
              <div><strong>Status:</strong> {selectedLog.status || 'SUCCESS'}</div>
              <div><strong>Risk:</strong> {selectedLog.riskLevel || 'LOW'} ({selectedLog.riskScore ?? 0}/100)</div>
              <div><strong>IP Address:</strong> {selectedLog.ipAddress || 'N/A'}</div>
              <div><strong>Platform:</strong> {selectedLog.platform || 'N/A'}</div>
              <div style={{ gridColumn: '1 / -1' }}><strong>Request / Correlation ID:</strong> <code>{selectedLog.requestId || 'N/A'}</code></div>
              <div style={{ gridColumn: '1 / -1' }}><strong>Device Info:</strong> {selectedLog.deviceInfo || 'N/A'}</div>
              {selectedLog.detectionReason && (
                <div style={{ gridColumn: '1 / -1' }}><strong>Detection Reason:</strong> {selectedLog.detectionReason}</div>
              )}
            </div>
            {selectedLog.details && (
              <div style={{ background: '#f8fafc', padding: '12px', borderRadius: '8px', border: '1px solid #e2e8f0', marginBottom: '16px' }}>
                <div style={{ fontSize: '12px', fontWeight: 700, color: '#475569', marginBottom: '6px' }}>Redacted Metadata</div>
                <pre style={{ margin: 0, fontSize: '12px', whiteSpace: 'pre-wrap', wordBreak: 'break-word', color: '#0f172a' }}>
                  {selectedLog.details}
                </pre>
              </div>
            )}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
              {selectedLog.alertId && onNavigateToAlert && (
                <button
                  type="button"
                  onClick={() => {
                    const id = selectedLog.alertId;
                    setSelectedLog(null);
                    onNavigateToAlert(id);
                  }}
                  style={{ padding: '8px 14px', borderRadius: '8px', border: 'none', background: '#4f46e5', color: 'white', fontWeight: 600, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '6px' }}
                >
                  Open Related Security Alert <ExternalLink size={14} />
                </button>
              )}
              <button
                type="button"
                onClick={() => setSelectedLog(null)}
                style={{ padding: '8px 14px', borderRadius: '8px', border: '1px solid #cbd5e1', background: 'white', cursor: 'pointer' }}
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default UserSecurityAuditSection;
