import React, { useState, useEffect } from 'react';
import axios from 'axios';
import { Package, Truck, MapPin, CheckCircle, AlertCircle, RefreshCw } from 'lucide-react';

const API_BASE = import.meta.env.VITE_API_URL || 'https://notifyme-api-px9n.onrender.com/api';

const INDIAN_STATES = [
  'Andaman and Nicobar Islands', 'Andhra Pradesh', 'Arunachal Pradesh', 'Assam', 'Bihar',
  'Chandigarh', 'Chhattisgarh', 'Dadra and Nagar Haveli and Daman and Diu', 'Delhi', 'Goa',
  'Gujarat', 'Haryana', 'Himachal Pradesh', 'Jammu and Kashmir', 'Jharkhand', 'Karnataka',
  'Kerala', 'Ladakh', 'Lakshadweep', 'Madhya Pradesh', 'Maharashtra', 'Manipur', 'Meghalaya',
  'Mizoram', 'Nagaland', 'Odisha', 'Puducherry', 'Punjab', 'Rajasthan', 'Sikkim', 'Tamil Nadu',
  'Telangana', 'Tripura', 'Uttar Pradesh', 'Uttarakhand', 'West Bengal'
];

interface DeliveryAddressModalProps {
  isOpen: boolean;
  isMandatory?: boolean;
  initialData?: any;
  onSuccess: (updatedUser: any) => void;
  onClose?: () => void;
}

