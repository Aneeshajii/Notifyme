import React, { useState, useEffect } from 'react';
import axios from 'axios';
import { CreditCard, CheckCircle, ShieldCheck, Check, Smartphone, Package, Truck, Sparkles } from 'lucide-react';
import DeliveryAddressModal from './DeliveryAddressModal';
import MyStickerOrderCard from './MyStickerOrderCard';

const API_BASE = import.meta.env.VITE_API_URL || 'https://notifyme-api-px9n.onrender.com/api';

const DEFAULT_PLANS = [
  {
    id: 'basic-plan',
    name: 'Basic',
    price: 0,
    maxQrCodes: 1,
    benefits: JSON.stringify(['1 Free QR Code', 'Anonymous Audio Calling', 'Direct Web Messaging']),
    allowAudioCall: true,
    allowVideoCall: false,
    allowVoiceNotes: false,
    allowImageUpload: false,
    allowLocationShare: false
  },
  {
    id: 'pro-plan',
    name: 'Pro',
    price: 99,
    maxQrCodes: 5,
    benefits: JSON.stringify(['Up to 5 QR Codes', 'Audio & Video Calls', 'Voice Notes (Mic)', 'Image Sharing', 'Location Sharing']),
    allowAudioCall: true,
    allowVideoCall: true,
    allowVoiceNotes: true,
    allowImageUpload: true,
    allowLocationShare: true
  },
  {
    id: 'family-plan',
    name: 'Family',
    price: 199,
    maxQrCodes: 10,
    benefits: JSON.stringify(['Up to 10 QR Codes', 'Family Sharing', 'Audio & Video Calls', 'Voice Notes (Mic)', 'Image Sharing', 'Location Sharing', 'Priority Support']),
    allowAudioCall: true,
    allowVideoCall: true,
    allowVoiceNotes: true,
    allowImageUpload: true,
    allowLocationShare: true
  }
];

const getInitialPlans = () => {
  try {
    const cached = localStorage.getItem('cached_subscription_plans');
    if (cached) {
      const parsed = JSON.parse(cached);
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    }
  } catch (e) {}
  return DEFAULT_PLANS;
};

