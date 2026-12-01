import { Platform, Alert } from 'react-native';
import {
  initConnection,
  endConnection,
  fetchProducts,
  requestPurchase,
  finishTransaction,
  purchaseUpdatedListener,
  purchaseErrorListener,
  type Purchase,
  ErrorCode,
} from 'expo-iap';
import api from './api';

type SubscriptionHandle = { remove: () => void };

let isConnected = false;
let purchaseUpdateSub: SubscriptionHandle | null = null;
let purchaseErrorSub: SubscriptionHandle | null = null;
let currentPendingPlan: any = null;
let onPurchaseSuccessCallback: (() => void) | null = null;
let onPurchaseErrorCallback: ((err: string) => void) | null = null;

/**
 * Returns a standardized Google Play Product/Subscription SKU for a plan.
 * Strictly conforms to Google Play's 40-character limit (lowercase alphanumeric + underscores).
 * e.g. "GetNotifye - Golden Plan" + "monthly" -> "getnotifye_golden_plan_monthly"
 */
export function getGooglePlaySkuForPlan(plan: { id: string | number; name: string; billingPeriod?: string }): string {
  const cleanName = (plan.name || 'pro')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^getnotifye_+/i, '')
    .replace(/^_|_$/g, '') || 'pro';
  const period =
    plan.billingPeriod === 'yearly'
      ? 'yearly'
      : plan.billingPeriod === '3_days'
      ? '3days'
      : plan.billingPeriod === 'weekly'
      ? 'weekly'
      : 'monthly';
  const prefix = 'getnotifye_';
  const suffix = `_${period}`;
  const maxNameLen = 40 - prefix.length - suffix.length;
  return `${prefix}${cleanName.slice(0, maxNameLen).replace(/_+$/, '')}${suffix}`;
}

/**
 * Initialize connection with Google Play Billing Client.
 */
export async function setupGooglePlayBilling(
  onSuccess?: () => void,
  onError?: (err: string) => void
): Promise<boolean> {
  if (Platform.OS !== 'android') {
    return false;
  }

  if (onSuccess !== undefined) onPurchaseSuccessCallback = onSuccess;
  if (onError !== undefined) onPurchaseErrorCallback = onError;

  try {
    if (!isConnected) {
      await initConnection();
      isConnected = true;
      console.log('[IAP] Connected to Google Play Billing Client successfully');
    }

    // Attach purchase listeners if not already attached
    if (!purchaseUpdateSub) {
      purchaseUpdateSub = purchaseUpdatedListener(async (purchase: Purchase) => {
        console.log('[IAP] Purchase updated listener received:', purchase.productId);
        try {
          const targetPlan = currentPendingPlan;
          const purchaseToken = (purchase as any).purchaseToken || '';
          const storeTransactionId =
            purchase.id || purchaseToken || `gp_${Date.now()}`;

          // Send verification to backend (includes productId fallback for deferred purchases after restart)
          await api.post('/subscriptions/in-app-purchase', {
            planId: targetPlan?.id,
            productId: purchase.productId,
            purchaseToken,
            storeTransactionId,
            storePlatform: 'GOOGLE_PLAY',
            purchaseData: {
              productId: purchase.productId,
              purchaseToken,
              packageName: (purchase as any).packageNameAndroid,
            },
          });

          // Acknowledge / finish the transaction with Google Play
          const isOneTimeProduct = targetPlan?.billingPeriod === '3_days';
          await finishTransaction({ purchase, isConsumable: isOneTimeProduct });
          console.log('[IAP] Transaction finished and verified on backend');

          if (onPurchaseSuccessCallback) {
            onPurchaseSuccessCallback();
          }
        } catch (verifErr: any) {
          console.error('[IAP] Error verifying Google Play purchase on backend:', verifErr);
          if (onPurchaseErrorCallback) {
            onPurchaseErrorCallback(verifErr?.response?.data?.error || 'Activation failed');
          }
          Alert.alert(
            'Activation Pending',
            'Your purchase was completed on Google Play, but we encountered an issue syncing it to your account. Please tap Refresh or contact support with transaction ID: ' +
              (purchase.id || 'N/A')
          );
        } finally {
          currentPendingPlan = null;
        }
      });
    }

    if (!purchaseErrorSub) {
      purchaseErrorSub = purchaseErrorListener((error: any) => {
        console.warn('[IAP] Purchase error listener:', error.message, error.code);
        currentPendingPlan = null;
        const isCancelled = error.code === ErrorCode.UserCancelled || (error.code as string) === 'E_USER_CANCELLED';
        if (onPurchaseErrorCallback) {
          onPurchaseErrorCallback(isCancelled ? 'cancelled' : (error.message || 'Payment unavailable.'));
        }
      });
    }

    return true;
  } catch (err: any) {
    console.warn('[IAP] Failed to initialize Google Play Billing:', err?.message || err);
    isConnected = false;
    return false;
  }
}