export const DeliveryAddressModal: React.FC<DeliveryAddressModalProps> = ({
  isOpen,
  isMandatory = true,
  initialData,
  onSuccess,
  onClose
}) => {
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [houseFlatBuilding, setHouseFlatBuilding] = useState('');
  const [streetLocality, setStreetLocality] = useState('');
  const [landmark, setLandmark] = useState('');
  const [city, setCity] = useState('');
  const [district, setDistrict] = useState('');
  const [state, setState] = useState('Kerala');
  const [country, setCountry] = useState('India');
  const [pincode, setPincode] = useState('');

  const [loading, setLoading] = useState(false);
  const [fetchingInitial, setFetchingInitial] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [successMessage, setSuccessMessage] = useState('');

  // Pre-fill existing address if available
  useEffect(() => {
    if (isOpen) {
      setFetchingInitial(true);
      const token = localStorage.getItem('userToken');
      const headers = token ? { Authorization: `Bearer ${token}` } : {};

      axios.get(`${API_BASE}/subscriptions/delivery-address`, { headers })
        .then(res => {
          const addr = res.data?.address;
          if (addr) {
            if (addr.fullName) setFullName(addr.fullName);
            if (addr.phone) setPhone(addr.phone);
            if (addr.houseFlatBuilding) setHouseFlatBuilding(addr.houseFlatBuilding);
            if (addr.streetLocality) setStreetLocality(addr.streetLocality);
            if (addr.landmark) setLandmark(addr.landmark);
            if (addr.city) setCity(addr.city);
            if (addr.district) setDistrict(addr.district);
            if (addr.state) setState(addr.state);
            if (addr.country) setCountry(addr.country || 'India');
            if (addr.pincode) setPincode(addr.pincode);
          } else if (initialData) {
            setFullName(initialData.name || '');
            setPhone(initialData.phone || '');
            setCity(initialData.city || '');
            setState(initialData.state || 'Kerala');
            setPincode(initialData.pincode || '');
            if (initialData.address) {
              const parts = initialData.address.split(',').map((s: string) => s.trim());
              setHouseFlatBuilding(parts[0] || '');
              setStreetLocality(parts.slice(1).join(', ') || '');
            }
          }
        })
        .catch(err => {
          console.warn('Could not fetch existing address:', err.message);
          if (initialData) {
            setFullName(initialData.name || '');
            setPhone(initialData.phone || '');
            setCity(initialData.city || '');
            setPincode(initialData.pincode || '');
          }
        })
        .finally(() => {
          setFetchingInitial(false);
        });
    }
  }, [isOpen, initialData]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage('');
    setSuccessMessage('');

    // Strict validation
    if (!fullName.trim() || fullName.trim().length < 2) {
      setErrorMessage('Please enter your full name (minimum 2 characters).');
      return;
    }

    const cleanedPhone = phone.replace(/\s+/g, '').replace(/^(\+91)/, '');
    if (!/^\d{10}$/.test(cleanedPhone)) {
      setErrorMessage('Please enter a valid 10-digit mobile number for delivery contact.');
      return;
    }

    if (!houseFlatBuilding.trim()) {
      setErrorMessage('Please enter House Name / Flat / Building Name.');
      return;
    }

    if (!streetLocality.trim()) {
      setErrorMessage('Please enter Street / Locality.');
      return;
    }

    if (!city.trim()) {
      setErrorMessage('Please enter City / Town.');
      return;
    }

    if (!district.trim()) {
      setErrorMessage('Please enter District.');
      return;
    }

    if (!state.trim()) {
      setErrorMessage('Please select or enter your State.');
      return;
    }

    const cleanedPincode = pincode.replace(/\s+/g, '');
    if (!/^\d{6}$/.test(cleanedPincode)) {
      setErrorMessage('Please enter a valid 6-digit postal PIN code.');
      return;
    }

    setLoading(true);

    try {
      const token = localStorage.getItem('userToken');
      const headers = token ? { Authorization: `Bearer ${token}` } : {};

      const payload = {
        fullName: fullName.trim(),
        phone: cleanedPhone,
        houseFlatBuilding: houseFlatBuilding.trim(),
        streetLocality: streetLocality.trim(),
        landmark: landmark.trim(),
        city: city.trim(),
        district: district.trim(),
        state: state.trim(),
        country: country.trim() || 'India',
        pincode: cleanedPincode
      };

      const res = await axios.post(`${API_BASE}/subscriptions/delivery-address`, payload, { headers });

      if (res.data?.success) {
        setSuccessMessage('Delivery address saved successfully! Preparing your sticker for dispatch.');
        setTimeout(() => {
          onSuccess(res.data.user);
        }, 1200);
      } else {
        setErrorMessage(res.data?.error || 'Failed to save delivery address.');
      }
    } catch (err: any) {
      const msg = err.response?.data?.error || err.response?.data?.message || err.message || 'Error saving delivery address';
      setErrorMessage(msg);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div style={{
      position: 'fixed',
      top: 0,
      left: 0,
      right: 0,
      bottom: 0,
      backgroundColor: 'rgba(15, 23, 42, 0.75)',
      backdropFilter: 'blur(5px)',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      zIndex: 100000,
      padding: '16px'
    }}>
      <div style={{
        backgroundColor: '#ffffff',
        borderRadius: '20px',
        width: '100%',
        maxWidth: '560px',
        maxHeight: '90vh',
        boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.25)',
        border: '1px solid #e2e8f0',
        overflow: 'hidden',
        display: 'flex',
        flexDirection: 'column'
      }}>
        {/* Banner Header */}
        <div style={{
          padding: '24px',
          background: 'linear-gradient(135deg, #1e1b4b 0%, #312e81 50%, #4338ca 100%)',
          color: '#ffffff'
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
            <div style={{
              width: '48px',
              height: '48px',
              borderRadius: '14px',
              backgroundColor: 'rgba(255, 255, 255, 0.15)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              backdropFilter: 'blur(10px)'
            }}>
              <Truck size={26} color="#fbbf24" />
            </div>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', width: '100%' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <h3 style={{ margin: 0, fontSize: '20px', fontWeight: 700, color: '#ffffff' }}>
                    {isMandatory ? 'Delivery Address Required' : 'Update Delivery Address'}
                  </h3>
                  {isMandatory && (
                    <span style={{
                      backgroundColor: '#fbbf24',
                      color: '#78350f',
                      fontSize: '11px',
                      fontWeight: 700,
                      padding: '2px 8px',
                      borderRadius: '12px',
                      textTransform: 'uppercase'
                    }}>
                      Mandatory
                    </span>
                  )}
                </div>
                {!isMandatory && onClose && (
                  <button
                    type="button"
                    onClick={onClose}
                    style={{ background: 'rgba(255,255,255,0.18)', border: 'none', color: '#fff', width: '32px', height: '32px', borderRadius: '50%', fontSize: '20px', lineHeight: 1, cursor: 'pointer' }}
                    aria-label="Close"
                  >
                    &times;
                  </button>
                )}
              </div>
              <p style={{ margin: '4px 0 0 0', fontSize: '13px', color: '#e0e7ff', lineHeight: '1.4' }}>
                Your subscription includes a physical GetNotifye QR sticker! Please enter your complete delivery address to receive your sticker.
              </p>
            </div>
          </div>
        </div>

        {/* Scrollable Form Body */}
        <div style={{ padding: '24px', overflowY: 'auto', flex: 1 }}>
          {fetchingInitial ? (
            <div style={{ textAlign: 'center', padding: '36px 0', color: '#64748b' }}>
              <RefreshCw size={24} className="animate-spin" style={{ margin: '0 auto 10px', display: 'block', color: '#4f46e5' }} />
              Loading your delivery profile...
            </div>
          ) : (
            <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              {errorMessage && (
                <div style={{
                  padding: '12px 14px',
                  backgroundColor: '#fef2f2',
                  border: '1px solid #fecaca',
                  borderRadius: '10px',
                  color: '#b91c1c',
                  fontSize: '13px',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px'
                }}>
                  <AlertCircle size={18} style={{ flexShrink: 0 }} />
                  <span>{errorMessage}</span>
                </div>
              )}

              {successMessage && (
                <div style={{
                  padding: '12px 14px',
                  backgroundColor: '#f0fdf4',
                  border: '1px solid #bbf7d0',
                  borderRadius: '10px',
                  color: '#15803d',
                  fontSize: '13px',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px'
                }}>
                  <CheckCircle size={18} style={{ flexShrink: 0 }} />
                  <span>{successMessage}</span>
                </div>
              )}

              {/* Row 1: Full Name & Mobile Phone */}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#334155', marginBottom: '5px' }}>
                    Full Name <span style={{ color: '#ef4444' }}>*</span>
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="Recipient's Name"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    style={{
                      width: '100%',
                      padding: '10px 12px',
                      borderRadius: '8px',
                      border: '1px solid #cbd5e1',
                      fontSize: '14px',
                      outline: 'none',
                      boxSizing: 'border-box'
                    }}
                  />
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#334155', marginBottom: '5px' }}>
                    Mobile Number <span style={{ color: '#ef4444' }}>*</span>
                  </label>
                  <input
                    type="tel"
                    required
                    maxLength={10}
                    placeholder="10-digit mobile"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value.replace(/\D/g, ''))}
                    style={{
                      width: '100%',
                      padding: '10px 12px',
                      borderRadius: '8px',
                      border: '1px solid #cbd5e1',
                      fontSize: '14px',
                      outline: 'none',
                      boxSizing: 'border-box'
                    }}
                  />
                </div>
              </div>

              {/* House Name / Flat / Building */}
              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#334155', marginBottom: '5px' }}>
                  House Name / Flat / Building Name <span style={{ color: '#ef4444' }}>*</span>
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Flat 302, Royal Residency / Rose Villa"
                  value={houseFlatBuilding}
                  onChange={(e) => setHouseFlatBuilding(e.target.value)}
                  style={{
                    width: '100%',
                    padding: '10px 12px',
                    borderRadius: '8px',
                    border: '1px solid #cbd5e1',
                    fontSize: '14px',
                    outline: 'none',
                    boxSizing: 'border-box'
                  }}
                />
              </div>

              {/* Street / Locality */}
              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#334155', marginBottom: '5px' }}>
                  Street / Locality <span style={{ color: '#ef4444' }}>*</span>
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. MG Road, Anna Nagar"
                  value={streetLocality}
                  onChange={(e) => setStreetLocality(e.target.value)}
                  style={{
                    width: '100%',
                    padding: '10px 12px',
                    borderRadius: '8px',
                    border: '1px solid #cbd5e1',
                    fontSize: '14px',
                    outline: 'none',
                    boxSizing: 'border-box'
                  }}
                />
              </div>

              {/* Landmark */}
              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#334155', marginBottom: '5px' }}>
                  Landmark <span style={{ color: '#94a3b8', fontWeight: 400 }}>(Optional)</span>
                </label>
                <input
                  type="text"
                  placeholder="e.g. Near City Hospital, Opposite Petrol Pump"
                  value={landmark}
                  onChange={(e) => setLandmark(e.target.value)}
                  style={{
                    width: '100%',
                    padding: '10px 12px',
                    borderRadius: '8px',
                    border: '1px solid #cbd5e1',
                    fontSize: '14px',
                    outline: 'none',
                    boxSizing: 'border-box'
                  }}
                />
              </div>

              {/* Row 2: City & District */}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#334155', marginBottom: '5px' }}>
                    City / Town <span style={{ color: '#ef4444' }}>*</span>
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Kochi"
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                    style={{
                      width: '100%',
                      padding: '10px 12px',
                      borderRadius: '8px',
                      border: '1px solid #cbd5e1',
                      fontSize: '14px',
                      outline: 'none',
                      boxSizing: 'border-box'
                    }}
                  />
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#334155', marginBottom: '5px' }}>
                    District <span style={{ color: '#ef4444' }}>*</span>
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Ernakulam"
                    value={district}
                    onChange={(e) => setDistrict(e.target.value)}
                    style={{
                      width: '100%',
                      padding: '10px 12px',
                      borderRadius: '8px',
                      border: '1px solid #cbd5e1',
                      fontSize: '14px',
                      outline: 'none',
                      boxSizing: 'border-box'
                    }}
                  />
                </div>
              </div>

              {/* Row 3: State & PIN Code */}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#334155', marginBottom: '5px' }}>
                    State <span style={{ color: '#ef4444' }}>*</span>
                  </label>
                  <select
                    value={state}
                    onChange={(e) => setState(e.target.value)}
                    style={{
                      width: '100%',
                      padding: '10px 12px',
                      borderRadius: '8px',
                      border: '1px solid #cbd5e1',
                      fontSize: '14px',
                      outline: 'none',
                      boxSizing: 'border-box',
                      backgroundColor: '#ffffff'
                    }}
                  >
                    {INDIAN_STATES.map((s) => (
                      <option key={s} value={s}>{s}</option>
                    ))}
                  </select>
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#334155', marginBottom: '5px' }}>
                    PIN Code <span style={{ color: '#ef4444' }}>*</span>
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={6}
                    placeholder="6-digit PIN"
                    value={pincode}
                    onChange={(e) => setPincode(e.target.value.replace(/\D/g, ''))}
                    style={{
                      width: '100%',
                      padding: '10px 12px',
                      borderRadius: '8px',
                      border: '1px solid #cbd5e1',
                      fontSize: '14px',
                      outline: 'none',
                      boxSizing: 'border-box',
                      fontFamily: 'monospace',
                      fontWeight: 600
                    }}
                  />
                </div>
              </div>

              {/* Country */}
              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#334155', marginBottom: '5px' }}>
                  Country
                </label>
                <input
                  type="text"
                  disabled
                  value="India"
                  style={{
                    width: '100%',
                    padding: '10px 12px',
                    borderRadius: '8px',
                    border: '1px solid #e2e8f0',
                    fontSize: '14px',
                    backgroundColor: '#f8fafc',
                    color: '#64748b',
                    boxSizing: 'border-box'
                  }}
                />
              </div>

              {/* Security & Delivery Notice */}
              <div style={{
                backgroundColor: '#eff6ff',
                padding: '12px',
                borderRadius: '8px',
                border: '1px solid #bfdbfe',
                fontSize: '12px',
                color: '#1e40af',
                lineHeight: '1.4'
              }}>
                🔒 <strong>Safe Delivery:</strong> Your address will only be used to ship your GetNotifye vehicle QR sticker safely to your doorstep. You will be able to track your dispatch in your account.
              </div>

              {/* Submit Button */}
              <div style={{ marginTop: '10px' }}>
                <button
                  type="submit"
                  disabled={loading}
                  style={{
                    width: '100%',
                    padding: '13px',
                    backgroundColor: '#4f46e5',
                    color: '#ffffff',
                    border: 'none',
                    borderRadius: '10px',
                    fontSize: '15px',
                    fontWeight: 700,
                    cursor: loading ? 'not-allowed' : 'pointer',
                    boxShadow: '0 4px 6px -1px rgba(79, 70, 229, 0.25)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '8px'
                  }}
                >
                  {loading ? (
                    <>
                      <RefreshCw size={18} className="animate-spin" />
                      Saving Address & Verifying...
                    </>
                  ) : (
                    <>
                      <CheckCircle size={18} />
                      Save Address & Continue
                    </>
                  )}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};

export default DeliveryAddressModal;
