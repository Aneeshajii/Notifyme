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
  type PurchaseError,
  type EventSubscription,
  ErrorCode,
} from 'react-native-iap';
import api from './api';

let isConnected = false;
let purchaseUpdateSub: EventSubscription | null = null;
let purchaseErrorSub: EventSubscription | null = null;
let currentPendingPlan: any = null;
let onPurchaseSuccessCallback: (() => void) | null = null;
let onPurchaseErrorCallback: ((err: string) => void) | null = null;

/**
 * Returns a standardized Google Play Subscription SKU for a plan.
 * e.g. "Individual" + "monthly" -> "getnotifye_individual_monthly"
 */
export function getGooglePlaySkuForPlan(plan: { id: string | number; name: string; billingPeriod?: string }): string {
  const cleanName = (plan.name || 'pro')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '');
  const period =
    plan.billingPeriod === 'yearly'
      ? 'yearly'
      : plan.billingPeriod === '3_days'
      ? '3days'
      : plan.billingPeriod === 'weekly'
      ? 'weekly'
      : 'monthly';
  return `getnotifye_${cleanName}_${period}`;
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

  onPurchaseSuccessCallback = onSuccess || null;
  onPurchaseErrorCallback = onError || null;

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
          const storeTransactionId =
            purchase.id || (purchase as any).purchaseToken || `gp_${Date.now()}`;

          // Send verification to backend
          await api.post('/subscriptions/in-app-purchase', {
            planId: targetPlan?.id,
            storeTransactionId,
            storePlatform: 'Google Play',
            purchaseData: {
              productId: purchase.productId,
              purchaseToken: (purchase as any).purchaseToken,
              packageName: (purchase as any).packageNameAndroid,
            },
          });

          // Acknowledge / finish the transaction with Google Play
          await finishTransaction({ purchase, isConsumable: false });
          console.log('[IAP] Transaction finished and verified on backend');

          if (onPurchaseSuccessCallback) {
            onPurchaseSuccessCallback();
          }
        } catch (verifErr: any) {
          console.error('[IAP] Error verifying Google Play purchase on backend:', verifErr);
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
      purchaseErrorSub = purchaseErrorListener((error: PurchaseError) => {
        console.warn('[IAP] Purchase error listener:', error.message, error.code);
        currentPendingPlan = null;
        if (error.code !== ErrorCode.UserCancelled && (error.code as string) !== 'E_USER_CANCELLED') {
          const errorMsg = error.message || 'Payment cancelled or unavailable.';
          if (onPurchaseErrorCallback) {
            onPurchaseErrorCallback(errorMsg);
          }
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

    // Attempt to query the product details from Google Play
    let offerToken: string | undefined;
    try {
      const available = await fetchProducts({ skus: [sku], type: 'subs' });
      if (available && available.length > 0) {
        const product = available[0] as any;
        const offers = product.subscriptionOfferDetailsAndroid || [];
        if (offers.length > 0) {
          offerToken = offers[0].offerToken;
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
