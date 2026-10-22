import React, { useState, useEffect } from 'react';
import axios from 'axios';
import { Trash2, AlertCircle, CheckCircle, Clock, Archive, Sparkles, Send, Pause, Play } from 'lucide-react';

const API_BASE = import.meta.env.VITE_API_URL || 'https://notifyme-api-px9n.onrender.com/api';

export default function AnnouncementsTab() {
    const [activeSection, setActiveSection] = useState<'create' | 'active' | 'paused' | 'scheduled' | 'expired' | 'history'>('history');
    const [announcements, setAnnouncements] = useState<any[]>([]);
    const [isLoading, setIsLoading] = useState(false);
    
    // Form State
    const [title, setTitle] = useState('');
    const [description, setDescription] = useState('');
    const [imageUrl, setImageUrl] = useState('');
    const [isUploading, setIsUploading] = useState(false);
    const [actionButtonText, setActionButtonText] = useState('');
    const [actionUrl, setActionUrl] = useState('');
    const [deliveryTypes, setDeliveryTypes] = useState<string[]>(['IN_APP']);
    const [targetAudience, setTargetAudience] = useState('ALL');
    const [publishAt, setPublishAt] = useState('');
    const [expiresAt, setExpiresAt] = useState('');

    const getAuthHeader = () => {
        const token = localStorage.getItem('adminToken') || localStorage.getItem('token') || localStorage.getItem('userToken');
        return token ? { Authorization: `Bearer ${token}` } : {};
    };

    const fetchAnnouncements = async () => {
        setIsLoading(true);
        try {
            const res = await axios.get(`${API_BASE}/announcements/admin`, {
                headers: getAuthHeader()
            });
            setAnnouncements(Array.isArray(res.data) ? res.data : []);
        } catch (err) {
            console.error('Failed to fetch announcements', err);
        } finally {
            setIsLoading(false);
        }
    };

    // Fetch on initial mount and whenever activeSection changes
    useEffect(() => {
        fetchAnnouncements();
    }, [activeSection]);

    const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;
        setIsUploading(true);
        const formData = new FormData();
        formData.append('media', file);
        try {
            const res = await axios.post(`${API_BASE}/messages/upload`, formData, {
                headers: { 
                    ...getAuthHeader(),
                    'Content-Type': 'multipart/form-data'
                }
            });
            if (res.data.url) {
                setImageUrl(res.data.url);
            }
        } catch (err) {
            console.error(err);
            alert('Failed to upload image. Please try again.');
        } finally {
            setIsUploading(false);
        }
    };

    const handleCreate = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!title.trim() || !description.trim()) {
            return alert('Please enter both title and description');
        }
        try {
            await axios.post(`${API_BASE}/announcements/admin`, {
                title,
                description,
                imageUrl,
                actionButtonText,
                actionUrl,
                deliveryTypes,
                targetAudience,
                publishAt: publishAt || undefined,
                expiresAt: expiresAt || undefined
            }, {
                headers: getAuthHeader()
            });
            
            alert('Announcement created and saved successfully!');
            setTitle('');
            setDescription('');
            setImageUrl('');
            setActionButtonText('');
            setActionUrl('');
            setPublishAt('');
            setExpiresAt('');
            
            // Immediately refresh list and switch to History tab to see it saved
            await fetchAnnouncements();
            setActiveSection('history');
        } catch (err: any) {
            console.error('Failed to create announcement', err);
            const msg = err.response?.data?.error || err.response?.data?.message || err.message;
            alert('Failed to create announcement: ' + msg);
        }
    };

    const handleDelete = async (id: string) => {
        if (!window.confirm('Are you sure you want to delete this announcement?')) return;
        try {
            await axios.delete(`${API_BASE}/announcements/admin/${id}`, {
                headers: getAuthHeader()
            });
            alert('Announcement deleted');
            await fetchAnnouncements();
        } catch (err: any) {
            console.error('Failed to delete announcement', err);
            const msg = err.response?.data?.error || err.response?.data?.message || err.message;
            alert('Failed to delete announcement: ' + msg);
        }
    };

    const handleTogglePause = async (ann: any) => {
        const newStatus = ann.status === 'PAUSED' ? 'ACTIVE' : 'PAUSED';
        try {
            await axios.put(`${API_BASE}/announcements/admin/${ann.id}`, { status: newStatus }, {
                headers: getAuthHeader()
            });
            await fetchAnnouncements();
        } catch (err: any) {
            console.error('Failed to update announcement status', err);
            const msg = err.response?.data?.error || err.response?.data?.message || err.message;
            alert('Failed to update status: ' + msg);
        }
    };

    const toggleDeliveryType = (type: string) => {
        if (deliveryTypes.includes(type)) {
            setDeliveryTypes(deliveryTypes.filter(t => t !== type));
        } else {
            setDeliveryTypes([...deliveryTypes, type]);
        }
    };

    const filteredAnnouncements = announcements.filter(a => {
        if (activeSection === 'active') return a.status === 'ACTIVE';
        if (activeSection === 'paused') return a.status === 'PAUSED';
        if (activeSection === 'scheduled') return a.status === 'SCHEDULED';
        if (activeSection === 'expired') return a.status === 'EXPIRED';
        if (activeSection === 'history') return true; // Show all created announcements in history
        return true;
    });

    const activeCount = announcements.filter(a => a.status === 'ACTIVE').length;
    const pausedCount = announcements.filter(a => a.status === 'PAUSED').length;
    const scheduledCount = announcements.filter(a => a.status === 'SCHEDULED').length;
    const expiredCount = announcements.filter(a => a.status === 'EXPIRED').length;

    return (
        <div style={{ padding: '24px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '24px' }}>
                <div>
                    <h1 style={{ fontSize: '24px', fontWeight: 'bold', color: '#0f172a', margin: '0 0 6px 0' }}>Communications & Announcements</h1>
                    <p style={{ color: '#64748b', margin: 0, fontSize: '14px' }}>Create broadcast announcements, emergency alerts, and view announcement history.</p>
                </div>
                <button
                    onClick={() => setActiveSection('create')}
                    style={{
                        padding: '10px 18px',
                        background: '#4f46e5',
                        color: 'white',
                        border: 'none',
                        borderRadius: '10px',
                        fontWeight: 'bold',
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '8px',
                        boxShadow: '0 2px 8px rgba(79, 70, 229, 0.3)'
                    }}
                >
                    <Sparkles size={16} /> + New Announcement
                </button>
            </div>

            {/* Navigation Tabs */}
            <div style={{ display: 'flex', gap: '8px', marginBottom: '24px', borderBottom: '1px solid #e2e8f0', paddingBottom: '12px', overflowX: 'auto' }}>
                <button
                    onClick={() => setActiveSection('history')}
                    style={{
                        padding: '8px 16px',
                        background: activeSection === 'history' ? '#0f172a' : '#f8fafc',
                        color: activeSection === 'history' ? 'white' : '#64748b',
                        border: '1px solid #e2e8f0',
                        borderRadius: '8px',
                        fontWeight: '600',
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '6px'
                    }}
                >
                    <Archive size={14} /> History ({announcements.length})
                </button>
                <button
                    onClick={() => setActiveSection('active')}
                    style={{
                        padding: '8px 16px',
                        background: activeSection === 'active' ? '#0f172a' : '#f8fafc',
                        color: activeSection === 'active' ? 'white' : '#64748b',
                        border: '1px solid #e2e8f0',
                        borderRadius: '8px',
                        fontWeight: '600',
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '6px'
                    }}
                >
                    <CheckCircle size={14} color={activeSection === 'active' ? '#4ade80' : '#10b981'} /> Active ({activeCount})
                </button>
                <button
                    onClick={() => setActiveSection('paused')}
                    style={{
                        padding: '8px 16px',
                        background: activeSection === 'paused' ? '#0f172a' : '#f8fafc',
                        color: activeSection === 'paused' ? 'white' : '#64748b',
                        border: '1px solid #e2e8f0',
                        borderRadius: '8px',
                        fontWeight: '600',
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '6px'
                    }}
                >
                    <Pause size={14} color={activeSection === 'paused' ? '#f59e0b' : '#d97706'} /> Paused ({pausedCount})
                </button>
                <button
                    onClick={() => setActiveSection('scheduled')}
                    style={{
                        padding: '8px 16px',
                        background: activeSection === 'scheduled' ? '#0f172a' : '#f8fafc',
                        color: activeSection === 'scheduled' ? 'white' : '#64748b',
                        border: '1px solid #e2e8f0',
                        borderRadius: '8px',
                        fontWeight: '600',
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '6px'
                    }}
                >
                    <Clock size={14} /> Scheduled ({scheduledCount})
                </button>
                <button
                    onClick={() => setActiveSection('expired')}
                    style={{
                        padding: '8px 16px',
                        background: activeSection === 'expired' ? '#0f172a' : '#f8fafc',
                        color: activeSection === 'expired' ? 'white' : '#64748b',
                        border: '1px solid #e2e8f0',
                        borderRadius: '8px',
                        fontWeight: '600',
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '6px'
                    }}
                >
                    <AlertCircle size={14} /> Expired ({expiredCount})
                </button>
                <button
                    onClick={() => setActiveSection('create')}
                    style={{
                        padding: '8px 16px',
                        background: activeSection === 'create' ? '#4f46e5' : '#eef2ff',
                        color: activeSection === 'create' ? 'white' : '#4f46e5',
                        border: '1px solid #c7d2fe',
                        borderRadius: '8px',
                        fontWeight: '600',
                        cursor: 'pointer',
                        marginLeft: 'auto'
                    }}
                >
                    + Create Announcement
                </button>
            </div>

            {/* CREATE FORM */}
            {activeSection === 'create' && (
                <div style={{ background: 'white', padding: '28px', borderRadius: '16px', boxShadow: '0 4px 6px -1px rgba(0,0,0,0.05)', maxWidth: '800px', border: '1px solid #f1f5f9' }}>
                    <h2 style={{ fontSize: '18px', fontWeight: 'bold', color: '#0f172a', marginBottom: '20px' }}>Create New Announcement</h2>
                    <form onSubmit={handleCreate} style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
                        <div>
                            <label style={{ display: 'block', marginBottom: '8px', fontWeight: '600', color: '#334155' }}>Announcement Image (Upload optional)</label>
                            <input 
                                type="file" 
                                accept="image/*"
                                onChange={handleImageUpload} 
                                style={{ width: '100%', padding: '12px', borderRadius: '8px', border: '1px solid #cbd5e1', marginBottom: '8px' }}
                            />
                            {isUploading && <p style={{ color: '#4f46e5', fontSize: '14px', fontWeight: 'bold' }}>Uploading image...</p>}
                            {imageUrl && <img src={imageUrl} alt="Preview" style={{ marginTop: '12px', maxHeight: '180px', borderRadius: '8px', objectFit: 'contain' }} />}
                        </div>

                        <div>
                            <label style={{ display: 'block', marginBottom: '8px', fontWeight: '600', color: '#334155' }}>Title / Heading *</label>
                            <input 
                                type="text" 
                                value={title} 
                                onChange={e => setTitle(e.target.value)} 
                                placeholder="🎉 New Feature Update!" 
                                required
                                style={{ width: '100%', padding: '12px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '16px', fontWeight: 'bold' }}
                            />
                        </div>

                        <div>
                            <label style={{ display: 'block', marginBottom: '8px', fontWeight: '600', color: '#334155' }}>Message / Description *</label>
                            <textarea 
                                value={description} 
                                onChange={e => setDescription(e.target.value)} 
                                placeholder="Write the announcement details that users will see..." 
                                required
                                rows={4}
                                style={{ width: '100%', padding: '12px', borderRadius: '8px', border: '1px solid #cbd5e1', resize: 'vertical' }}
                            />
                        </div>

                        <div style={{ display: 'flex', gap: '16px' }}>
                            <div style={{ flex: 1 }}>
                                <label style={{ display: 'block', marginBottom: '8px', fontWeight: '600', color: '#334155' }}>Action Button Text (Optional)</label>
                                <input 
                                    type="text" 
                                    value={actionButtonText} 
                                    onChange={e => setActionButtonText(e.target.value)} 
                                    placeholder="Learn More" 
                                    style={{ width: '100%', padding: '12px', borderRadius: '8px', border: '1px solid #cbd5e1' }}
                                />
                            </div>
                            <div style={{ flex: 1 }}>
                                <label style={{ display: 'block', marginBottom: '8px', fontWeight: '600', color: '#334155' }}>Destination URL (Optional)</label>
                                <input 
                                    type="text" 
                                    value={actionUrl} 
                                    onChange={e => setActionUrl(e.target.value)} 
                                    placeholder="/some-page or https://..." 
                                    style={{ width: '100%', padding: '12px', borderRadius: '8px', border: '1px solid #cbd5e1' }}
                                />
                            </div>
                        </div>

                        <div>
                            <label style={{ display: 'block', marginBottom: '8px', fontWeight: '600', color: '#334155' }}>Delivery Channels *</label>
                            <div style={{ display: 'flex', gap: '20px' }}>
                                {['IN_APP', 'PUSH', 'BANNER'].map(type => (
                                    <label key={type} style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', fontWeight: '500', color: '#334155' }}>
                                        <input 
                                            type="checkbox" 
                                            checked={deliveryTypes.includes(type)} 
                                            onChange={() => toggleDeliveryType(type)} 
                                            style={{ width: '18px', height: '18px' }}
                                        />
                                        {type.replace('_', ' ')}
                                    </label>
                                ))}
                            </div>
                        </div>

                        <div>
                            <label style={{ display: 'block', marginBottom: '8px', fontWeight: '600', color: '#334155' }}>Target Audience *</label>
                            <select 
                                value={targetAudience} 
                                onChange={e => setTargetAudience(e.target.value)} 
                                style={{ width: '100%', padding: '12px', borderRadius: '8px', border: '1px solid #cbd5e1' }}
                            >
                                <option value="ALL">All Users (Everyone)</option>
                                <option value="BASIC">Basic Users Only</option>
                                <option value="PREMIUM">Premium Users Only</option>
                            </select>
                        </div>

                        <div style={{ display: 'flex', gap: '16px' }}>
                            <div style={{ flex: 1 }}>
                                <label style={{ display: 'block', marginBottom: '8px', fontWeight: '600', color: '#334155' }}>Schedule Publish Time (Optional)</label>
                                <input 
                                    type="datetime-local" 
                                    value={publishAt} 
                                    onChange={e => setPublishAt(e.target.value)} 
                                    style={{ width: '100%', padding: '12px', borderRadius: '8px', border: '1px solid #cbd5e1' }}
                                />
                            </div>
                            <div style={{ flex: 1 }}>
                                <label style={{ display: 'block', marginBottom: '8px', fontWeight: '600', color: '#334155' }}>Expiration Time (Optional)</label>
                                <input 
                                    type="datetime-local" 
                                    value={expiresAt} 
                                    onChange={e => setExpiresAt(e.target.value)} 
                                    style={{ width: '100%', padding: '12px', borderRadius: '8px', border: '1px solid #cbd5e1' }}
                                />
                            </div>
                        </div>

                        <button 
                            type="submit" 
                            style={{ 
                                padding: '16px', 
                                background: '#4f46e5', 
                                color: 'white', 
                                border: 'none', 
                                borderRadius: '10px', 
                                fontWeight: 'bold', 
                                fontSize: '16px', 
                                cursor: 'pointer',
                                marginTop: '12px',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                gap: '8px'
                            }}
                            disabled={deliveryTypes.length === 0}
                        >
                            <Send size={18} /> Publish Announcement & Save to History
                        </button>
                    </form>
                </div>
            )}

            {/* LIST / HISTORY VIEW */}
            {activeSection !== 'create' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
                    {isLoading ? (
                        <div style={{ padding: '48px', textAlign: 'center', background: 'white', borderRadius: '16px', color: '#64748b' }}>
                            Loading announcements...
                        </div>
                    ) : filteredAnnouncements.length === 0 ? (
                        <div style={{ padding: '60px 24px', textAlign: 'center', background: 'white', borderRadius: '16px', border: '1px solid #f1f5f9' }}>
                            <Archive size={40} color="#94a3b8" style={{ marginBottom: '12px' }} />
                            <h3 style={{ fontSize: '18px', fontWeight: 'bold', color: '#0f172a', marginBottom: '6px' }}>No announcements in {activeSection}</h3>
                            <p style={{ color: '#64748b', maxWidth: '400px', margin: '0 auto 20px auto', fontSize: '14px' }}>
                                {activeSection === 'history' 
                                    ? 'No announcements have been created yet. Click "+ Create Announcement" to publish your first announcement.' 
                                    : `There are currently no ${activeSection} announcements.`}
                            </p>
                            <button
                                onClick={() => setActiveSection('create')}
                                style={{ padding: '10px 20px', background: '#4f46e5', color: 'white', border: 'none', borderRadius: '8px', fontWeight: 'bold', cursor: 'pointer' }}
                            >
                                + Create Announcement
                            </button>
                        </div>
                    ) : (
                        filteredAnnouncements.map(ann => {
                            let parsedDelivery = [];
                            try {
                                parsedDelivery = JSON.parse(ann.deliveryTypes || '[]');
                            } catch (e) {
                                parsedDelivery = [ann.deliveryTypes];
                            }

                            return (
                                <div key={ann.id} style={{ background: 'white', padding: '22px', borderRadius: '14px', boxShadow: '0 2px 6px rgba(0,0,0,0.04)', display: 'flex', gap: '20px', alignItems: 'flex-start', border: '1px solid #f1f5f9' }}>
                                    {ann.imageUrl && (
                                        <img src={ann.imageUrl.startsWith('/') ? API_BASE.replace('/api', '') + ann.imageUrl : ann.imageUrl} alt="Thumbnail" style={{ width: '110px', height: '110px', objectFit: 'cover', borderRadius: '10px', border: '1px solid #e2e8f0' }} />
                                    )}
                                    <div style={{ flex: 1 }}>
                                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '8px' }}>
                                            <h3 style={{ fontSize: '18px', fontWeight: 'bold', margin: 0, color: '#0f172a' }}>{ann.title}</h3>
                                            <div style={{ display: 'flex', gap: '8px' }}>
                                                <span style={{ padding: '4px 10px', background: '#f1f5f9', borderRadius: '6px', fontSize: '12px', fontWeight: 'bold', color: '#475569' }}>
                                                    Audience: {ann.targetAudience}
                                                </span>
                                                <span style={{ 
                                                    padding: '4px 10px', 
                                                    background: ann.status === 'ACTIVE' ? '#ecfdf5' : (ann.status === 'PAUSED' ? '#fffbeb' : (ann.status === 'SCHEDULED' ? '#eff6ff' : '#f8fafc')), 
                                                    borderRadius: '6px', 
                                                    fontSize: '12px', 
                                                    fontWeight: 'bold', 
                                                    color: ann.status === 'ACTIVE' ? '#10b981' : (ann.status === 'PAUSED' ? '#d97706' : (ann.status === 'SCHEDULED' ? '#3b82f6' : '#64748b')),
                                                    border: `1px solid ${ann.status === 'ACTIVE' ? '#a7f3d0' : (ann.status === 'PAUSED' ? '#fde68a' : (ann.status === 'SCHEDULED' ? '#bfdbfe' : '#e2e8f0'))}`
                                                }}>
                                                    ● {ann.status}
                                                </span>
                                            </div>
                                        </div>
                                        <p style={{ color: '#475569', margin: '0 0 14px 0', fontSize: '15px', lineHeight: '1.5', whiteSpace: 'pre-wrap' }}>{ann.description}</p>
                                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '16px', fontSize: '13px', color: '#64748b' }}>
                                            <span><strong>Channels:</strong> {parsedDelivery.join(', ') || 'In-App'}</span>
                                            <span><strong>Created:</strong> {new Date(ann.createdAt).toLocaleString()}</span>
                                            {ann.publishAt && <span><strong>Publish:</strong> {new Date(ann.publishAt).toLocaleString()}</span>}
                                            {ann.expiresAt && <span><strong>Expires:</strong> {new Date(ann.expiresAt).toLocaleString()}</span>}
                                            <span><strong>Interactions:</strong> {ann._count?.userStates || 0} users</span>
                                            {ann.actionUrl && <span><strong>Action:</strong> {ann.actionButtonText || 'Link'} ({ann.actionUrl})</span>}
                                        </div>
                                    </div>
                                    <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                                        <button 
                                            onClick={() => handleTogglePause(ann)} 
                                            title={ann.status === 'PAUSED' ? 'Resume announcement' : 'Pause announcement'}
                                            style={{ 
                                                padding: '10px', 
                                                background: ann.status === 'PAUSED' ? '#ecfdf5' : '#fffbeb', 
                                                color: ann.status === 'PAUSED' ? '#059669' : '#d97706', 
                                                border: `1px solid ${ann.status === 'PAUSED' ? '#a7f3d0' : '#fde68a'}`, 
                                                borderRadius: '8px', 
                                                cursor: 'pointer', 
                                                transition: 'all 0.2s',
                                                display: 'flex',
                                                alignItems: 'center',
                                                justifyContent: 'center'
                                            }}
                                        >
                                            {ann.status === 'PAUSED' ? <Play size={18} /> : <Pause size={18} />}
                                        </button>
                                        <button 
                                            onClick={() => handleDelete(ann.id)} 
                                            title="Delete announcement from history"
                                            style={{ padding: '10px', background: '#fef2f2', color: '#ef4444', border: '1px solid #fee2e2', borderRadius: '8px', cursor: 'pointer', transition: 'all 0.2s' }}
                                        >
                                            <Trash2 size={18} />
                                        </button>
                                    </div>
                                </div>
                            );
                        })
                    )}
                </div>
            )}
        </div>
    );
}
