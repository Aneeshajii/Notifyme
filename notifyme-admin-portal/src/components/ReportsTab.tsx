import React, { useState } from 'react';
import axios from 'axios';
import { FileText, FileSpreadsheet, AlertTriangle, Loader2 } from 'lucide-react';

const API_BASE = import.meta.env.VITE_API_URL || 'https://notifyme-api-px9n.onrender.com/api';

export default function ReportsTab() {
  const [downloading, setDownloading] = useState<string | null>(null);

  const handleExportCSV = async (type: string) => {
    try {
      setDownloading(type);
      const token = localStorage.getItem('token');
      const headers = token ? { Authorization: `Bearer ${token}` } : {};

      let csvRows: string[][] = [];
      let filename = `${type}_report_${new Date().toISOString().split('T')[0]}.csv`;

      if (type === 'users') {
        const res = await axios.get(`${API_BASE}/auth/users`, { headers });
        const users = res.data || [];
        csvRows.push(['ID', 'Name', 'Email', 'Phone', 'Plan', 'Status', 'City', 'State', 'JoinedDate']);
        users.forEach((u: any) => {
          const planName = u.subscription?.name || (u.isPremium ? 'Premium' : 'Basic');
          const status = u.isPremium ? 'Active' : (u.premiumExpiresAt && new Date(u.premiumExpiresAt) < new Date() ? 'Expired' : 'Free');
          csvRows.push([
            `"${u.id || ''}"`,
            `"${(u.name || '') + ' ' + (u.lastName || '')}"`,
            `"${u.email || ''}"`,
            `"${u.phone || ''}"`,
            `"${planName}"`,
            `"${status}"`,
            `"${u.city || ''}"`,
            `"${u.state || ''}"`,
            `"${u.createdAt ? new Date(u.createdAt).toISOString() : ''}"`
          ]);
        });
      } else if (type === 'revenue') {
        const res = await axios.get(`${API_BASE}/auth/users`, { headers });
        const users = res.data || [];
        csvRows.push(['PaymentID', 'UserEmail', 'UserName', 'Plan', 'Amount(INR)', 'Method', 'Date', 'Status']);
        users.forEach((u: any) => {
          if (Array.isArray(u.payments)) {
            u.payments.forEach((p: any) => {
              csvRows.push([
                `"${p.id || ''}"`,
                `"${u.email || ''}"`,
                `"${(u.name || '') + ' ' + (u.lastName || '')}"`,
                `"${p.subscriptionPlan?.name || u.subscription?.name || 'Subscription'}"`,
                `"${p.amount || 0}"`,
                `"${p.method || 'Razorpay'}"`,
                `"${p.createdAt ? new Date(p.createdAt).toISOString() : ''}"`,
                `"${p.status || 'completed'}"`
              ]);
            });
          }
        });
      } else if (type === 'abuse') {
        const res = await axios.get(`${API_BASE}/admin/security-alerts`, { headers });
        const alerts = res.data || [];
        csvRows.push(['AlertID', 'RiskLevel', 'Reason', 'Explanation', 'Status', 'CreatedAt']);
        alerts.forEach((a: any) => {
          csvRows.push([
            `"${a.id || ''}"`,
            `"${a.riskLevel || 'LOW'}"`,
            `"${(a.reason || '').replace(/"/g, '""')}"`,
            `"${(a.explanation || '').replace(/"/g, '""')}"`,
            `"${a.status || 'new'}"`,
            `"${a.createdAt ? new Date(a.createdAt).toISOString() : ''}"`
          ]);
        });
      }

      if (csvRows.length === 0) {
        alert('No records available to export.');
        setDownloading(null);
        return;
      }

      const csvContent = "data:text/csv;charset=utf-8," + csvRows.map(e => e.join(",")).join("\n");
      const encodedUri = encodeURI(csvContent);
      const link = document.createElement("a");
      link.setAttribute("href", encodedUri);
      link.setAttribute("download", filename);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setDownloading(null);
    } catch (err: any) {
      console.error('Export error:', err);
      alert('Failed to generate report. Please ensure your session is active.');
      setDownloading(null);
    }
  };

  return (
    <>
      <div className="header-actions">
        <div><h1>Reports & Exports</h1><p>Generate and download verified platform data for analysis, accounting, and compliance.</p></div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '24px' }}>
        
        <div style={{ background: 'white', padding: '24px', borderRadius: '16px', boxShadow: '0 4px 6px -1px rgba(0,0,0,0.05)', display: 'flex', flexDirection: 'column', gap: '16px' }}>
          <div style={{ background: '#e0e7ff', width: '48px', height: '48px', borderRadius: '12px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <UsersIcon />
          </div>
          <h3 style={{ margin: 0, color: '#0f172a' }}>User Data Report</h3>
          <p style={{ color: '#64748b', fontSize: '14px', margin: 0, flex: 1 }}>Export a complete list of registered users, their join dates, phone numbers, and subscription tiers.</p>
          <div style={{ display: 'flex', gap: '12px' }}>
            <button onClick={() => handleExportCSV('users')} disabled={!!downloading} style={{ flex: 1, padding: '10px', background: '#4f46e5', color: 'white', border: 'none', borderRadius: '8px', cursor: 'pointer', fontWeight: 'bold', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px' }}>
              {downloading === 'users' ? <Loader2 size={18} className="spin" /> : <FileSpreadsheet size={18} />} CSV Export
            </button>
            <button onClick={() => window.print()} style={{ flex: 1, padding: '10px', background: '#f8fafc', color: '#0f172a', border: '1px solid #e2e8f0', borderRadius: '8px', cursor: 'pointer', fontWeight: 'bold', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px' }}>
              <FileText size={18} /> Print / PDF
            </button>
          </div>
        </div>

        <div style={{ background: 'white', padding: '24px', borderRadius: '16px', boxShadow: '0 4px 6px -1px rgba(0,0,0,0.05)', display: 'flex', flexDirection: 'column', gap: '16px' }}>
          <div style={{ background: '#ecfdf5', width: '48px', height: '48px', borderRadius: '12px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <RevenueIcon />
          </div>
          <h3 style={{ margin: 0, color: '#0f172a' }}>Revenue Report</h3>
          <p style={{ color: '#64748b', fontSize: '14px', margin: 0, flex: 1 }}>Detailed export of all Razorpay subscription charges, autopay transactions, and amounts.</p>
          <div style={{ display: 'flex', gap: '12px' }}>
            <button onClick={() => handleExportCSV('revenue')} disabled={!!downloading} style={{ flex: 1, padding: '10px', background: '#4f46e5', color: 'white', border: 'none', borderRadius: '8px', cursor: 'pointer', fontWeight: 'bold', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px' }}>
              {downloading === 'revenue' ? <Loader2 size={18} className="spin" /> : <FileSpreadsheet size={18} />} CSV Export
            </button>
            <button onClick={() => window.print()} style={{ flex: 1, padding: '10px', background: '#f8fafc', color: '#0f172a', border: '1px solid #e2e8f0', borderRadius: '8px', cursor: 'pointer', fontWeight: 'bold', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px' }}>
              <FileText size={18} /> Print / PDF
            </button>
          </div>
        </div>

        <div style={{ background: 'white', padding: '24px', borderRadius: '16px', boxShadow: '0 4px 6px -1px rgba(0,0,0,0.05)', display: 'flex', flexDirection: 'column', gap: '16px' }}>
          <div style={{ background: '#fef2f2', width: '48px', height: '48px', borderRadius: '12px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <AlertTriangle color="#ef4444" size={24} />
          </div>
          <h3 style={{ margin: 0, color: '#0f172a' }}>Security & Abuse Report</h3>
          <p style={{ color: '#64748b', fontSize: '14px', margin: 0, flex: 1 }}>Export real audit records of security alerts, flagged communications, and risk assessments.</p>
          <div style={{ display: 'flex', gap: '12px' }}>
            <button onClick={() => handleExportCSV('abuse')} disabled={!!downloading} style={{ flex: 1, padding: '10px', background: '#4f46e5', color: 'white', border: 'none', borderRadius: '8px', cursor: 'pointer', fontWeight: 'bold', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px' }}>
              {downloading === 'abuse' ? <Loader2 size={18} className="spin" /> : <FileSpreadsheet size={18} />} CSV Export
            </button>
            <button onClick={() => window.print()} style={{ flex: 1, padding: '10px', background: '#f8fafc', color: '#0f172a', border: '1px solid #e2e8f0', borderRadius: '8px', cursor: 'pointer', fontWeight: 'bold', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px' }}>
              <FileText size={18} /> Print / PDF
            </button>
          </div>
        </div>

      </div>
    </>
  );
}

function UsersIcon() { return <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#4f46e5" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"></path><circle cx="9" cy="7" r="4"></circle><path d="M22 21v-2a4 4 0 0 0-3-3.87"></path><path d="M16 3.13a4 4 0 0 1 0 7.75"></path></svg>; }
function RevenueIcon() { return <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#10b981" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="12" y1="1" x2="12" y2="23"></line><path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"></path></svg>; }
