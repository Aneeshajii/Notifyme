const axios = require('axios');
const fs = require('fs');
const { GoogleAuth } = require('google-auth-library');

const DEFAULT_ANDROID_PACKAGE = process.env.GOOGLE_PLAY_PACKAGE_NAME || 'com.getnotifye.app';
const DEFAULT_IOS_BUNDLE = process.env.APPLE_BUNDLE_ID || 'com.getnotifye.app';

let cachedGoogleAuth = null;

function createHttpError(status, message) {
  const err = new Error(message);
  err.statusCode = status;
  return err;
}

function getGoogleAuthClient() {
  if (cachedGoogleAuth) return cachedGoogleAuth;

  const rawJson = (process.env.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON || '').trim();
  const keyFile = (process.env.GOOGLE_PLAY_SERVICE_ACCOUNT_PATH || '').trim();

  if (rawJson) {
    let credentials;
    try {
      const decoded = rawJson.startsWith('{')
        ? rawJson
        : Buffer.from(rawJson, 'base64').toString('utf8');
      credentials = JSON.parse(decoded);
    } catch {
      throw createHttpError(503, 'Invalid GOOGLE_PLAY_SERVICE_ACCOUNT_JSON configuration on server.');
    }
    cachedGoogleAuth = new GoogleAuth({
      credentials,
      scopes: ['https://www.googleapis.com/auth/androidpublisher'],
    });
    return cachedGoogleAuth;
  }

  if (keyFile && fs.existsSync(keyFile)) {
    cachedGoogleAuth = new GoogleAuth({
      keyFile,
      scopes: ['https://www.googleapis.com/auth/androidpublisher'],
    });
    return cachedGoogleAuth;
  }

  throw createHttpError(
    503,
    'Google Play server-side receipt verification is not configured. Set GOOGLE_PLAY_SERVICE_ACCOUNT_JSON on the server.'
  );
}

/**
 * Verifies a Google Play purchase token authoritatively via Google Play Developer API v3.
 * Fails closed whenever credentials are missing or Google Play reports an invalid/inactive purchase.
 */
async function verifyGooglePlayPurchase({ purchaseToken, productId, isOneTimeProduct }) {
  if (!purchaseToken || typeof purchaseToken !== 'string' || !purchaseToken.trim()) {
    throw createHttpError(400, 'Valid Google Play purchaseToken is required.');
  }

  // Always use server-configured package name (never trust client-supplied packageName)
  const pkg = (process.env.GOOGLE_PLAY_PACKAGE_NAME || DEFAULT_ANDROID_PACKAGE).trim();
  const auth = getGoogleAuthClient();
  const client = await auth.getClient();
  const tokenResp = await client.getAccessToken();
  const accessToken = typeof tokenResp === 'string' ? tokenResp : tokenResp?.token;

  if (!accessToken) {
    throw createHttpError(503, 'Unable to obtain Google Play Developer API access token.');
  }

  const headers = { Authorization: `Bearer ${accessToken}` };

  if (isOneTimeProduct) {
    if (!productId) {
      throw createHttpError(400, 'productId is required to verify a one-time Google Play product.');
    }
    const url = `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${encodeURIComponent(pkg)}/purchases/products/${encodeURIComponent(productId)}/tokens/${encodeURIComponent(purchaseToken.trim())}`;
    let data;
    try {
      const resp = await axios.get(url, { headers, timeout: 10000 });
      data = resp.data;
    } catch (err) {
      const status = err.response?.status;
      throw createHttpError(
        status === 400 || status === 404 ? 403 : 502,
        'Google Play rejected the one-time purchase token verification.'
      );
    }

    // purchaseState: 0 = Purchased, 1 = Canceled, 2 = Pending
    if (data?.purchaseState !== 0) {
      throw createHttpError(403, 'Google Play purchase is not in a completed/purchased state.');
    }

    return {
      verified: true,
      orderId: data.orderId || null,
      productId,
      expiryTime: null,
    };
  }

  // Subscription verification using Google Play Subscriptions v2 API
  const subV2Url = `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${encodeURIComponent(pkg)}/purchases/subscriptionsv2/tokens/${encodeURIComponent(purchaseToken.trim())}`;
  let subData;
  try {
    const resp = await axios.get(subV2Url, { headers, timeout: 10000 });
    subData = resp.data;
  } catch (err) {
    const status = err.response?.status;
    throw createHttpError(
      status === 400 || status === 404 ? 403 : 502,
      'Google Play rejected the subscription purchase token verification.'
    );
  }

  const validStates = new Set([
    'SUBSCRIPTION_STATE_ACTIVE',
    'SUBSCRIPTION_STATE_IN_GRACE_PERIOD',
  ]);
  if (!validStates.has(subData?.subscriptionState)) {
    throw createHttpError(
      403,
      `Google Play subscription is not active (state: ${subData?.subscriptionState || 'UNKNOWN'}).`
    );
  }

  const lineItems = Array.isArray(subData?.lineItems) ? subData.lineItems : [];
  const matchedItem = productId
    ? lineItems.find((li) => li.productId === productId)
    : lineItems[0];

  if (!matchedItem) {
    throw createHttpError(403, 'Google Play subscription token does not match the requested product.');
  }

  const expiryTime = matchedItem.expiryTime ? new Date(matchedItem.expiryTime) : null;
  if (expiryTime && expiryTime.getTime() < Date.now()) {
    throw createHttpError(403, 'Google Play subscription has already expired.');
  }

  return {
    verified: true,
    orderId: subData.latestOrderId || null,
    productId: matchedItem.productId,
    expiryTime,
  };
}

