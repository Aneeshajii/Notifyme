const axios = require('axios');

/**
 * Exotel Cloud Telephony Service for GetNotifye
 * 
 * Handles number-masked cellular calls: bridges the scanner/visitor
 * and the tag owner via an Exotel virtual caller ID, so neither party
 * ever sees the other's personal mobile number.
 */

function isExotelConfigured() {
    return Boolean(
        process.env.EXOTEL_ACCOUNT_SID &&
        process.env.EXOTEL_API_KEY &&
        process.env.EXOTEL_API_TOKEN &&
        process.env.EXOTEL_CALLER_ID
    );
}

/**
 * Normalize Indian mobile numbers into standard 10 digits
 * Accepts: "9876543210", "+919876543210", "09876543210", "91 98765 43210"
 */
function normalizeIndianPhone(phone) {
    if (!phone) return null;
    const digits = phone.toString().replace(/\D/g, '');
    let tenDigit = null;

    if (digits.length === 10) {
        tenDigit = digits;
    } else if (digits.length === 11 && digits.startsWith('0')) {
        tenDigit = digits.slice(1);
    } else if (digits.length === 12 && digits.startsWith('91')) {
        tenDigit = digits.slice(2);
    }

    if (!tenDigit || !/^[6-9]\d{9}$/.test(tenDigit)) {
        return null;
    }

    return tenDigit;
}

/**
 * Exotel expects Indian numbers formatted with STD/0 prefix or 10 digits
 */
function formatForExotel(phone) {
    const tenDigit = normalizeIndianPhone(phone);
    if (!tenDigit) return null;
    return '0' + tenDigit;
}

/**
 * Mask mobile numbers for privacy in logs and UI
 * e.g., 9876543210 -> "+91 ••••• •3210"
 */
function maskPhoneNumber(phone) {
    const tenDigit = normalizeIndianPhone(phone);
    if (!tenDigit) return '••••••••••';
    return `+91 ••••• •${tenDigit.slice(-4)}`;
}

/**
 * Initiate a masked cellular call bridging caller and owner via Exotel Connect API
 */
async function initiateMaskedCall({ callerPhone, ownerPhone, timeLimit = 300, callbackUrl }) {
    const normCaller = normalizeIndianPhone(callerPhone);
    const normOwner = normalizeIndianPhone(ownerPhone);

    if (!normCaller) {
        throw new Error('Invalid caller mobile number. Please enter a valid 10-digit Indian number.');
    }
    if (!normOwner) {
        throw new Error('Tag owner has not registered a valid mobile number for cellular calling.');
    }

    // Safe simulation mode if Exotel credentials are not yet configured in .env
    if (!isExotelConfigured()) {
        const mockSid = 'exo_sim_' + Date.now().toString(36) + Math.random().toString(36).substr(2, 6);
        console.log(`[Exotel Simulation] Masked Call: Visitor (${maskPhoneNumber(normCaller)}) ↔ Owner (${maskPhoneNumber(normOwner)}) | Safety cap: ${timeLimit}s | Mock SID: ${mockSid}`);
        return {
            success: true,
            isMock: true,
            callSid: mockSid,
            status: 'in-progress',
            message: 'Cellular bridge simulated. Configure EXOTEL credentials in .env to place live carrier calls.'
        };
    }

    const accountSid = process.env.EXOTEL_ACCOUNT_SID;
    const apiKey = process.env.EXOTEL_API_KEY;
    const apiToken = process.env.EXOTEL_API_TOKEN;
    const subdomain = process.env.EXOTEL_SUBDOMAIN || 'api.exotel.com';
    const callerId = process.env.EXOTEL_CALLER_ID;
    const backendUrl = process.env.BACKEND_URL || 'https://notifyme-api-px9n.onrender.com';

    const url = `https://${subdomain}/v1/Accounts/${accountSid}/Calls/connect.json`;
    const authHeader = 'Basic ' + Buffer.from(`${apiKey}:${apiToken}`).toString('base64');

    const params = new URLSearchParams();
    params.append('From', formatForExotel(normCaller)); // Dials visitor first
    params.append('To', formatForExotel(normOwner));     // Dials owner once visitor answers
    params.append('CallerId', callerId);                 // Virtual number displayed on both phones
    params.append('TimeLimit', String(timeLimit || 300)); // Enforce max call duration in seconds
    params.append('StatusCallback', callbackUrl || `${backendUrl}/api/calls/exotel-callback`);
    params.append('StatusCallbackEvents[]', 'terminal');

    try {
        const response = await axios.post(url, params.toString(), {
            headers: {
                'Authorization': authHeader,
                'Content-Type': 'application/x-www-form-urlencoded'
            },
            timeout: 10000
        });

        const callData = response.data?.Call || {};
        return {
            success: true,
            isMock: false,
            callSid: callData.Sid || `exo_${Date.now()}`,
            status: callData.Status || 'in-progress'
        };
    } catch (err) {
        const errDetail = err.response?.data?.RestException?.Message || err.message;
        console.error('[Exotel Error] Failed to initiate cellular call:', errDetail);
        throw new Error(`Exotel error: ${errDetail}`);
    }
}

module.exports = {
    isExotelConfigured,
    normalizeIndianPhone,
    formatForExotel,
    maskPhoneNumber,
    initiateMaskedCall
};
