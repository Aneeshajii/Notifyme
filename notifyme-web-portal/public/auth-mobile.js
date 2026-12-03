(function () {
  const API_BASE = 'https://notifyme-api-px9n.onrender.com/api';
  const CLIENT_ID = '908105327441-30fotv2b3e8omgono9r41gjqrq4dvo0u.apps.googleusercontent.com';
  // Strictly lock redirect target to the registered native app scheme (no arbitrary redirect parameters)
  const REDIRECT_TARGET = 'getnotifye://auth';

  const statusBox = document.getElementById('statusBox');
  const statusText = document.getElementById('statusText');
  const spinner = document.getElementById('spinner');
  const returnBtn = document.getElementById('returnBtn');
  const cancelBtn = document.getElementById('cancelBtn');
  const oauthBtn = document.getElementById('oauthBtn');

  if (cancelBtn) {
    cancelBtn.href = REDIRECT_TARGET;
  }

  let tokenClient = null;

  function showStatus(text, isLoading) {
    if (!statusBox || !statusText || !spinner) return;
    statusBox.style.display = 'block';
    statusText.textContent = text;
    spinner.style.display = isLoading ? 'inline-block' : 'none';
  }

  function triggerOAuthPopup() {
    if (tokenClient) {
      showStatus('Select your Google account...', true);
      tokenClient.requestAccessToken({ prompt: 'select_account' });
    }
  }

  async function verifyAndRedirect(token) {
    showStatus('Verifying account with GetNotifye...', true);
    try {
      const res = await fetch(`${API_BASE}/auth/google/verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token })
      });

      const data = await res.json();
      if (!res.ok || !data.accessToken) {
        if (data.mfaRequired) {
          throw new Error('Two-factor authentication is required. Please sign in through the portal.');
        }
        throw new Error(data.message || data.error || 'Google authentication failed.');
      }

      // Exchange for a short-lived, single-use handoff code instead of putting tokens or user JSON in URLs
      const handoffRes = await fetch(`${API_BASE}/auth/web-handoff`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${data.accessToken}`
        }
      });
      const handoffData = await handoffRes.json();
      if (!handoffRes.ok || !handoffData.handoffToken) {
        throw new Error(handoffData.message || 'Could not create secure sign-in handoff code.');
      }

      showStatus('Sign in successful! Redirecting to app...', true);

      const finalUrl = `${REDIRECT_TARGET}?code=${encodeURIComponent(handoffData.handoffToken)}`;

      if (returnBtn) {
        returnBtn.href = finalUrl;
        returnBtn.style.display = 'block';
      }

      setTimeout(() => {
        window.location.href = finalUrl;
      }, 300);
    } catch (err) {
      showStatus((err && err.message) || 'Verification failed. Please try again.', false);
    }
  }

  window.handleCredentialResponse = async function (response) {
    if (response && response.credential) {
      await verifyAndRedirect(response.credential);
    }
  };

  if (oauthBtn) {
    oauthBtn.addEventListener('click', triggerOAuthPopup);
  }

  function initGoogleClient() {
    if (window.google && window.google.accounts && window.google.accounts.oauth2) {
      tokenClient = window.google.accounts.oauth2.initTokenClient({
        client_id: CLIENT_ID,
        scope: 'email profile openid',
        callback: async (tokenResponse) => {
          if (tokenResponse && tokenResponse.access_token) {
            await verifyAndRedirect(tokenResponse.access_token);
          }
        }
      });
      if (oauthBtn) oauthBtn.style.display = 'flex';
      showStatus('Tap the button below to sign in with Google.', false);
    } else {
      setTimeout(initGoogleClient, 200);
    }
  }

  window.addEventListener('load', initGoogleClient);
})();
