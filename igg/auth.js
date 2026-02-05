// acc/lib/auth.js
import { api } from './api';

const KEY = 'auth_token';

export function getToken() {
  if (typeof window === 'undefined') return null;
  return localStorage.getItem(KEY);
}
export function setToken(token) {
  if (typeof window === 'undefined') return;
  if (token) localStorage.setItem(KEY, token);
  else localStorage.removeItem(KEY);
}

export async function register(email, password) {
  await api('/api/auth/register', { method: 'POST', body: { email, password } });
}

export async function login(email, password) {
  const { token } = await api('/api/auth/login', { method: 'POST', body: { email, password } });
  setToken(token);
  return token;
}
