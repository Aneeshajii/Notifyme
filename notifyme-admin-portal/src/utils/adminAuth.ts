export function getAdminToken(): string | null {
  return localStorage.getItem('adminToken') || localStorage.getItem('token');
}

export function getAdminAuthHeaders(): Record<string, string> {
  const token = getAdminToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
}