/**
 * Initiates the Google Play In-App Subscription flow.
 */
export async function purchaseViaGooglePlay(
  plan: any,
  callbacks?: {
    onSuccess?: () => void;
    onError?: (err: string) => void;
  }
): Promise<void> {
  if (Platform.OS !== 'android') {
    Alert.alert('Unsupported', 'Google Play In-App Billing is only available on Android devices.');
    return;
  }

  currentPendingPlan = plan;
  if (callbacks?.onSuccess) onPurchaseSuccessCallback = callbacks.onSuccess;
  if (callbacks?.onError) onPurchaseErrorCallback = callbacks.onError;

  const sku = getGooglePlaySkuForPlan(plan);
  console.log('[IAP] Initiating Google Play purchase for plan:', plan.name, 'with SKU:', sku);

  try {
    const ready = await setupGooglePlayBilling(callbacks?.onSuccess, callbacks?.onError);
    if (!ready) {
      throw new Error('Google Play Billing service is currently unavailable on this device.');
    }

    const isOneTimeProduct = plan?.billingPeriod === '3_days';

    if (isOneTimeProduct) {
      try {
        await fetchProducts({ skus: [sku], type: 'in-app' });
      } catch (queryErr) {
        console.log('[IAP] Query in-app product notice (continuing with SKU dispatch):', queryErr);
      }

      await requestPurchase({
        type: 'in-app',
        request: {
          google: {
            skus: [sku],
          },
        },
      });
    } else {
      // Attempt to query the subscription details from Google Play
      let offerToken: string | undefined;
      try {
        const available = await fetchProducts({ skus: [sku], type: 'subs' });
        if (available && available.length > 0) {
          const product = available[0] as any;
          const v6Offers = product.subscriptionOffers || [];
          const legacyOffers = product.subscriptionOfferDetailsAndroid || [];
          if (v6Offers.length > 0) {
            offerToken = v6Offers[0].offerTokenAndroid || v6Offers[0].offerToken;
          } else if (legacyOffers.length > 0) {
            offerToken = legacyOffers[0].offerToken;
          }
        }
      } catch (queryErr) {
        console.log('[IAP] Query products notice (continuing with SKU dispatch):', queryErr);
      }

      // Launch official Google Play bottom sheet
      await requestPurchase({
        type: 'subs',
        request: {
          google: {
            skus: [sku],
            subscriptionOffers: offerToken ? [{ sku, offerToken }] : undefined,
          },
        },
      });
    }
  } catch (err: any) {
    console.error('[IAP] Request purchase error:', err);
    currentPendingPlan = null;
    const msg =
      err?.message ||
      'Unable to connect to Google Play Billing. Please ensure Google Play Store is up to date.';
    Alert.alert('Google Play Billing', msg);
    if (callbacks?.onError) {
      callbacks.onError(msg);
    }
  }
}

/**
 * Disconnect Google Play listeners on screen unmount.
 */
export function cleanupGooglePlayBilling(): void {
  try {
    if (purchaseUpdateSub) {
      purchaseUpdateSub.remove();
      purchaseUpdateSub = null;
    }
    if (purchaseErrorSub) {
      purchaseErrorSub.remove();
      purchaseErrorSub = null;
    }
    onPurchaseSuccessCallback = null;
    onPurchaseErrorCallback = null;
    currentPendingPlan = null;
    if (isConnected) {
      endConnection().catch(() => {});
      isConnected = false;
    }
  } catch (e) {
    console.warn('[IAP] Error during cleanup:', e);
  }
}
