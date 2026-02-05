"use client"

export interface User {
  id: string
  email: string
  name: string
  role: "primary" | "secondary" | "primary-lite";
}
export interface AuthState { user: User | null; isAuthenticated: boolean }

const AUTH_STORAGE_KEY = "auth_user"
const TOKEN_KEY = "auth_token"

export function getStoredAuth(): AuthState {
  if (typeof window === "undefined") return { user: null, isAuthenticated: false }
  const stored = localStorage.getItem(AUTH_STORAGE_KEY)
  if (!stored) return { user: null, isAuthenticated: false }
  return { user: JSON.parse(stored), isAuthenticated: true }
}
export function setStoredAuth(user: User | null) {
  if (typeof window === "undefined") return
  if (user) localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(user))
  else localStorage.removeItem(AUTH_STORAGE_KEY)
}

export function getToken(): string | null {
  if (typeof window === "undefined") return null
  return localStorage.getItem(TOKEN_KEY)
}
export function setToken(token: string | null) {
  if (typeof window === "undefined") return
  if (token) localStorage.setItem(TOKEN_KEY, token)
  else localStorage.removeItem(TOKEN_KEY)
}

export async function registerUser(email: string, password: string, name: string, role: "primary" | "secondary") {
  const res = await fetch("/api/auth/register", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password, name, role }),
    credentials: "include",
  })
  if (!res.ok) throw new Error((await res.json()).error || "Registration failed")
  return { success: true }
}

export async function loginUser(email: string, password: string) {
  const res = await fetch("/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
    credentials: "include",
    cache: "no-store",
  })
  const data = await res.json()
  if (!res.ok) return { success: false, error: data?.error || "Invalid credentials" }

  const user: User = data.user
  setStoredAuth(user)
  if (data.token) setToken(data.token)           // ⟵ store token
  return { success: true, user }
}

export async function fetchMe(): Promise<User | null> {
  try {
    const token = getToken()
    const res = await fetch("/api/auth/me", {
      credentials: "include",
      cache: "no-store",
      headers: token ? { Authorization: `Bearer ${token}` } : undefined, // ⟵ header fallback
    })
    if (!res.ok) return null
    return (await res.json()) as User
  } catch { return null }
}

export async function logoutUser() {
  try { await fetch("/api/auth/logout", { method: "POST", credentials: "include" }) } catch {}
  setStoredAuth(null)
  setToken(null)
}
