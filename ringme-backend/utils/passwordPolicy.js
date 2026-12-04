const COMMON_PASSWORDS = new Set([
  '1234567890',
  '12345678901',
  '123456789012',
  '0123456789',
  '0000000000',
  '1111111111',
  '9999999999',
  'password12',
  'password123',
  'password1234',
  'password12345',
  'qwertyuiop',
  'qwerty1234',
  'qwerty12345',
  'abcdefghij',
  'iloveyou12',
  'iloveyou123',
  'welcome123',
  'welcome1234',
  'letmein123',
  'admin12345',
  'administrator',
  'changeme12',
  'changeme123',
  'getnotifye',
  'getnotifye123',
  'notifyme123',
  'ringme1234',
  'test123456',
  'passw0rd123'
]);

function validatePasswordPolicy(password) {
  if (typeof password !== 'string' || password.length < 10 || password.length > 128) {
    return { valid: false, message: 'Password must be 10-128 characters.' };
  }
  const normalized = password.trim().toLowerCase();
  if (COMMON_PASSWORDS.has(normalized) || /^(.)\1{9,}$/.test(normalized)) {
    return { valid: false, message: 'Password is too common. Please choose a stronger password.' };
  }
  return { valid: true };
}

module.exports = { validatePasswordPolicy, COMMON_PASSWORDS };
