import React, { useState, useRef } from 'react';
import {
  Modal,
  View,
  Text,
  StyleSheet,
  ActivityIndicator,
  Linking,
  Platform,
  Alert,
} from 'react-native';
import { WebView } from 'react-native-webview';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { ApplePressable } from './AppleMotion';
import api from '../services/api';
import { THEME } from '../constants/theme';

export interface RazorpayOrderInfo {
  orderId: string;
  subscriptionId?: string | null;
  isSubscription?: boolean;
  amount: number; // in paise or rupees
  key: string;
  currency?: string;
}

export interface RazorpayModalProps {
  visible: boolean;
  orderInfo: RazorpayOrderInfo | null;
  planName: string;
  planPrice: number;
  user: {
    name?: string;
    email?: string;
    phone?: string;
  } | null;
  onSuccess: () => void;
  onDismiss: () => void;
}

export const RazorpayModal: React.FC<RazorpayModalProps> = ({
  visible,
  orderInfo,
  planName,
  planPrice,
  user,
  onSuccess,
  onDismiss,
}) => {
  const [isVerifying, setIsVerifying] = useState(false);
  const [webViewLoading, setWebViewLoading] = useState(true);
  const webViewRef = useRef<WebView>(null);

  if (!visible || !orderInfo) {
    return null;
  }

  const { orderId, key, currency = 'INR' } = orderInfo;
  const isSub = Boolean(orderInfo.isSubscription || orderInfo.subscriptionId || (orderId && orderId.startsWith('sub_')));
  const subId = orderInfo.subscriptionId || (orderId && orderId.startsWith('sub_') ? orderId : null);
  // Ensure amount is in paise (e.g. ₹9 = 900 paise)
  const amountInPaise = orderInfo.amount < 100 ? Math.round(planPrice * 100) : orderInfo.amount;

  const prefillName = user?.name || 'Customer';
  const prefillEmail = user?.email || '';
  const prefillContact = user?.phone || '';
  const safeJsLiteral = (val: unknown) =>
    JSON.stringify(val ?? '')
      .replace(/</g, '\\u003c')
      .replace(/>/g, '\\u003e')
      .replace(/&/g, '\\u0026')
      .replace(/\u2028/g, '\\u2028')
      .replace(/\u2029/g, '\\u2029');

  // Generate checkout HTML loaded directly in WebView
  const checkoutHtml = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no">
  <title>GetNotifye Checkout</title>
  <style>
    * { box-sizing: border-box; }
    body, html {
      margin: 0;
      padding: 0;
      width: 100%;
      height: 100%;
      background-color: #0f172a;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      color: #ffffff;
      overflow: hidden;
    }
    .loading-container {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 14px;
    }
    .spinner {
      width: 44px;
      height: 44px;
      border: 3.5px solid rgba(255, 255, 255, 0.15);
      border-top-color: #38bdf8;
      border-radius: 50%;
      animation: spin 0.75s linear infinite;
    }
    @keyframes spin {
      to { transform: rotate(360deg); }
    }
    .status-text {
      font-size: 14px;
      font-weight: 500;
      color: #94a3b8;
      letter-spacing: 0.2px;
    }
    .brand-title {
      font-size: 16px;
      font-weight: 700;
      color: #f8fafc;
    }
  </style>
  <script src="https://checkout.razorpay.com/v1/checkout.js"></script>
</head>
<body>
  <div class="loading-container" id="statusBox">
    <div class="spinner"></div>
    <div class="brand-title">GetNotifye Secure Payment</div>
    <div class="status-text" id="statusMessage">Connecting to Razorpay Gateway...</div>
  </div>

  <script>
    function postBack(type, payload) {
      if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
        window.ReactNativeWebView.postMessage(JSON.stringify({ type: type, payload: payload }));
      }
    }

    window.onload = function() {
      try {
        if (typeof Razorpay === 'undefined') {
          postBack('ERROR', { message: 'Razorpay SDK failed to load. Please verify your internet connection.' });
          return;
        }

        var isSub = ${safeJsLiteral(isSub)};
        var subId = ${safeJsLiteral(subId)};

        var options = {
          key: ${safeJsLiteral(key)},
          name: "GetNotifye",
          description: ${safeJsLiteral(planName + (isSub ? ' Autopay Subscription' : ' Subscription'))},
          prefill: {
            name: ${safeJsLiteral(prefillName)},
            email: ${safeJsLiteral(prefillEmail)},
            contact: ${safeJsLiteral(prefillContact)}
          },
          theme: {
            color: "#0f172a"
          },
          modal: {
            ondismiss: function() {
              postBack('DISMISSED', {});
            },
            backdropclose: false,
            escape: false
          },
          handler: function(response) {
            document.getElementById('statusMessage').innerText = 'Payment received. Finalizing with server...';
            postBack('SUCCESS', {
              razorpay_payment_id: response.razorpay_payment_id,
              razorpay_order_id: response.razorpay_order_id || (isSub ? subId : ''),
              razorpay_subscription_id: response.razorpay_subscription_id || (isSub ? subId : ''),
              razorpay_signature: response.razorpay_signature
            });
          }
        };

        if (isSub && subId) {
          options.subscription_id = subId;
        } else {
          options.order_id = ${safeJsLiteral(orderId)};
          options.amount = ${Number.isFinite(amountInPaise) ? Math.max(0, Math.round(amountInPaise)) : 0};
          options.currency = ${safeJsLiteral(currency)};
        }

        var rzpInstance = new Razorpay(options);

        rzpInstance.on('payment.failed', function(resp) {
          postBack('FAILED', resp.error || { description: 'Payment unsuccessful' });
        });

        rzpInstance.open();
      } catch (err) {
        postBack('ERROR', { message: err.message || 'Razorpay initialisation error' });
      }
    };
  </script>