/**
 * Verifies an Apple App Store receipt authoritatively with Apple's verifyReceipt endpoint.
 * Fails closed whenever APPLE_SHARED_SECRET or receiptData is missing or invalid.
 */
async function verifyApplePurchase({ receiptData, productId, storeTransactionId }) {
  const sharedSecret = (process.env.APPLE_SHARED_SECRET || '').trim();
  if (!sharedSecret) {
    throw createHttpError(
      503,
      'Apple StoreKit server-side receipt verification is not configured. Set APPLE_SHARED_SECRET on the server.'
    );
  }
  if (!receiptData || typeof receiptData !== 'string' || !receiptData.trim()) {
    throw createHttpError(400, 'Valid Apple receiptData is required.');
  }

  const payload = {
    'receipt-data': receiptData.trim(),
    password: sharedSecret,
    'exclude-old-transactions': true,
  };

  let resp = await axios.post('https://buy.itunes.apple.com/verifyReceipt', payload, { timeout: 10000 });
  // Status 21007 means sandbox receipt sent to production URL
  if (resp.data?.status === 21007) {
    resp = await axios.post('https://sandbox.itunes.apple.com/verifyReceipt', payload, { timeout: 10000 });
  }

  const data = resp.data;
  if (!data || data.status !== 0) {
    throw createHttpError(403, `Apple receipt verification failed (status: ${data?.status ?? 'unknown'}).`);
  }

  const expectedBundleId = (process.env.APPLE_BUNDLE_ID || DEFAULT_IOS_BUNDLE).trim();
  if (!data.receipt?.bundle_id || data.receipt.bundle_id !== expectedBundleId) {
    throw createHttpError(403, 'Apple receipt bundle ID does not match this application.');
  }

  const transactions = [
    ...(Array.isArray(data.latest_receipt_info) ? data.latest_receipt_info : []),
    ...(Array.isArray(data.receipt?.in_app) ? data.receipt.in_app : []),
  ];

  const matched = transactions.find((tx) => {
    const txMatch =
      !storeTransactionId ||
      tx.transaction_id === storeTransactionId ||
      tx.original_transaction_id === storeTransactionId;
    const prodMatch = !productId || tx.product_id === productId;
    const notCancelled = !tx.cancellation_date_ms;
    const notExpired = !tx.expires_date_ms || Number(tx.expires_date_ms) > Date.now();
    return txMatch && prodMatch && notCancelled && notExpired;
  });

  if (!matched) {
    throw createHttpError(403, 'No valid, active Apple transaction found matching this purchase.');
  }

  return {
    verified: true,
    orderId: matched.transaction_id,
    productId: matched.product_id,
    expiryTime: matched.expires_date_ms ? new Date(Number(matched.expires_date_ms)) : null,
  };
}

/**
 * Dispatcher for server-side In-App Purchase verification.
 */
async function verifyInAppPurchase({
  storePlatform,
  purchaseToken,
  receiptData,
  productId,
  storeTransactionId,
  packageName,
  isOneTimeProduct,
}) {
  const normalized = String(storePlatform || '').trim().toUpperCase();

  if (normalized === 'GOOGLE_PLAY' || normalized === 'GOOGLE PLAY' || normalized === 'ANDROID') {
    return verifyGooglePlayPurchase({
      purchaseToken,
      productId,
      packageName,
      isOneTimeProduct,
    });
  }

  if (normalized === 'APPLE' || normalized === 'IOS' || normalized === 'APP_STORE' || normalized === 'APP STORE') {
    return verifyApplePurchase({
      receiptData,
      productId,
      storeTransactionId,
    });
  }

  throw createHttpError(400, 'Unsupported storePlatform. Must be GOOGLE_PLAY or APPLE.');
}

module.exports = {
  verifyInAppPurchase,
  verifyGooglePlayPurchase,
  verifyApplePurchase,
};
