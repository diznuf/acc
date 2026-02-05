"use client"

import { getToken } from "./auth"
import type { User } from "./types"

export interface ManagedUser extends User {
  permissions?: string[]
  createdAt?: string
  capabilities?: string[]
}

export interface ManagedRole {
  name: string
  label: string
  capabilities: string[]
  createdAt?: string
  updatedAt?: string
}

const API = "/api/users"
const ROLES_API = "/api/roles"

function authHeaders() {
  const token = getToken()
  const headers: Record<string, string> = { "Content-Type": "application/json" }
  if (token) headers.Authorization = `Bearer ${token}`
  return headers
}

async function parseJson<T>(res: Response): Promise<T> {
  let data: any = null
  try { data = await res.json() } catch {}
  if (!res.ok) throw new Error(data?.error || res.statusText || `HTTP ${res.status}`)
  return data as T
}

export async function listUsers(): Promise<ManagedUser[]> {
  const res = await fetch(API, {
    credentials: "include",
    cache: "no-store",
    headers: authHeaders(),
  })
  return parseJson<ManagedUser[]>(res)
}

export async function createUser(payload: {
  username: string
  password: string
  role?: User["role"]
  permissions?: string[]
}): Promise<ManagedUser> {
  const res = await fetch(API, {
    method: "POST",
    credentials: "include",
    headers: authHeaders(),
    body: JSON.stringify(payload),
  })
  return parseJson<ManagedUser>(res)
}

export async function updateUser(id: string, payload: {
  username?: string
  password?: string
  role?: User["role"]
  permissions?: string[] | null
}): Promise<ManagedUser> {
  const res = await fetch(`${API}/${encodeURIComponent(id)}`, {
    method: "PATCH",
    credentials: "include",
    headers: authHeaders(),
    body: JSON.stringify(payload),
  })
  return parseJson<ManagedUser>(res)
}

// Roles
export async function listRoles(): Promise<ManagedRole[]> {
  const res = await fetch(ROLES_API, {
    credentials: "include",
    cache: "no-store",
    headers: authHeaders(),
  })
  return parseJson<ManagedRole[]>(res)
}

export async function createRole(payload: { name: string; label?: string; capabilities: string[] }): Promise<ManagedRole> {
  const res = await fetch(ROLES_API, {
    method: "POST",
    credentials: "include",
    headers: authHeaders(),
    body: JSON.stringify(payload),
  })
  return parseJson<ManagedRole>(res)
}

export async function updateRole(name: string, payload: { label?: string; capabilities?: string[] }): Promise<ManagedRole> {
  const res = await fetch(`${ROLES_API}/${encodeURIComponent(name)}`, {
    method: "PATCH",
    credentials: "include",
    headers: authHeaders(),
    body: JSON.stringify(payload),
  })
  return parseJson<ManagedRole>(res)
}
