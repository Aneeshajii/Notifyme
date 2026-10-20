import React, { useState } from 'react';
import axios from 'axios';

interface RazorpayCheckoutButtonProps {
  amount: number; // in paise (e.g. 100 for ₹1, 1200 for ₹12) or rupees if isRupees is true
  isRupees?: boolean;
  currency?: string;
  receipt?: string;
  planId?: string;
  name?: string;
  description?: string;
  buttonText?: string;
  className?: string;
  style?: React.CSSProperties;
  disabled?: boolean;
  prefill?: {
    name?: string;
    email?: string;
    contact?: string;
  };
  onSuccess?: (result: {
    razorpay_payment_id: string;
    razorpay_order_id: string;
    razorpay_signature: string;
    verificationResult: any;
  }) => void;
  onFailure?: (error: any) => void;
  onDismiss?: () => void;
}

const API_BASE = import.meta.env.VITE_API_URL || 'https://notifyme-api-px9n.onrender.com/api';
const RAZORPAY_KEY = import.meta.env.VITE_RAZORPAY_KEY_ID || 'rzp_live_TqH9sW94JjVoux';

export const RazorpayCheckoutButton: React.FC<RazorpayCheckoutButtonProps> = ({
  amount,
  isRupees = false,
  currency = 'INR',
  receipt,
  planId,
  name = 'GetNotifye',
  description = 'Payment Checkout',
  buttonText = 'Pay Now',
  className = '',
  style = {},
  disabled = false,
  prefill,
  onSuccess,
  onFailure,
  onDismiss,
}) => {
  const [loading, setLoading] = useState(false);

  const handleCheckout = async () => {
    // Check if Razorpay SDK script is loaded
    if (typeof (window as any).Razorpay === 'undefined') {
      alert('Razorpay checkout SDK is not loaded. Please check your internet connection.');
      return;
    }

    setLoading(true);

    try {
      // 1. Calculate amount in paise (minimum 100 paise)
      const amountInPaise = isRupees ? Math.round(amount * 100) : Math.round(amount);
      if (amountInPaise < 100) {
        alert('Minimum payment amount is 100 paise (₹1).');
        setLoading(false);
        return;
      }

      const token = localStorage.getItem('userToken');
      const headers = token ? { Authorization: `Bearer ${token}` } : {};

      // 2. Create Order on Backend (POST /api/create-order)
      const createOrderRes = await axios.post(
        `${API_BASE}/create-order`,
        {
          amount: amountInPaise,
          currency: currency.toUpperCase(),
          receipt: receipt || `rcpt_${Date.now()}`,
          planId: planId || undefined,
        },
        { headers }
      );

      const orderData = createOrderRes.data;
      const orderId = orderData.order_id || orderData.orderId;

      if (!orderId) {
        throw new Error('Failed to retrieve order ID from payment server');
      }

      // 3. Open Razorpay Modal
      const options = {
        key: RAZORPAY_KEY || orderData.key,
        amount: orderData.amount || amountInPaise,
        currency: orderData.currency || currency.toUpperCase(),
        name: name,
        description: description,
        order_id: orderId,
        handler: async function (response: {
          razorpay_payment_id: string;
          razorpay_order_id: string;
          razorpay_signature: string;
        }) {
          try {
            // 4. Verify Payment Signature on Backend (POST /api/verify-payment)
            const verifyRes = await axios.post(
              `${API_BASE}/verify-payment`,
              {
                razorpay_order_id: response.razorpay_order_id,
                razorpay_payment_id: response.razorpay_payment_id,
                razorpay_signature: response.razorpay_signature,
              },
              { headers }
            );

            setLoading(false);

            if (verifyRes.data?.success || verifyRes.status === 200) {
              if (onSuccess) {
                onSuccess({
                  ...response,
                  verificationResult: verifyRes.data,
                });
              } else {
                alert('Payment verified and completed successfully!');
              }
            } else {
              throw new Error(verifyRes.data?.message || 'Payment signature verification failed.');
            }
          } catch (verifyErr: any) {
            setLoading(false);
            const errorMsg =
              verifyErr.response?.data?.error ||
              verifyErr.response?.data?.message ||
              verifyErr.message ||
              'Payment verification failed';
            alert(`Payment verification failed: ${errorMsg}`);
            if (onFailure) onFailure(verifyErr);
          }
        },
        prefill: {
          name: prefill?.name || '',
          email: prefill?.email || '',
          contact: prefill?.contact || '',
        },
        theme: {
          color: '#0f172a',
        },
        modal: {
          ondismiss: function () {
            setLoading(false);
            console.log('Razorpay modal dismissed by user');
            if (onDismiss) onDismiss();
          },
        },
      };

      const rzpInstance = new (window as any).Razorpay(options);

      rzpInstance.on('payment.failed', function (failResponse: any) {
        setLoading(false);
        const failMsg =
          failResponse.error?.description ||
          failResponse.error?.reason ||
          'Payment process encountered an error.';
        alert(`Payment Failed: ${failMsg}`);
        if (onFailure) onFailure(failResponse);
      });

      rzpInstance.open();
    } catch (err: any) {
      setLoading(false);
      const errMsg =
        err.response?.data?.error || err.message || 'Error initializing payment checkout.';
      alert(`Checkout Error: ${errMsg}`);
      if (onFailure) onFailure(err);
    }
  };

  return (
    <button
      type="button"
      onClick={handleCheckout}
      disabled={disabled || loading}
      className={`razorpay-checkout-btn ${className}`}
      style={{
        padding: '12px 24px',
        backgroundColor: '#0f172a',
        color: '#ffffff',
        border: 'none',
        borderRadius: '10px',
        fontWeight: '600',
        fontSize: '15px',
        cursor: disabled || loading ? 'not-allowed' : 'pointer',
        opacity: disabled || loading ? 0.7 : 1,
        transition: 'all 0.2s ease',
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        gap: '8px',
        ...style,
      }}
    >
      {loading ? 'Processing...' : buttonText}
    </button>
  );
};

export default RazorpayCheckoutButton;