export default function Subscriptions({ profileData, onSubscriptionUpdate }: { profileData: any, onSubscriptionUpdate?: () => void }) {
  const isFromApp = typeof window !== 'undefined' && sessionStorage.getItem('isFromMobileApp') === 'true';
  const [plans, setPlans] = useState<any[]>(getInitialPlans);
  const [showPhoneVerification, setShowPhoneVerification] = useState(false);
  const [verifyPhone, setVerifyPhone] = useState(profileData?.phone || '');
  const [otp, setOtp] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [selectedPlan, setSelectedPlan] = useState<any>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [showAddressModal, setShowAddressModal] = useState(false);
  
  // OTP Verification States
  const [countdown, setCountdown] = useState(0);
  const [resendAttempts, setResendAttempts] = useState(0);
  const [otpError, setOtpError] = useState('');
  const [otpSuccess, setOtpSuccess] = useState('');

  useEffect(() => {
    let timer: any;
    if (countdown > 0) {
      timer = setTimeout(() => setCountdown(countdown - 1), 1000);
    }
    return () => clearTimeout(timer);
  }, [countdown]);
  
  const isPaidActive = Boolean(
    profileData?.isPremium &&
    (!profileData?.premiumExpiresAt || new Date(profileData.premiumExpiresAt) >= new Date())
  );
  const basicPlan = plans.find(p => p.name.toLowerCase() === 'basic' || p.price === 0);
  const basicPlanId = basicPlan?.id;

  // Detect if user has an expired paid plan
  const hasExpiredPaidPlan = Boolean(
    !isPaidActive &&
    profileData?.premiumExpiresAt &&
    new Date(profileData.premiumExpiresAt) < new Date() &&
    (profileData?.subscriptionId || profileData?.subscription) &&
    (profileData?.subscription?.price > 0 || plans.find(p => p.id === profileData?.subscriptionId)?.price > 0)
  );

  const matchedPaidPlan = (profileData?.subscriptionId || profileData?.subscription?.id)
    ? (plans.find(p => p.id === (profileData?.subscriptionId || profileData?.subscription?.id)) || profileData?.subscription)
    : null;

  const currentPlanId = isPaidActive ? profileData?.subscriptionId : (hasExpiredPaidPlan ? profileData?.subscriptionId : null);
  const effectiveCurrentPlanId = isPaidActive ? currentPlanId : basicPlanId;

  useEffect(() => {
      const fetchPlans = async () => {
          try {
              const res = await axios.get(`${API_BASE}/subscriptions`);
              setPlans(res.data);
              try { localStorage.setItem('cached_subscription_plans', JSON.stringify(res.data)); } catch (e) {}
          } catch (err) {
              console.error("Failed to fetch subscriptions:", err);
          }
      };
      fetchPlans();

      // Ensure Razorpay script is present if not already loaded
      if (!document.querySelector('script[src*="checkout.razorpay.com"]')) {
        const script = document.createElement('script');
        script.src = 'https://checkout.razorpay.com/v1/checkout.js';
        script.async = true;
        document.body.appendChild(script);
      }

      // Check if user needs phone verification from previous drop-off
      if (profileData?.requiresPhoneVerification) {
          setShowPhoneVerification(true);
      }
  }, [profileData]);

  const WEB_APP_URL = import.meta.env.VITE_WEB_APP_URL || 'https://notifyme-web-portal.vercel.app';

  const handleUpgradeClick = async (plan: any) => {
      // If opened inside the mobile app, redirect to the web browser for payment
      if (isFromApp) {
          try {
              const token = localStorage.getItem('userToken') || '';
              // Generate a secure short-lived handoff token so the web app can auto-login
              const res = await axios.post(`${API_BASE}/auth/web-handoff`, {}, {
                  headers: { Authorization: `Bearer ${token}` }
              });
              const handoffToken = res.data.handoffToken;
              const url = `${WEB_APP_URL}?handoff=${encodeURIComponent(handoffToken)}&tab=subscriptions`;
              window.open(url, '_blank');
          } catch {
              // Fallback: open subscriptions page without auto-login
              window.open(`${WEB_APP_URL}?tab=subscriptions`, '_blank');
          }
          return;
      }

      // Prevent manual switch back to basic plan while on an active paid subscription
      const isBasicPlan = plan.price === 0 || plan.name.toLowerCase() === 'basic';
      if (profileData?.isPremium && isBasicPlan) {
          alert('You currently have an active paid subscription. Your account will automatically revert to the Basic Plan once your current billing period expires.');
          return;
      }

      setSelectedPlan(plan);
      setIsProcessing(true);
      try {
          const token = localStorage.getItem('userToken');
          const headers = token ? { Authorization: `Bearer ${token}` } : {};
          
          // Minimum amount is 100 paise (₹1)
          const amountInPaise = Math.max(100, Math.round(plan.price * 100));

          // 1. Create order or recurring subscription on backend (POST /api/create-order)
          const orderRes = await axios.post(
            `${API_BASE}/create-order`, 
            { 
              planId: plan.id,
              amount: amountInPaise,
              currency: 'INR',
              isAutopay: true,
              receipt: `rcpt_${plan.id}_${Date.now()}`
            }, 
            { headers }
          );
          
          const { order_id, orderId, amount, key, subscriptionId, isSubscription } = orderRes.data;
          const targetOrderId = order_id || orderId;
          const targetKey = import.meta.env.VITE_RAZORPAY_KEY_ID || key || 'rzp_live_TqH9sW94JjVoux';
          const isSub = Boolean(isSubscription || subscriptionId || (targetOrderId && targetOrderId.startsWith('sub_')));
          const subId = subscriptionId || (targetOrderId && targetOrderId.startsWith('sub_') ? targetOrderId : null);

          if (!targetOrderId && !subId) {
            throw new Error("Did not receive a valid order_id or subscription_id from the server");
          }

          // 2. Open Razorpay Checkout modal
          const options: any = {
              key: targetKey,
              name: "GetNotifye",
              description: `Subscription: ${plan.name}${isSub ? ' (Recurring Autopay)' : ''}`,
              image: "/logo.png",
              handler: async function (response: {
                razorpay_payment_id: string;
                razorpay_order_id?: string;
                razorpay_subscription_id?: string;
                razorpay_signature: string;
              }) {
                  // 3. Verify Payment Signature on backend (POST /api/verify-payment)
                  try {
                      const verifyRes = await axios.post(
                        `${API_BASE}/verify-payment`, 
                        {
                          razorpay_order_id: response.razorpay_order_id || (isSub ? subId : targetOrderId),
                          razorpay_subscription_id: response.razorpay_subscription_id || (isSub ? subId : undefined),
                          razorpay_payment_id: response.razorpay_payment_id,
                          razorpay_signature: response.razorpay_signature
                        }, 
                        { headers }
                      );

                      setIsProcessing(false);
                      if (verifyRes.data?.success || verifyRes.status === 200) {
                        if (verifyRes.data?.requiresAddress) {
                          setShowAddressModal(true);
                          return;
                        }
                        alert("Payment verified and subscription activated successfully!");
                        if (onSubscriptionUpdate) {
                          onSubscriptionUpdate();
                        }
                        window.location.reload();
                      } else {
                        alert("Payment verification failed: " + (verifyRes.data?.error || "Signature invalid"));
                      }
                  } catch (err: any) {
                      setIsProcessing(false);
                      const errMsg = err.response?.data?.error || err.response?.data?.message || err.message;
                      alert("Payment verification error: " + errMsg);
                  }
              },
              prefill: {
                  name: profileData?.name || "",
                  email: profileData?.email || "",
                  contact: profileData?.phone || ""
              },
              theme: {
                  color: "#0f172a"
              },
              modal: {
                  ondismiss: function() {
                      setIsProcessing(false);
                      console.log("Razorpay checkout modal closed by user");
                  }
              }
          };

          if (isSub && subId) {
            options.subscription_id = subId;
          } else {
            options.order_id = targetOrderId;
            options.amount = amount || amountInPaise;
            options.currency = "INR";
          }

          const rzp = new (window as any).Razorpay(options);
          rzp.on('payment.failed', function (failResp: any){
              setIsProcessing(false);
              const failMsg = failResp.error?.description || "Payment failed. Please try again.";
              alert("Payment Failed: " + failMsg);
          });
          rzp.open();

      } catch (err: any) {
          setIsProcessing(false);
          const errMsg = err.response?.data?.error || err.message || "Failed to initialize payment.";
          alert("Payment Error: " + errMsg);
          console.error('Order creation error:', err);
      }
  };

  const handleSendOtp = async (e: React.FormEvent) => {
        e.preventDefault();
        setOtpError('');
        setOtpSuccess('');
        
        if (resendAttempts >= 3) {
            setOtpError('Maximum OTP requests reached. Please try again later.');
            return;
        }

        try {
            setIsProcessing(true);
            const token = localStorage.getItem('userToken');
            
            // Format phone visually before sending
            let phoneToSend = verifyPhone.trim();
            if (phoneToSend.length === 10) phoneToSend = `+91${phoneToSend}`;
            
            await axios.post(`${API_BASE}/auth/send-otp`, { phone: phoneToSend }, {
                headers: { Authorization: `Bearer ${token}` }
            });
            
            setOtpSent(true);
            setCountdown(60);
            setResendAttempts(prev => prev + 1);
            setOtpSuccess('OTP sent successfully!');
        } catch (err: any) {
            setOtpError(err.response?.data?.error || "Failed to send OTP. Please check your number.");
        } finally {
            setIsProcessing(false);
        }
    };

  const handleVerifyOtp = async (e: React.FormEvent) => {
        e.preventDefault();
        setOtpError('');
        setOtpSuccess('');
        
        try {
            setIsProcessing(true);
            const token = localStorage.getItem('userToken');
            
            let phoneToSend = verifyPhone.trim();
            if (phoneToSend.length === 10) phoneToSend = `+91${phoneToSend}`;
            
            // Verify OTP
            await axios.post(`${API_BASE}/auth/verify-otp`, { phone: phoneToSend, otp }, {
                headers: { Authorization: `Bearer ${token}` }
            });

            // Activate Subscription securely after verifying OTP
            await axios.post(`${API_BASE}/subscriptions/activate`, {}, {
                headers: { Authorization: `Bearer ${token}` }
            });
            
            setShowPhoneVerification(false);
            setOtpSent(false);
            setOtpError('');
            setCountdown(0);
            alert(`Verification Successful! Your subscription is now active.`);
            
            if (onSubscriptionUpdate) {
                onSubscriptionUpdate();
            }
        } catch (err: any) {
            setOtpError(err.response?.data?.error || "Invalid OTP or failed to activate.");
        } finally {
            setIsProcessing(false);
        }
    };

  const currentPlan = isPaidActive 
    ? (plans.find(p => p.id === currentPlanId) || basicPlan || { name: 'Basic', price: 0 }) 
    : (hasExpiredPaidPlan && matchedPaidPlan ? matchedPaidPlan : (basicPlan || { name: 'Basic', price: 0 }));

  const handleReturnToApp = () => {
      // Basic deep linking back to the app (will fail gracefully if not installed on standard OS, though on some it might show an error)
      window.location.href = 'notifymemobile://';
  };

  return (
    <>
      <div className="header-actions" style={{ marginBottom: '48px', alignItems: 'center', textAlign: 'center', display: 'flex', flexDirection: 'column' }}>
        <h1 style={{ fontSize: '36px', fontWeight: '800', letterSpacing: '-1px', color: '#0f172a', marginBottom: '12px' }}>Choose your plan</h1>
        <p style={{ color: '#64748b', fontSize: '18px', maxWidth: '600px', margin: '0 auto', lineHeight: '1.6' }}>Simple, transparent pricing for teams of all sizes. Upgrade your tags and protect your privacy today.</p>
        {isFromApp && (
          <div style={{ marginTop: '20px', padding: '14px 20px', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '12px', maxWidth: '520px', display: 'flex', alignItems: 'flex-start', gap: '12px' }}>
            <span style={{ fontSize: '20px', flexShrink: 0 }}>ðŸ”’</span>
            <p style={{ margin: 0, fontSize: '14px', color: '#475569', lineHeight: '1.6', textAlign: 'left' }}>
              <strong style={{ color: '#0f172a' }}>Subscriptions are managed on the GetNotifye website.</strong><br />
              Tapping a plan will open the GetNotifye web app in your browser where you can securely complete your purchase using your existing account.
            </p>
          </div>
        )}
      </div>

      {currentPlan && (
        <div style={{ marginBottom: '40px', padding: '24px', background: 'white', borderRadius: '16px', border: '1px solid #e2e8f0', boxShadow: '0 4px 6px -1px rgba(0,0,0,0.05)' }}>
            <h2 style={{ fontSize: '20px', fontWeight: '700', marginBottom: '20px', color: '#0f172a' }}>Your Current Subscription</h2>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '20px' }}>
                <div>
                    <div style={{ fontSize: '13px', color: '#64748b', marginBottom: '4px', textTransform: 'uppercase', letterSpacing: '0.5px', fontWeight: '600' }}>Plan Name</div>
                    <div style={{ fontSize: '16px', fontWeight: '700', color: '#0f172a' }}>{currentPlan.name}</div>
                </div>
                <div>
                    <div style={{ fontSize: '13px', color: '#64748b', marginBottom: '4px', textTransform: 'uppercase', letterSpacing: '0.5px', fontWeight: '600' }}>Status</div>
                    <div style={{ fontSize: '16px', fontWeight: '700', color: isPaidActive ? '#10b981' : (hasExpiredPaidPlan ? '#ef4444' : '#0ea5e9'), display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <CheckCircle size={16} />
                        {isPaidActive ? 'Active' : (hasExpiredPaidPlan ? 'Expired' : 'Basic (Free Plan)')}
                    </div>
                </div>
                <div>
                    <div style={{ fontSize: '13px', color: '#64748b', marginBottom: '4px', textTransform: 'uppercase', letterSpacing: '0.5px', fontWeight: '600' }}>Renewal / Expiry</div>
                    <div style={{ fontSize: '16px', fontWeight: '700', color: '#0f172a' }}>
                        {isPaidActive && profileData?.premiumExpiresAt 
                            ? new Date(profileData.premiumExpiresAt).toLocaleDateString() 
                            : (hasExpiredPaidPlan && profileData?.premiumExpiresAt 
                                ? `Expired on ${new Date(profileData.premiumExpiresAt).toLocaleDateString()}` 
                                : 'Lifetime Free')}
                    </div>
                </div>
                <div>
                    <div style={{ fontSize: '13px', color: '#64748b', marginBottom: '4px', textTransform: 'uppercase', letterSpacing: '0.5px', fontWeight: '600' }}>Auto-Renew</div>
                    <div style={{ fontSize: '16px', fontWeight: '700', color: profileData?.premiumGrantType?.includes('Autopay') ? '#10b981' : (isPaidActive ? '#f59e0b' : '#64748b'), display: 'flex', alignItems: 'center', gap: '6px' }}>
                        {profileData?.premiumGrantType?.includes('Autopay') ? (
                          <>
                            <span style={{ fontSize: '16px' }}>🔄</span>
                            <span>Autopay Active</span>
                          </>
                        ) : isPaidActive ? (
                          <span>Manual / One-time</span>
                        ) : (
                          <span>Lifetime Free</span>
                        )}
                    </div>
                </div>
            </div>
            {isFromApp && (
                <div style={{ marginTop: '24px', borderTop: '1px solid #e2e8f0', paddingTop: '24px', display: 'flex', justifyContent: 'flex-start' }}>
                    <button onClick={handleReturnToApp} style={{ padding: '12px 24px', background: '#0f172a', color: 'white', border: 'none', borderRadius: '8px', fontWeight: '600', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '8px', boxShadow: '0 4px 6px -1px rgba(0,0,0,0.1)' }}>
                        <Smartphone size={18} />
                        Return to GetNotifye App
                    </button>
                </div>
            )}
        </div>
      )}

      {/* Customer QR Sticker Order Tracking Card */}
      <MyStickerOrderCard onEditAddress={() => setShowAddressModal(true)} />

      <div className="subscriptions-grid">
          
          {plans.map((plan) => {
              const isCurrent = isPaidActive && effectiveCurrentPlanId === plan.id;
              const isExpiredTarget = hasExpiredPaidPlan && matchedPaidPlan?.id === plan.id;
              const targetPlanName = new URLSearchParams(window.location.search).get('plan');
              const isTarget = targetPlanName && plan.name.toLowerCase() === targetPlanName.toLowerCase();
              const isBasic = plan.price === 0 || plan.name.toLowerCase() === 'basic';
              const currentPrice = isPaidActive ? (currentPlan?.price ?? 0) : 0;

              const isHigherPlan = plan.price > currentPrice;
              // If user is currently on an active paid plan, disable manually reverting to Basic
              const isBasicLocked = isPaidActive && isBasic;
              const isBtnDisabled = isCurrent || isProcessing || isBasicLocked;

              let buttonLabel = '';
              if (isProcessing && selectedPlan?.id === plan.id) {
                buttonLabel = 'Processing...';
              } else if (isCurrent) {
                buttonLabel = 'Current Plan';
              } else if (isExpiredTarget) {
                buttonLabel = `Renew ${plan.name}`;
              } else if (isBasic) {
                buttonLabel = 'Basic Plan';
              } else if (isHigherPlan) {
                buttonLabel = `Upgrade to ${plan.name}`;
              } else {
                buttonLabel = `Upgrade to ${plan.name}`;
              }

              let benefits = [];
              try { benefits = JSON.parse(plan.benefits || "[]"); } catch (e) {}
              if (plan.allowAudioCall && !benefits.includes('Audio Calling')) benefits.push('Audio Calling');
              if (plan.allowVideoCall && !benefits.includes('Video Calling')) benefits.push('Video Calling');
              if (plan.allowVoiceNotes && !benefits.includes('Voice Notes (Mic)')) benefits.push('Voice Notes (Mic)');
              if (plan.allowImageUpload && !benefits.includes('Image Upload')) benefits.push('Image Upload');
              if (plan.allowLocationShare && !benefits.includes('Location Sharing')) benefits.push('Location Sharing');

              return (
                  <div key={plan.id} style={{ 
                      background: 'white', 
                      padding: '40px 32px', 
                      borderRadius: '24px', 
                      border: isCurrent || isTarget ? '2px solid #0f172a' : '1px solid #e2e8f0',
                      boxShadow: isCurrent ? '0 20px 25px -5px rgba(0, 0, 0, 0.1), 0 8px 10px -6px rgba(0, 0, 0, 0.1)' : '0 4px 6px -1px rgba(0,0,0,0.05)', 
                      display: 'flex', 
                      flexDirection: 'column', 
                      position: 'relative',
                      transition: 'all 0.3s ease'
                  }}>
                      {(isCurrent || isTarget) && (
                            <div style={{ position: 'absolute', top: '-14px', left: '50%', transform: 'translateX(-50%)', background: isCurrent ? '#0f172a' : '#10b981', color: 'white', padding: '6px 16px', borderRadius: '100px', fontSize: '12px', fontWeight: 'bold', letterSpacing: '1px', textTransform: 'uppercase' }}>
                                {isCurrent ? 'Current Plan' : 'Selected Plan'}
                            </div>
                        )}
                        {false && (
                          <div style={{ position: 'absolute', top: '-14px', left: '50%', transform: 'translateX(-50%)', background: '#0f172a', color: 'white', padding: '6px 16px', borderRadius: '100px', fontSize: '12px', fontWeight: 'bold', letterSpacing: '1px', textTransform: 'uppercase' }}>
                              Current Plan
                          </div>
                      )}
                      
                      <h2 style={{ fontSize: '20px', color: '#64748b', fontWeight: '600', margin: '0 0 16px' }}>{plan.name}</h2>
                      <div style={{ fontSize: '48px', fontWeight: '800', color: '#0f172a', marginBottom: '8px', letterSpacing: '-2px', display: 'flex', alignItems: 'baseline' }}>
                          &#8377; {plan.price} <span style={{ fontSize: '16px', fontWeight: '500', color: '#64748b', letterSpacing: 'normal', marginLeft: '4px' }}>/mo</span>
                      </div>
                      
                      <p style={{ color: '#475569', fontSize: '15px', marginBottom: '20px', lineHeight: '1.5' }}>
                          Up to <strong>{plan.maxQrCodes}</strong> secure QR tags. Perfect for {plan.name.toLowerCase()} usage.
                      </p>

                      {plan.imageUrl && (
                          <div style={{ marginBottom: '20px', borderRadius: '16px', overflow: 'hidden', border: '1px solid #e2e8f0', background: '#f8fafc', padding: '12px', textAlign: 'center' }}>
                              <img 
                                  src={plan.imageUrl.startsWith('/') ? API_BASE.replace('/api', '') + plan.imageUrl : plan.imageUrl} 
                                  alt={`${plan.name} Sticker Kit`} 
                                  style={{ width: '100%', height: '180px', objectFit: 'contain', borderRadius: '10px' }} 
                              />
                              {plan.hasPhysicalSticker && (
                                <div style={{ marginTop: '8px', display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '12px', fontWeight: '700', color: '#4338ca', background: '#e0e7ff', padding: '4px 10px', borderRadius: '100px' }}>
                                    <Package size={14} /> Physical QR Sticker Included
                                </div>
                              )}
                          </div>
                      )}

                      {plan.hasPhysicalSticker && !plan.imageUrl && (
                          <div style={{ marginBottom: '16px', display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '12px', fontWeight: '700', color: '#4338ca', background: '#e0e7ff', padding: '6px 12px', borderRadius: '100px', alignSelf: 'flex-start' }}>
                              <Package size={14} /> Physical QR Sticker Included
                          </div>
                      )}

                      {plan.deliveryInfo && (
                          <div style={{ marginBottom: '24px', padding: '10px 14px', borderRadius: '12px', background: '#ecfdf5', border: '1px solid #a7f3d0', display: 'flex', alignItems: 'center', gap: '8px', color: '#065f46', fontSize: '13px', fontWeight: '600' }}>
                              <Truck size={16} color="#059669" style={{ flexShrink: 0 }} />
                              <span>{plan.deliveryInfo}</span>
                          </div>
                      )}

                      <button 
                          onClick={() => !isBtnDisabled && handleUpgradeClick(plan)}
                          disabled={isBtnDisabled}
                          style={{ 
                              padding: '16px', 
                              background: isBtnDisabled ? '#f1f5f9' : '#0f172a', 
                              color: isBtnDisabled ? '#94a3b8' : 'white', 
                              border: isBasicLocked ? '1px dashed #cbd5e1' : 'none', 
                              borderRadius: '12px', 
                              fontWeight: '600', 
                              fontSize: '15px',
                              width: '100%', 
                              cursor: isBtnDisabled ? 'not-allowed' : 'pointer',
                              marginBottom: '32px',
                              transition: 'all 0.2s ease',
                              boxShadow: isBtnDisabled ? 'none' : '0 4px 12px rgba(15, 23, 42, 0.15)',
                              opacity: isProcessing ? 0.7 : 1
                          }}
                          onMouseOver={(e) => { if (!isBtnDisabled) e.currentTarget.style.transform = 'translateY(-1px)'; }}
                          onMouseOut={(e) => { if (!isBtnDisabled) e.currentTarget.style.transform = 'translateY(0)'; }}
                      >
                          {buttonLabel}
                      </button>

                      <div style={{ fontSize: '13px', fontWeight: '700', color: '#0f172a', textTransform: 'uppercase', letterSpacing: '1px', marginBottom: '16px' }}>What's included</div>
                      
                      <ul style={{ listStyle: 'none', padding: 0, margin: 0, flex: 1, display: 'flex', flexDirection: 'column', gap: '16px' }}>
                          {benefits.map((b: string, i: number) => (
                              <li key={i} style={{ display: 'flex', gap: '12px', alignItems: 'flex-start', color: '#475569', fontSize: '15px', lineHeight: '1.5' }}>
                                  <div style={{ background: '#ecfdf5', borderRadius: '50%', padding: '4px', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, marginTop: '2px' }}>
                                      <Check color="#10b981" size={14} strokeWidth={3} />
                                  </div>
                                  {b}
                              </li>
                          ))}
                      </ul>
                  </div>
              );
          })}
      </div>

      {showPhoneVerification && (
          <div style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, background: 'rgba(15, 23, 42, 0.6)', backdropFilter: 'blur(4px)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 10000 }}>
              <div style={{ background: 'white', padding: '40px', borderRadius: '24px', width: '100%', maxWidth: '440px', boxShadow: '0 25px 50px -12px rgba(0,0,0,0.25)', animation: 'slideUp 0.3s cubic-bezier(0.16, 1, 0.3, 1)' }}>
                  <div style={{ textAlign: 'center', marginBottom: '32px' }}>
                      <div style={{ background: '#ecfdf5', display: 'inline-flex', padding: '12px', borderRadius: '50%', marginBottom: '16px' }}>
                          <CheckCircle color="#10b981" size={32} />
                      </div>
                      <h3 style={{ margin: '0 0 12px', fontSize: '24px', fontWeight: '700', color: '#0f172a', letterSpacing: '-0.5px' }}>Payment Successful!</h3>
                      <p style={{ color: '#64748b', fontSize: '15px', lineHeight: '1.5' }}>Please verify your phone number to activate your new subscription plan.</p>
                  </div>
                  
                  {otpError && <div style={{ background: '#fee2e2', color: '#ef4444', padding: '12px', borderRadius: '8px', fontSize: '14px', marginBottom: '16px' }}>{otpError}</div>}
                  {otpSuccess && <div style={{ background: '#dcfce7', color: '#22c55e', padding: '12px', borderRadius: '8px', fontSize: '14px', marginBottom: '16px' }}>{otpSuccess}</div>}

                  {!otpSent ? (
                      <form onSubmit={handleSendOtp} style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
                          <input type="tel" placeholder="Enter Phone Number (e.g., 9876543210)" value={verifyPhone} onChange={e => setVerifyPhone(e.target.value)} required style={{ padding: '16px', borderRadius: '12px', border: '1px solid #e2e8f0', fontSize: '16px', outline: 'none', transition: 'border-color 0.2s' }} onFocus={(e) => e.target.style.borderColor = '#0f172a'} onBlur={(e) => e.target.style.borderColor = '#e2e8f0'} />
                          <button type="submit" disabled={isProcessing || resendAttempts >= 3} style={{ padding: '16px', background: isProcessing || resendAttempts >= 3 ? '#94a3b8' : '#0f172a', color: 'white', border: 'none', borderRadius: '12px', fontWeight: '600', fontSize: '16px', cursor: isProcessing || resendAttempts >= 3 ? 'not-allowed' : 'pointer', boxShadow: '0 4px 12px rgba(15, 23, 42, 0.15)' }}>{isProcessing ? 'Sending...' : resendAttempts >= 3 ? 'Max Attempts Reached' : 'Send Code'}</button>
                      </form>
                  ) : (
                      <form onSubmit={handleVerifyOtp} style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
                          <input type="text" placeholder="0000" value={otp} onChange={e => setOtp(e.target.value)} maxLength={4} required style={{ padding: '16px', borderRadius: '12px', border: '1px solid #e2e8f0', textAlign: 'center', letterSpacing: '8px', fontSize: '24px', fontWeight: '600', outline: 'none' }} onFocus={(e) => e.target.style.borderColor = '#0f172a'} onBlur={(e) => e.target.style.borderColor = '#e2e8f0'} />
                          <button type="submit" disabled={isProcessing} style={{ padding: '16px', background: isProcessing ? '#94a3b8' : '#0f172a', color: 'white', border: 'none', borderRadius: '12px', fontWeight: '600', fontSize: '16px', cursor: isProcessing ? 'not-allowed' : 'pointer', boxShadow: '0 4px 12px rgba(15, 23, 42, 0.15)' }}>{isProcessing ? 'Verifying...' : 'Verify & Activate'}</button>
                          
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '8px' }}>
                              <button type="button" onClick={() => { setOtpSent(false); setOtpError(''); setOtpSuccess(''); }} style={{ background: 'transparent', border: 'none', color: '#64748b', fontWeight: '600', cursor: 'pointer', fontSize: '14px' }}>Change Number</button>
                              
                              {countdown > 0 ? (
                                  <span style={{ color: '#64748b', fontSize: '14px', fontWeight: '500' }}>Resend in {countdown}s</span>
                              ) : (
                                  <button type="button" onClick={handleSendOtp} disabled={resendAttempts >= 3 || isProcessing} style={{ background: 'transparent', border: 'none', color: resendAttempts >= 3 ? '#94a3b8' : '#3b82f6', fontWeight: '600', cursor: resendAttempts >= 3 ? 'not-allowed' : 'pointer', fontSize: '14px' }}>
                                      Resend Code
                                  </button>
                              )}
                          </div>
                      </form>
                  )}
              </div>
          </div>
      )}
      {showAddressModal && (
        <DeliveryAddressModal
          isOpen={showAddressModal}
          isMandatory={true}
          initialData={profileData}
          onSuccess={() => {
            setShowAddressModal(false);
            if (onSubscriptionUpdate) {
              onSubscriptionUpdate();
            }
            window.location.reload();
          }}
        />
      )}
    </>
  );
}
