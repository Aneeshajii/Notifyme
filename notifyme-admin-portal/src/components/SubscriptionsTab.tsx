import React, { useState, useEffect } from 'react';
import axios from 'axios';
import { Plus, Edit2, Trash2, Check, X, Image as ImageIcon, Upload, Package, Truck, Sparkles, Calendar } from 'lucide-react';

const API_BASE = import.meta.env.VITE_API_URL || 'https://notifyme-api-px9n.onrender.com/api';

interface SubscriptionPlan {
    id: string;
    name: string;
    price: number;
    maxQrCodes: number;
    durationMonths?: number;
    billingPeriod?: string;
    benefits: string; // JSON string
    isActive: boolean;
    allowAudioCall: boolean;
    allowVideoCall: boolean;
    allowVoiceNotes: boolean;
    allowImageUpload: boolean;
    allowLocationShare: boolean;
    imageUrl?: string | null;
    deliveryInfo?: string | null;
    hasPhysicalSticker?: boolean;
}

interface SubscriptionsTabProps {
    onPlansChanged?: (plans: SubscriptionPlan[]) => void;
}

const SubscriptionsTab: React.FC<SubscriptionsTabProps> = ({ onPlansChanged }) => {
    const [plans, setPlans] = useState<SubscriptionPlan[]>([]);
    const [loading, setLoading] = useState(true);
    const [isEditing, setIsEditing] = useState<string | null>(null);
    const [isUploading, setIsUploading] = useState(false);
    const [togglingStickerId, setTogglingStickerId] = useState<string | null>(null);
    const [formData, setFormData] = useState({
        name: '',
        price: 0,
        maxQrCodes: 1,
        durationMonths: 1,
        billingPeriod: 'monthly',
        isActive: true,
        allowAudioCall: false,
        allowVideoCall: false,
        allowVoiceNotes: false,
        allowImageUpload: false,
        allowLocationShare: false,
        imageUrl: '',
        deliveryInfo: '',
        hasPhysicalSticker: false
    });
    const [benefits, setBenefits] = useState<string[]>([]);
    const [newBenefit, setNewBenefit] = useState('');

    useEffect(() => {
        fetchPlans();
    }, []);

    const getAuthHeader = () => {
        const token = localStorage.getItem('adminToken') || localStorage.getItem('token') || localStorage.getItem('userToken');
        return token ? { Authorization: `Bearer ${token}` } : {};
    };

    const fetchPlans = async (notifyParent = false) => {
        try {
            const res = await axios.get(`${API_BASE}/subscriptions/admin/all`, {
                headers: getAuthHeader()
            });
            const nextPlans = Array.isArray(res.data) ? res.data : [];
            setPlans(nextPlans);
            if (notifyParent && onPlansChanged) {
                onPlansChanged(nextPlans);
            }
        } catch (err) {
            console.error("Failed to fetch subscriptions", err);
        } finally {
            setLoading(false);
        }
    };

    const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;
        setIsUploading(true);
        const uploadData = new FormData();
        uploadData.append('media', file);
        try {
            const res = await axios.post(`${API_BASE}/messages/upload`, uploadData, {
                headers: { 
                    ...getAuthHeader(),
                    'Content-Type': 'multipart/form-data'
                }
            });
            if (res.data.url) {
                setFormData(prev => ({ ...prev, imageUrl: res.data.url }));
            }
        } catch (err) {
            console.error(err);
            alert('Failed to upload image. Please try again.');
        } finally {
            setIsUploading(false);
        }
    };

    const handleAddBenefit = () => {
        if (newBenefit.trim()) {
            setBenefits([...benefits, newBenefit.trim()]);
            setNewBenefit('');
        }
    };

    const handleRemoveBenefit = (index: number) => {
        setBenefits(benefits.filter((_, i) => i !== index));
    };

    const handleMoveBenefit = (index: number, direction: 'up' | 'down') => {
        if (direction === 'up' && index > 0) {
            const newB = [...benefits];
            [newB[index-1], newB[index]] = [newB[index], newB[index-1]];
            setBenefits(newB);
        } else if (direction === 'down' && index < benefits.length - 1) {
            const newB = [...benefits];
            [newB[index+1], newB[index]] = [newB[index], newB[index+1]];
            setBenefits(newB);
        }
    };

    const handleSave = async () => {
        if (!formData.name.trim()) return alert("Plan name is required");
        try {
            const payload = { ...formData, benefits };
            if (isEditing && isEditing !== 'new') {
                await axios.put(`${API_BASE}/subscriptions/${isEditing}`, payload, {
                    headers: getAuthHeader()
                });
            } else {
                await axios.post(`${API_BASE}/subscriptions`, payload, {
                    headers: getAuthHeader()
                });
            }
            setIsEditing(null);
            await fetchPlans(true);
            alert("Subscription plan saved successfully!");
        } catch (err: any) {
            console.error("Failed to save plan", err);
            const msg = err.response?.data?.error || err.response?.data?.message || err.message;
            alert("Error saving subscription plan: " + msg);
        }
    };

    const handleDelete = async (id: string) => {
        if (window.confirm('Are you sure you want to delete this subscription plan?')) {
            try {
                await axios.delete(`${API_BASE}/subscriptions/${id}`, {
                    headers: getAuthHeader()
                });
                await fetchPlans(true);
            } catch (err) {
                console.error(err);
                alert("Failed to delete plan");
            }
        }
    };

    const handleEditClick = (plan: SubscriptionPlan) => {
        setIsEditing(plan.id);
        const is3Days = plan.durationMonths === -3 || plan.billingPeriod === '3_days';
        const duration = is3Days ? -3 : (plan.durationMonths !== undefined ? plan.durationMonths : (plan.billingPeriod === 'yearly' ? 12 : 1));
        const period = is3Days ? '3_days' : (plan.billingPeriod || (duration === 12 ? 'yearly' : 'monthly'));
        setFormData({
            name: plan.name,
            price: plan.price,
            maxQrCodes: plan.maxQrCodes,
            durationMonths: duration,
            billingPeriod: period,
            isActive: plan.isActive,
            allowAudioCall: !!plan.allowAudioCall,
            allowVideoCall: !!plan.allowVideoCall,
            allowVoiceNotes: !!plan.allowVoiceNotes,
            allowImageUpload: !!plan.allowImageUpload,
            allowLocationShare: !!plan.allowLocationShare,
            imageUrl: plan.imageUrl || '',
            deliveryInfo: plan.deliveryInfo || '',
            hasPhysicalSticker: !!plan.hasPhysicalSticker
        });
        try {
            setBenefits(JSON.parse(plan.benefits || '[]'));
        } catch {
            setBenefits([]);
        }
    };

    const handleNewClick = () => {
        setIsEditing('new');
        setFormData({
            name: '',
            price: 0,
            maxQrCodes: 1,
            durationMonths: 1,
            billingPeriod: 'monthly',
            isActive: true,
            allowAudioCall: false,
            allowVideoCall: false,
            allowVoiceNotes: false,
            allowImageUpload: false,
            allowLocationShare: false,
            imageUrl: '',
            deliveryInfo: '',
            hasPhysicalSticker: false
        });
        setBenefits(['1 QR Code Included', 'Instant Scan Alerts']);
    };

    const handleTogglePhysicalSticker = async (plan: SubscriptionPlan) => {
        const nextVal = !plan.hasPhysicalSticker;
        setTogglingStickerId(plan.id);
        try {
            await axios.put(`${API_BASE}/subscriptions/${plan.id}`, { hasPhysicalSticker: nextVal }, {
                headers: getAuthHeader()
            });
            setPlans(prev => {
                const updated = prev.map(p => p.id === plan.id ? { ...p, hasPhysicalSticker: nextVal } : p);
                onPlansChanged?.(updated);
                return updated;
            });
        } catch (err: any) {
            console.error('Failed to toggle physical sticker switch:', err);
            const msg = err.response?.data?.error || err.response?.data?.message || err.message;
            alert('Error updating physical sticker switch: ' + msg);
        } finally {
            setTogglingStickerId(null);
        }
    };

    if (loading) return <div style={{ padding: '24px' }}>Loading subscription plans...</div>;

    return (
        <div className="tab-content" style={{ animation: 'fadeIn 0.3s' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '24px' }}>
                <div>
                    <h2 style={{ margin: '0 0 4px 0', color: '#0f172a' }}>Subscription Plans Management</h2>
                    <p style={{ margin: 0, color: '#64748b', fontSize: '14px' }}>Configure subscription tiers, QR sticker product images, and courier delivery benefits for users.</p>
                </div>
                <button onClick={handleNewClick} style={{ display: 'flex', alignItems: 'center', gap: '8px', background: '#4f46e5', color: 'white', padding: '10px 20px', borderRadius: '8px', border: 'none', cursor: 'pointer', fontWeight: 'bold' }}>
                    <Plus size={18} /> Add New Plan
                </button>
            </div>

            {isEditing && (
                <div style={{ background: 'white', padding: '28px', borderRadius: '16px', boxShadow: '0 4px 6px -1px rgba(0,0,0,0.05)', marginBottom: '28px', border: '1px solid #e2e8f0' }}>
                    <h3 style={{ margin: '0 0 20px', color: '#1e293b', fontSize: '18px', fontWeight: 'bold' }}>
                        {isEditing === 'new' ? 'Create New Subscription Plan' : 'Edit Subscription Plan'}
                    </h3>

                    {/* Section 1: Basic Plan Details */}
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '16px', marginBottom: '20px' }}>
                        <div>
                            <label style={{ display: 'block', fontSize: '14px', fontWeight: '600', color: '#334155', marginBottom: '8px' }}>Plan Name (e.g. Gold, Premium, Vehicle Kit)</label>
                            <input value={formData.name} onChange={e => setFormData({...formData, name: e.target.value})} type="text" placeholder="e.g. Gold Sticker Plan" style={{ width: '100%', padding: '12px', borderRadius: '8px', border: '1px solid #cbd5e1' }} />
                        </div>
                        <div>
                            <label style={{ display: 'block', fontSize: '14px', fontWeight: '600', color: '#334155', marginBottom: '8px' }}>Price (₹)</label>
                            <input value={formData.price} onChange={e => setFormData({...formData, price: Number(e.target.value)})} type="number" style={{ width: '100%', padding: '12px', borderRadius: '8px', border: '1px solid #cbd5e1' }} />
                        </div>
                        <div>
                            <label style={{ display: 'block', fontSize: '14px', fontWeight: '600', color: '#334155', marginBottom: '8px' }}>Max QR Codes Allowed</label>
                            <input value={formData.maxQrCodes} onChange={e => setFormData({...formData, maxQrCodes: Number(e.target.value)})} type="number" style={{ width: '100%', padding: '12px', borderRadius: '8px', border: '1px solid #cbd5e1' }} />
                        </div>
                        <div>
                            <label style={{ display: 'block', fontSize: '14px', fontWeight: '600', color: '#334155', marginBottom: '8px' }}>
                                Duration / Renewal Cycle
                            </label>
                            <select 
                                value={formData.billingPeriod === '3_days' || formData.durationMonths === -3 ? '3_days' : formData.durationMonths} 
                                onChange={e => {
                                    const val = e.target.value;
                                    if (val === '3_days') {
                                        setFormData({ ...formData, durationMonths: -3, billingPeriod: '3_days' });
                                    } else {
                                        const months = Number(val);
                                        let period = 'monthly';
                                        if (months === 12) period = 'yearly';
                                        else if (months === 3) period = 'quarterly';
                                        else if (months === 6) period = 'half_yearly';
                                        else if (months === 0) period = 'lifetime';
                                        setFormData({ ...formData, durationMonths: months, billingPeriod: period });
                                    }
                                }} 
                                style={{ width: '100%', padding: '12px', borderRadius: '8px', border: '1px solid #cbd5e1', background: 'white', fontWeight: '600', color: '#0f172a' }}
                            >
                                <option value="3_days">3 Days (Demo / Test - Expires in 3 Days)</option>
                                <option value={1}>1 Month (Monthly - Renews in 30 Days)</option>
                                <option value={3}>3 Months (Quarterly - Renews in 90 Days)</option>
                                <option value={6}>6 Months (Half-Yearly - Renews in 180 Days)</option>
                                <option value={12}>1 Year (Yearly - Renews after 1 Year / 365 Days)</option>
                                <option value={0}>Lifetime (Never Expires)</option>
                            </select>
                        </div>
                    </div>

                    {/* Section 2: Physical QR Sticker Delivery Switch & Image */}
                    <div style={{ background: formData.hasPhysicalSticker ? '#eef2ff' : '#f8fafc', padding: '20px', borderRadius: '12px', border: formData.hasPhysicalSticker ? '2px solid #818cf8' : '1px solid #e2e8f0', marginBottom: '20px', transition: 'all 0.2s' }}>
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '12px', marginBottom: '12px', paddingBottom: '12px', borderBottom: '1px solid #e2e8f0' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                                <Package size={22} color={formData.hasPhysicalSticker ? '#4f46e5' : '#64748b'} />
                                <div>
                                    <h4 style={{ margin: 0, fontSize: '15px', color: '#1e293b', fontWeight: '700' }}>
                                        Includes Physical QR Sticker (Switch ON to Ask Address After Payment)
                                    </h4>
                                    <p style={{ margin: '2px 0 0 0', fontSize: '12px', color: '#64748b' }}>
                                        {formData.hasPhysicalSticker
                                            ? 'ON: Customers purchasing this plan will be prompted for their delivery address (with Landmark) & a Physical Sticker Order will be created.'
                                            : 'OFF: Digital subscription only. Customers will NOT be asked for delivery address after payment.'}
                                    </p>
                                </div>
                            </div>
                            <button
                                type="button"
                                onClick={() => setFormData(prev => ({ ...prev, hasPhysicalSticker: !prev.hasPhysicalSticker }))}
                                role="switch"
                                aria-checked={formData.hasPhysicalSticker}
                                style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '10px',
                                    padding: '6px 14px 6px 8px',
                                    borderRadius: '999px',
                                    border: 'none',
                                    cursor: 'pointer',
                                    background: formData.hasPhysicalSticker ? '#4f46e5' : '#cbd5e1',
                                    color: 'white',
                                    fontWeight: '700',
                                    fontSize: '13px'
                                }}
                            >
                                <span style={{
                                    width: '22px',
                                    height: '22px',
                                    borderRadius: '50%',
                                    background: 'white',
                                    display: 'inline-block',
                                    transform: formData.hasPhysicalSticker ? 'translateX(4px)' : 'translateX(0)',
                                    transition: 'transform 0.2s'
                                }} />
                                {formData.hasPhysicalSticker ? 'ON (Physical Sticker)' : 'OFF (Digital Only)'}
                            </button>
                        </div>

                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '12px' }}>
                            <ImageIcon size={18} color="#4f46e5" />
                            <h4 style={{ margin: 0, fontSize: '14px', color: '#1e293b', fontWeight: '700' }}>Physical QR Sticker / Product Courier Image</h4>
                        </div>
                        <p style={{ margin: '0 0 16px 0', fontSize: '13px', color: '#64748b' }}>
                            Upload or paste a photo of the QR sticker / physical package so users can clearly see the sticker they will receive via courier when this switch is ON.
                        </p>

                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '16px', alignItems: 'flex-start' }}>
                            <div>
                                <label style={{ display: 'block', fontSize: '13px', fontWeight: '600', color: '#475569', marginBottom: '6px' }}>Upload Sticker Image File</label>
                                <input 
                                    type="file" 
                                    accept="image/*" 
                                    onChange={handleImageUpload} 
                                    style={{ width: '100%', padding: '10px', borderRadius: '8px', border: '1px solid #cbd5e1', background: 'white' }}
                                />
                                {isUploading && <p style={{ color: '#4f46e5', fontSize: '13px', fontWeight: '600', marginTop: '6px' }}>Uploading image...</p>}
                                
                                <div style={{ marginTop: '12px' }}>
                                    <label style={{ display: 'block', fontSize: '13px', fontWeight: '600', color: '#475569', marginBottom: '6px' }}>Or Direct Image URL</label>
                                    <input 
                                        type="text" 
                                        value={formData.imageUrl} 
                                        onChange={e => setFormData({...formData, imageUrl: e.target.value})} 
                                        placeholder="https://example.com/qr-sticker-package.png" 
                                        style={{ width: '100%', padding: '10px', borderRadius: '8px', border: '1px solid #cbd5e1', background: 'white' }}
                                    />
                                </div>
                            </div>

                            {/* Live Preview of Sticker */}
                            <div>
                                <label style={{ display: 'block', fontSize: '13px', fontWeight: '600', color: '#475569', marginBottom: '6px' }}>Sticker Preview for Users</label>
                                {formData.imageUrl ? (
                                    <div style={{ position: 'relative', width: '100%', height: '160px', borderRadius: '12px', overflow: 'hidden', border: '2px solid #c7d2fe', background: 'white', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                                        <img 
                                            src={formData.imageUrl.startsWith('/') ? API_BASE.replace('/api', '') + formData.imageUrl : formData.imageUrl} 
                                            alt="Sticker Preview" 
                                            style={{ width: '100%', height: '100%', objectFit: 'contain' }}
                                        />
                                        <button 
                                            onClick={() => setFormData({...formData, imageUrl: ''})} 
                                            type="button" 
                                            style={{ position: 'absolute', top: '8px', right: '8px', background: 'rgba(239, 68, 68, 0.9)', color: 'white', border: 'none', borderRadius: '6px', padding: '4px 8px', cursor: 'pointer', fontSize: '11px', fontWeight: 'bold' }}
                                        >
                                            Remove
                                        </button>
                                    </div>
                                ) : (
                                    <div style={{ width: '100%', height: '140px', borderRadius: '12px', border: '2px dashed #cbd5e1', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', color: '#94a3b8' }}>
                                        <ImageIcon size={32} style={{ marginBottom: '8px', opacity: 0.6 }} />
                                        <span style={{ fontSize: '13px' }}>No sticker image selected</span>
                                    </div>
                                )}
                            </div>
                        </div>

                        {/* Courier / Delivery Info Text */}
                        <div style={{ marginTop: '16px' }}>
                            <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '13px', fontWeight: '600', color: '#334155', marginBottom: '6px' }}>
                                <Truck size={16} color="#10b981" /> Courier Delivery Badge / Promise (Shown to user)
                            </label>
                            <input 
                                type="text" 
                                value={formData.deliveryInfo} 
                                onChange={e => setFormData({...formData, deliveryInfo: e.target.value})} 
                                placeholder="e.g. Free doorstep courier: High-grade weatherproof sticker delivered in 3-5 days!" 
                                style={{ width: '100%', padding: '10px', borderRadius: '8px', border: '1px solid #cbd5e1', background: 'white' }}
                            />
                        </div>
                    </div>
                    
                    {/* Active Checkbox */}
                    <div style={{ marginBottom: '20px' }}>
                        <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', fontSize: '14px', color: '#0f172a', fontWeight: '600' }}>
                            <input type="checkbox" checked={formData.isActive} onChange={e => setFormData({...formData, isActive: e.target.checked})} style={{ width: '18px', height: '18px' }} />
                            Plan is Active (Visible to users on website and app)
                        </label>
                    </div>

                    {/* Section 3: Feature Access Gating */}
                    <div style={{ marginBottom: '20px', padding: '16px', background: '#f8fafc', borderRadius: '12px', border: '1px solid #e2e8f0' }}>
                        <h4 style={{ margin: '0 0 12px 0', fontSize: '14px', color: '#334155', fontWeight: '700' }}>Feature Access Gating</h4>
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '12px' }}>
                            <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', fontSize: '14px', color: '#0f172a' }}>
                                <input type="checkbox" checked={formData.allowAudioCall} onChange={e => setFormData({...formData, allowAudioCall: e.target.checked})} style={{ width: '16px', height: '16px' }} />
                                Audio Calling
                            </label>
                            <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', fontSize: '14px', color: '#0f172a' }}>
                                <input type="checkbox" checked={formData.allowVideoCall} onChange={e => setFormData({...formData, allowVideoCall: e.target.checked})} style={{ width: '16px', height: '16px' }} />
                                Video Calling
                            </label>
                            <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', fontSize: '14px', color: '#0f172a' }}>
                                <input type="checkbox" checked={formData.allowVoiceNotes} onChange={e => setFormData({...formData, allowVoiceNotes: e.target.checked})} style={{ width: '16px', height: '16px' }} />
                                Voice Notes (Mic)
                            </label>
                            <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', fontSize: '14px', color: '#0f172a' }}>
                                <input type="checkbox" checked={formData.allowImageUpload} onChange={e => setFormData({...formData, allowImageUpload: e.target.checked})} style={{ width: '16px', height: '16px' }} />
                                Image Upload
                            </label>
                            <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', fontSize: '14px', color: '#0f172a' }}>
                                <input type="checkbox" checked={formData.allowLocationShare} onChange={e => setFormData({...formData, allowLocationShare: e.target.checked})} style={{ width: '16px', height: '16px' }} />
                                Location Sharing
                            </label>
                        </div>
                    </div>

                    {/* Section 4: Plan Benefits list */}
                    <div style={{ marginBottom: '24px' }}>
                        <label style={{ display: 'block', fontSize: '14px', fontWeight: '600', color: '#334155', marginBottom: '8px' }}>Plan Benefits (Features list shown to users)</label>
                        <div style={{ display: 'flex', gap: '8px', marginBottom: '12px' }}>
                            <input value={newBenefit} onChange={e => setNewBenefit(e.target.value)} onKeyPress={e => e.key === 'Enter' && handleAddBenefit()} placeholder="e.g. Free Doorstep Courier Delivery" type="text" style={{ flex: 1, padding: '10px', borderRadius: '8px', border: '1px solid #cbd5e1' }} />
                            <button onClick={handleAddBenefit} type="button" style={{ background: '#f1f5f9', color: '#4f46e5', border: 'none', padding: '0 20px', borderRadius: '8px', fontWeight: 'bold', cursor: 'pointer' }}>Add Benefit</button>
                        </div>
                        <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>
                            {benefits.map((b, idx) => (
                                <li key={idx} style={{ display: 'flex', alignItems: 'center', gap: '12px', background: '#f8fafc', padding: '10px 14px', borderRadius: '8px', marginBottom: '8px', border: '1px solid #f1f5f9' }}>
                                    <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                                        <button onClick={() => handleMoveBenefit(idx, 'up')} disabled={idx === 0} type="button" style={{ background: 'none', border: 'none', cursor: idx === 0 ? 'default' : 'pointer', color: idx === 0 ? '#cbd5e1' : '#64748b', fontSize: '10px' }}>▲</button>
                                        <button onClick={() => handleMoveBenefit(idx, 'down')} disabled={idx === benefits.length - 1} type="button" style={{ background: 'none', border: 'none', cursor: idx === benefits.length - 1 ? 'default' : 'pointer', color: idx === benefits.length - 1 ? '#cbd5e1' : '#64748b', fontSize: '10px' }}>▼</button>
                                    </div>
                                    <span style={{ flex: 1, color: '#0f172a', fontSize: '14px' }}>{b}</span>
                                    <button onClick={() => handleRemoveBenefit(idx)} type="button" style={{ background: 'none', border: 'none', color: '#ef4444', cursor: 'pointer' }}><X size={18} /></button>
                                </li>
                            ))}
                        </ul>
                    </div>

                    <div style={{ display: 'flex', gap: '12px', justifyContent: 'flex-end' }}>
                        <button onClick={() => setIsEditing(null)} type="button" style={{ padding: '12px 24px', background: '#f1f5f9', color: '#64748b', border: 'none', borderRadius: '8px', fontWeight: 'bold', cursor: 'pointer' }}>Cancel</button>
                        <button onClick={handleSave} type="button" style={{ padding: '12px 24px', background: '#4f46e5', color: 'white', border: 'none', borderRadius: '8px', fontWeight: 'bold', cursor: 'pointer' }}>Save Subscription Plan</button>
                    </div>
                </div>
            )}

            {/* Plans Table List */}
            <div style={{ background: 'white', borderRadius: '16px', overflow: 'hidden', boxShadow: '0 4px 6px -1px rgba(0,0,0,0.05)', border: '1px solid #f1f5f9' }}>
                <div className="table-responsive"><table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left' }}>
                    <thead>
                        <tr style={{ background: '#f8fafc', borderBottom: '1px solid #e2e8f0' }}>
                            <th style={{ padding: '16px 20px', color: '#64748b' }}>Sticker / Product</th>
                            <th style={{ padding: '16px 20px', color: '#64748b' }}>Plan Name</th>
                            <th style={{ padding: '16px 20px', color: '#64748b' }}>Duration / Cycle</th>
                            <th style={{ padding: '16px 20px', color: '#64748b' }}>Price</th>
                            <th style={{ padding: '16px 20px', color: '#64748b' }}>Max QRs</th>
                            <th style={{ padding: '16px 20px', color: '#64748b' }}>Physical Sticker Switch</th>
                            <th style={{ padding: '16px 20px', color: '#64748b' }}>Courier Delivery Info</th>
                            <th style={{ padding: '16px 20px', color: '#64748b' }}>Status</th>
                            <th style={{ padding: '16px 20px', color: '#64748b', textAlign: 'right' }}>Actions</th>
                        </tr>
                    </thead>
                    <tbody>
                        {plans.map(plan => {
                            let parsedBenefits = [];
                            try {
                                parsedBenefits = JSON.parse(plan.benefits || '[]');
                            } catch {
                                parsedBenefits = [];
                            }

                            const is3Days = plan.durationMonths === -3 || plan.billingPeriod === '3_days';
                            const isYearly = plan.durationMonths === 12 || plan.billingPeriod === 'yearly';
                            const isLifetime = plan.durationMonths === 0 || plan.billingPeriod === 'lifetime';
                            const isQuarterly = plan.durationMonths === 3 || plan.billingPeriod === 'quarterly';
                            const isHalfYearly = plan.durationMonths === 6 || plan.billingPeriod === 'half_yearly';

                            return (
                                <tr key={plan.id} style={{ borderBottom: '1px solid #f1f5f9' }}>
                                    <td style={{ padding: '16px 20px' }}>
                                        {plan.imageUrl ? (
                                            <img 
                                                src={plan.imageUrl.startsWith('/') ? API_BASE.replace('/api', '') + plan.imageUrl : plan.imageUrl} 
                                                alt={plan.name} 
                                                style={{ width: '56px', height: '56px', objectFit: 'cover', borderRadius: '8px', border: '1px solid #e2e8f0' }} 
                                            />
                                        ) : (
                                            <div style={{ width: '56px', height: '56px', borderRadius: '8px', background: '#f1f5f9', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#94a3b8' }}>
                                                <ImageIcon size={20} />
                                            </div>
                                        )}
                                    </td>
                                    <td style={{ padding: '16px 20px', fontWeight: 'bold', color: '#0f172a' }}>
                                        {plan.name}
                                    </td>
                                    <td style={{ padding: '16px 20px' }}>
                                        <span style={{ 
                                            display: 'inline-flex', 
                                            alignItems: 'center', 
                                            gap: '5px', 
                                            background: is3Days ? '#fef3c7' : isYearly ? '#e0e7ff' : isLifetime ? '#fef3c7' : '#f1f5f9', 
                                            color: is3Days ? '#b45309' : isYearly ? '#4338ca' : isLifetime ? '#b45309' : '#475569', 
                                            padding: '4px 10px', 
                                            borderRadius: '6px', 
                                            fontSize: '12px', 
                                            fontWeight: '700' 
                                        }}>
                                            <Calendar size={13} />
                                            {is3Days ? '3 Days (Demo)' : isYearly ? '1 Year (Yearly)' : isLifetime ? 'Lifetime' : isQuarterly ? '3 Months' : isHalfYearly ? '6 Months' : `${plan.durationMonths || 1} Month (Monthly)`}
                                        </span>
                                    </td>
                                    <td style={{ padding: '16px 20px', color: '#475569', fontWeight: '700' }}>
                                        ₹{plan.price}
                                    </td>
                                    <td style={{ padding: '16px 20px', color: '#475569' }}>
                                        {plan.maxQrCodes}
                                    </td>
                                    <td style={{ padding: '16px 20px' }}>
                                        <button
                                            type="button"
                                            disabled={togglingStickerId === plan.id}
                                            onClick={() => handleTogglePhysicalSticker(plan)}
                                            title={plan.hasPhysicalSticker ? 'Switch OFF to stop asking for address on this plan' : 'Switch ON to ship physical stickers & ask for address after payment'}
                                            style={{
                                                display: 'inline-flex',
                                                alignItems: 'center',
                                                gap: '8px',
                                                padding: '6px 12px',
                                                borderRadius: '999px',
                                                border: plan.hasPhysicalSticker ? '1px solid #818cf8' : '1px solid #cbd5e1',
                                                background: plan.hasPhysicalSticker ? '#4f46e5' : '#f1f5f9',
                                                color: plan.hasPhysicalSticker ? '#ffffff' : '#475569',
                                                fontWeight: '700',
                                                fontSize: '12px',
                                                cursor: togglingStickerId === plan.id ? 'wait' : 'pointer',
                                                whiteSpace: 'nowrap'
                                            }}
                                        >
                                            <span style={{
                                                width: '10px',
                                                height: '10px',
                                                borderRadius: '50%',
                                                background: plan.hasPhysicalSticker ? '#4ade80' : '#94a3b8'
                                            }} />
                                            {togglingStickerId === plan.id ? 'Saving...' : (plan.hasPhysicalSticker ? 'ON • Sticker & Address' : 'OFF • Digital')}
                                        </button>
                                    </td>
                                    <td style={{ padding: '16px 20px', color: '#64748b', fontSize: '13px' }}>
                                        {plan.deliveryInfo ? (
                                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', background: '#ecfdf5', color: '#059669', padding: '3px 8px', borderRadius: '6px', fontWeight: '600' }}>
                                                <Truck size={14} /> {plan.deliveryInfo}
                                            </span>
                                        ) : (
                                            <span style={{ color: '#94a3b8' }}>Digital Only</span>
                                        )}
                                    </td>
                                    <td style={{ padding: '16px 20px' }}>
                                        <span style={{ background: plan.isActive ? '#ecfdf5' : '#fef2f2', color: plan.isActive ? '#10b981' : '#ef4444', padding: '4px 12px', borderRadius: '100px', fontSize: '12px', fontWeight: 'bold' }}>
                                            {plan.isActive ? 'ACTIVE' : 'INACTIVE'}
                                        </span>
                                    </td>
                                    <td style={{ padding: '16px 20px', textAlign: 'right' }}>
                                        <button onClick={() => handleEditClick(plan)} title="Edit Plan & Sticker" style={{ background: 'none', border: 'none', color: '#4f46e5', cursor: 'pointer', marginRight: '16px' }}><Edit2 size={18} /></button>
                                        <button onClick={() => handleDelete(plan.id)} title="Delete Plan" style={{ background: 'none', border: 'none', color: '#ef4444', cursor: 'pointer' }}><Trash2 size={18} /></button>
                                    </td>
                                </tr>
                            );
                        })}
                        {plans.length === 0 && (
                            <tr>
                                <td colSpan={9} style={{ padding: '32px', textAlign: 'center', color: '#94a3b8' }}>No subscription plans found. Click "+ Add New Plan" to create one.</td>
                            </tr>
                        )}
                    </tbody>
                </table></div>
            </div>
        </div>
    );
};

export default SubscriptionsTab;
