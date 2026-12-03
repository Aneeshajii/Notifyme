import React, { useEffect, useState } from 'react';
import { Bell, Sparkles, CheckCheck, Shield, AlertTriangle, Calendar, MessageSquare, Info } from 'lucide-react';
import axios from 'axios';

const API_BASE = import.meta.env.VITE_API_URL || 'https://notifyme-api-px9n.onrender.com/api';

function getSafeActionUrl(rawUrl?: string | null): string | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  // Allow internal app-relative routes
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) return trimmed;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return null;
    const host = parsed.hostname.toLowerCase();
    const isApproved =
      host === 'getnotifye.com' ||
      host.endsWith('.getnotifye.com') ||
      host === 'notifymehh.vercel.app' ||
      host === 'getnotifye-web-portal.vercel.app' ||
      host === 'getnotifye-scanner.vercel.app' ||
      host === 'getnotifye-admin.vercel.app' ||
      host === 'play.google.com' ||
      host === 'apps.apple.com';
    return isApproved ? parsed.toString() : null;
  } catch {
    return null;
  }
}

export default function NotificationsHistory() {
  const [notifications, setNotifications] = useState<any[]>([]);
  const [activeAnnouncements, setActiveAnnouncements] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<'all' | 'announcements' | 'security' | 'unread'>('all');

  const fetchAll = async () => {
    setLoading(true);
    const token = localStorage.getItem('userToken') || localStorage.getItem('token');
    const headers = token ? { Authorization: `Bearer ${token}` } : {};

    try {
      const [notifRes, annRes] = await Promise.all([
        axios.get(`${API_BASE}/notifications`, { headers }).catch(() => ({ data: [] })),
        axios.get(`${API_BASE}/announcements/active`, { headers }).catch(() => ({ data: [] }))
      ]);

      setNotifications(Array.isArray(notifRes.data) ? notifRes.data : []);
      setActiveAnnouncements(Array.isArray(annRes.data) ? annRes.data : []);
    } catch (err) {
      console.error('Error fetching notifications:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchAll();
  }, []);

  const markAsRead = async (id: string) => {
    const token = localStorage.getItem('userToken') || localStorage.getItem('token');
    try {
      await axios.put(`${API_BASE}/notifications/${id}/read`, {}, {
        headers: token ? { Authorization: `Bearer ${token}` } : {}
      });
      setNotifications(prev => prev.map(n => n.id === id ? { ...n, isRead: true } : n));
    } catch (err) {
      console.error(err);
    }
  };

  const getFilteredItems = () => {
    let items = [...notifications];
    if (filter === 'unread') {
      items = items.filter(n => !n.isRead);
    } else if (filter === 'announcements') {
      items = items.filter(n => n.type === 'system' || n.title?.toLowerCase().includes('announcement'));
    } else if (filter === 'security') {
      items = items.filter(n => n.type === 'security');
    }
    return items;
  };

  const filteredItems = getFilteredItems();

  return (
    <div style={{ animation: 'fadeIn 0.3s ease-out' }}>
      <div className="header-actions" style={{ marginBottom: '24px' }}>
        <div>
          <h1 style={{ fontSize: '26px', fontWeight: '800', color: '#0f172a', margin: '0 0 6px 0' }}>Notifications & Announcements History</h1>
          <p style={{ color: '#64748b', margin: 0 }}>Review all announcements, account alerts, and system notices sent to your account.</p>
        </div>
      </div>

      {/* Active Broadcast Banner if any */}
      {activeAnnouncements.length > 0 && (
        <div style={{ marginBottom: '24px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
          {activeAnnouncements.map(ann => (
            <div key={ann.id} style={{ background: 'linear-gradient(135deg, #eef2ff 0%, #e0e7ff 100%)', border: '1px solid #c7d2fe', borderRadius: '16px', padding: '20px 24px', display: 'flex', gap: '18px', alignItems: 'center' }}>
              <div style={{ background: '#4f46e5', color: 'white', padding: '12px', borderRadius: '12px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <Sparkles size={24} />
              </div>
              <div style={{ flex: 1 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '4px' }}>
                  <span style={{ background: '#4f46e5', color: 'white', fontSize: '11px', fontWeight: '800', padding: '2px 8px', borderRadius: '100px', textTransform: 'uppercase' }}>Active Broadcast</span>
                  <h3 style={{ fontSize: '17px', fontWeight: '700', color: '#1e1b4b', margin: 0 }}>{ann.title}</h3>
                </div>
                <p style={{ color: '#4338ca', fontSize: '14px', margin: 0 }}>{ann.description}</p>
              </div>
              {(() => {
                const safeHref = getSafeActionUrl(ann.actionUrl);
                if (!safeHref) return null;
                return (
                  <a href={safeHref} target="_blank" rel="noopener noreferrer" style={{ padding: '8px 16px', background: '#4f46e5', color: 'white', borderRadius: '8px', fontWeight: '600', fontSize: '13px', textDecoration: 'none', whiteSpace: 'nowrap' }}>
                    {ann.actionButtonText || 'Learn More'}
                  </a>
                );
              })()}
            </div>
          ))}
        </div>
      )}

      {/* Filter Tabs */}
      <div style={{ display: 'flex', gap: '10px', marginBottom: '20px', borderBottom: '1px solid #e2e8f0', paddingBottom: '12px' }}>
        {[
          { key: 'all', label: `All (${notifications.length})` },
          { key: 'announcements', label: 'Announcements' },
          { key: 'security', label: 'Security & Logins' },
          { key: 'unread', label: `Unread (${notifications.filter(n => !n.isRead).length})` }
        ].map(t => (
          <button
            key={t.key}
            onClick={() => setFilter(t.key as any)}
            style={{
              padding: '8px 16px',
              borderRadius: '8px',
              border: filter === t.key ? '1px solid #4f46e5' : '1px solid #e2e8f0',
              background: filter === t.key ? '#4f46e5' : 'white',
              color: filter === t.key ? 'white' : '#64748b',
              fontWeight: '600',
              fontSize: '14px',
              cursor: 'pointer',
              transition: 'all 0.2s'
            }}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Notifications History List */}
      <div style={{ background: 'white', borderRadius: '16px', border: '1px solid #f1f5f9', boxShadow: '0 2px 6px rgba(0,0,0,0.03)', overflow: 'hidden' }}>
        {loading ? (
          <div style={{ padding: '48px', textAlign: 'center', color: '#64748b' }}>
            Loading notification history...
          </div>
        ) : filteredItems.length === 0 ? (
          <div style={{ padding: '60px 24px', textAlign: 'center', color: '#94a3b8' }}>
            <Bell size={44} style={{ marginBottom: '12px', opacity: 0.5 }} />
            <h3 style={{ fontSize: '18px', fontWeight: '700', color: '#0f172a', marginBottom: '6px' }}>No notifications found</h3>
            <p style={{ fontSize: '14px', maxWidth: '400px', margin: '0 auto', color: '#64748b' }}>
              When system announcements or activity updates are sent, they will appear here in your permanent history.
            </p>
          </div>
        ) : (
          <div>
            {filteredItems.map(item => (
              <div
                key={item.id}
                style={{
                  padding: '20px 24px',
                  borderBottom: '1px solid #f1f5f9',
                  display: 'flex',
                  gap: '16px',
                  alignItems: 'flex-start',
                  background: item.isRead ? 'white' : '#fafafa',
                  transition: 'background 0.2s'
                }}
              >
                <div style={{
                  padding: '10px',
                  borderRadius: '12px',
                  background: item.type === 'security' ? '#fef2f2' : (item.type === 'system' ? '#eef2ff' : '#f0fdf4'),
                  color: item.type === 'security' ? '#ef4444' : (item.type === 'system' ? '#4f46e5' : '#16a34a')
                }}>
                  {item.type === 'security' ? <Shield size={20} /> : (item.type === 'system' ? <Sparkles size={20} /> : <Info size={20} />)}
                </div>

                <div style={{ flex: 1 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
                    <h4 style={{ fontSize: '16px', fontWeight: item.isRead ? '600' : '700', color: '#0f172a', margin: 0 }}>
                      {item.title}
                    </h4>
                    <span style={{ fontSize: '12px', color: '#94a3b8', display: 'flex', alignItems: 'center', gap: '4px' }}>
                      <Calendar size={12} /> {new Date(item.createdAt).toLocaleString()}
                    </span>
                  </div>
                  <p style={{ color: '#475569', fontSize: '14px', margin: '0 0 8px 0', lineHeight: '1.5' }}>
                    {item.message}
                  </p>
                  <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                    <span style={{ fontSize: '11px', fontWeight: '700', textTransform: 'uppercase', padding: '2px 8px', borderRadius: '4px', background: '#f1f5f9', color: '#475569' }}>
                      {item.type}
                    </span>
                    {!item.isRead && (
                      <button
                        onClick={() => markAsRead(item.id)}
                        style={{ border: 'none', background: 'transparent', color: '#4f46e5', fontSize: '12px', fontWeight: '600', cursor: 'pointer', padding: '0 4px', display: 'flex', alignItems: 'center', gap: '4px' }}
                      >
                        <CheckCheck size={14} /> Mark as read
                      </button>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