</body>
</html>
`;

  const handleMessage = async (event: any) => {
    try {
      const data = JSON.parse(event.nativeEvent.data);
      const { type, payload } = data;

      if (type === 'SUCCESS') {
        setIsVerifying(true);
        try {
          // Call backend verification
          const verifyRes = await api.post('/verify-payment', {
            razorpay_order_id: payload.razorpay_order_id,
            razorpay_subscription_id: payload.razorpay_subscription_id,
            razorpay_payment_id: payload.razorpay_payment_id,
            razorpay_signature: payload.razorpay_signature,
          });

          setIsVerifying(false);
          const isAutopay = Boolean(payload.razorpay_subscription_id || verifyRes.data?.isAutopay);
          Alert.alert(
            'Payment Successful! 🎉',
            verifyRes.data?.message || (isAutopay
              ? `Your ${planName} autopay subscription is active! Your plan will renew automatically so your windshield tag never expires.`
              : `Your ${planName} subscription is now active! All vehicle safety features are unlocked.`),
            [{ text: 'Continue', onPress: onSuccess }]
          );
        } catch (verifyErr: any) {
          setIsVerifying(false);
          console.error('Payment verification failed:', verifyErr);
          Alert.alert(
            'Verification Pending',
            'Your payment was received by Razorpay and your subscription status is being synced. Please refresh your screen in a few moments.',
            [{ text: 'OK', onPress: onSuccess }]
          );
        }
      } else if (type === 'DISMISSED') {
        onDismiss();
      } else if (type === 'FAILED') {
        Alert.alert(
          'Payment Unsuccessful',
          payload?.description || 'Your payment was not completed. No charges were deducted.',
          [{ text: 'OK', onPress: onDismiss }]
        );
      } else if (type === 'ERROR') {
        Alert.alert(
          'Checkout Error',
          payload?.message || 'Unable to load payment portal.',
          [{ text: 'OK', onPress: onDismiss }]
        );
      }
    } catch (e) {
      console.warn('Unhandled webview message:', e);
    }
  };

  const ALLOWED_UPI_SCHEMES = ['upi://', 'tez://', 'phonepe://', 'paytmmp://', 'gpay://', 'bhim://', 'intent://'];

  const handleShouldStartLoad = (request: any) => {
    const { url } = request;
    if (!url || typeof url !== 'string') return false;

    // Allow strictly HTTPS checkout/3DS pages and initial about:blank document inside WebView
    if (url.startsWith('https://') || url === 'about:blank') {
      return true;
    }

    // Explicitly block insecure HTTP, data:, javascript:, and file: URLs
    if (/^(http|data|javascript|file):/i.test(url)) {
      return false;
    }

    // Allow only known UPI/payment app deep links
    const lowerUrl = url.toLowerCase();
    if (!ALLOWED_UPI_SCHEMES.some((scheme) => lowerUrl.startsWith(scheme))) {
      return false;
    }

    Linking.canOpenURL(url)
      .then((supported) => {
        if (supported) {
          Linking.openURL(url);
        } else if (lowerUrl.startsWith('intent://')) {
          const fallback = url.match(/browser_fallback_url=([^;&]+)/);
          if (fallback && fallback[1]) {
            const decodedFallback = decodeURIComponent(fallback[1]);
            if (decodedFallback.startsWith('https://')) {
              Linking.openURL(decodedFallback);
            }
          }
        }
      })
      .catch((err) => {
        if (__DEV__) console.warn('Error launching payment app deep link:', err);
      });

    return false;
  };

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onDismiss}
    >
      <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
        {/* Header Bar */}
        <View style={styles.header}>
          <View style={styles.headerBrand}>
            <View style={styles.shieldBadge}>
              <Ionicons name="shield-checkmark" size={16} color={THEME.gold} />
            </View>
            <View>
              <Text style={styles.headerTitle}>Razorpay Secure Checkout</Text>
              <Text style={styles.headerSubtitle}>
                {planName} • ₹{planPrice}/mo
              </Text>
            </View>
          </View>
          <ApplePressable
            onPress={onDismiss}
            style={styles.closeBtn}
            disabled={isVerifying}
            activeScale={0.9}
          >
            <Ionicons name="close" size={20} color={THEME.gold} />
          </ApplePressable>
        </View>

        {/* Verification Overlay */}
        {isVerifying ? (
          <View style={styles.verificationBox}>
            <ActivityIndicator size="large" color={THEME.gold} />
            <Text style={styles.verifyingTitle}>Verifying Payment...</Text>
            <Text style={styles.verifyingSubtitle}>
              Confirming transaction with bank and activating your plan.
            </Text>
          </View>
        ) : (
          <View style={styles.webViewWrapper}>
            {webViewLoading && (
              <View style={styles.loaderOverlay}>
                <ActivityIndicator size="large" color={THEME.gold} />
                <Text style={styles.loaderText}>Loading payment options...</Text>
              </View>
            )}
            <WebView
              ref={webViewRef}
              originWhitelist={['https://*', 'about:blank', 'upi://*', 'tez://*', 'phonepe://*', 'paytmmp://*', 'gpay://*', 'bhim://*', 'intent://*']}
              source={{ html: checkoutHtml, baseUrl: 'https://checkout.razorpay.com' }}
              onMessage={handleMessage}
              onShouldStartLoadWithRequest={handleShouldStartLoad}
              onLoadEnd={() => setWebViewLoading(false)}
              javaScriptEnabled={true}
              domStorageEnabled={true}
              mixedContentMode="never"
              allowsInlineMediaPlayback={true}
              style={styles.webView}
            />
          </View>
        )}
      </SafeAreaView>
    </Modal>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: THEME.bg,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 14,
    backgroundColor: THEME.surface,
    borderBottomWidth: 1,
    borderBottomColor: THEME.goldBorder,
  },
  headerBrand: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  shieldBadge: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: THEME.goldTint,
    borderWidth: 1,
    borderColor: THEME.goldBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: {
    fontFamily: THEME.serifFont,
    fontSize: 16,
    fontWeight: '700',
    color: THEME.textPrimary,
  },
  headerSubtitle: {
    fontSize: 12,
    fontWeight: '500',
    color: THEME.goldDark,
    marginTop: 1,
  },
  closeBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: THEME.surfaceElevated,
    borderWidth: 1,
    borderColor: THEME.goldBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },
  webViewWrapper: {
    flex: 1,
    position: 'relative',
    backgroundColor: THEME.bg,
  },
  webView: {
    flex: 1,
    backgroundColor: THEME.bg,
  },
  loaderOverlay: {
    ...(StyleSheet.absoluteFill as any),
    backgroundColor: THEME.bg,
    justifyContent: 'center',
    alignItems: 'center',
    zIndex: 10,
    gap: 12,
  },
  loaderText: {
    color: THEME.textSecondary,
    fontSize: 14,
    fontWeight: '500',
  },
  verificationBox: {
    flex: 1,
    backgroundColor: THEME.bg,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
    gap: 12,
  },
  verifyingTitle: {
    fontFamily: THEME.serifFont,
    fontSize: 20,
    fontWeight: '700',
    color: THEME.textPrimary,
    marginTop: 8,
  },
  verifyingSubtitle: {
    fontSize: 14,
    color: THEME.textSecondary,
    textAlign: 'center',
    maxWidth: 280,
  },
});
