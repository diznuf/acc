"use client"

import type {
  ClientOrder,
  ClientOrderInput,
  ServiceUpdate,
  OrderFilters,
  Payment,
  StockItemSummary,
  StockMovement,
  KpiSalesResponse,
  KpiDeliveryResponse,
  KpiSalesGroup,
  KpiDeliveryGroup,
} from "./types"

import type { AccountingSummary, AccountingStatus } from "@/lib/types"

const API = "/api"

async function parseJson<T>(res: Response): Promise<T> {
  let data: any = null
  try { data = await res.json() } catch {}
  if (!res.ok) throw new Error(data?.error || res.statusText || `HTTP ${res.status}`)
  return data as T
}

function qs(params: Record<string, any>) {
  const sp = new URLSearchParams()
  Object.entries(params).forEach(([k, v]) => {
    if (v === undefined || v === null || v === "" || v === "all") return
    sp.set(k, String(v))
  })
  const s = sp.toString()
  return s ? `?${s}` : ""
}

/** -------- Orders -------- */

export async function getAllOrders(): Promise<ClientOrder[]> {
  const res = await fetch(`${API}/orders`, { credentials: "include", cache: "no-store" })
  return parseJson<ClientOrder[]>(res)
}

export async function getOrderById(id: string): Promise<ClientOrder | null> {
  const res = await fetch(`${API}/orders/${encodeURIComponent(id)}`, { credentials: "include", cache: "no-store" })
  if (res.status === 404) return null
  return parseJson<ClientOrder>(res)
}

export async function createOrder(input: ClientOrderInput): Promise<ClientOrder> {
  const res = await fetch(`${API}/orders`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  })
  return parseJson<ClientOrder>(res)
}

export async function updateOrder(id: string, updates: Partial<ClientOrderInput>): Promise<ClientOrder> {
  const res = await fetch(`${API}/orders/${encodeURIComponent(id)}`, {
    method: "PATCH",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(updates),
  })
  return parseJson<ClientOrder>(res)
}

/** SECONDARY: update service + RDV / Restitution */
export async function updateServiceStatus(
  id: string,
  updates: ServiceUpdate & {
    /** optional, ISO string from <input type="datetime-local"> */
    rdvDateTime?: string
    /** optional, ISO string from <input type="datetime-local"> */
    restitutionDateTime?: string
  }
): Promise<ClientOrder> {
  const res = await fetch(`${API}/orders/${encodeURIComponent(id)}/service`, {
    method: "PATCH",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(updates),
  })
  return parseJson<ClientOrder>(res)
}

/** PRIMARY: update delivery + optional VIN + Programme de livraison VN */
export async function updateDelivery(
  id: string,
  updates: {
    deliveryStatus: "not-delivered" | "delivered"
    chassisNumber?: string
    deliveryProgramVN?: string
    appointmentDate?: string
  }
): Promise<ClientOrder> {
  const res = await fetch(`${API}/orders/${encodeURIComponent(id)}/delivery`, {
    method: "PATCH",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(updates),
  })
  return parseJson<ClientOrder>(res)
}

export async function setOrderArchived(id: string, archived: boolean): Promise<ClientOrder> {
  const res = await fetch(`${API}/orders/${encodeURIComponent(id)}/archive`, {
    method: "PATCH",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ archived }),
  })
  return parseJson<ClientOrder>(res)
}

/** Payments (kept if you use the règlement feature) */
export async function addPayment(
  id: string,
  payment: Pick<Payment, "amount" | "date"> & Partial<Payment>
): Promise<ClientOrder> {
  const res = await fetch(`${API}/orders/${encodeURIComponent(id)}/payments`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payment),
  })
  return parseJson<ClientOrder>(res)
}

export async function setPayments(
  id: string,
  payments: Payment[],
  totalAmount?: number
): Promise<ClientOrder> {
  const res = await fetch(`${API}/orders/${encodeURIComponent(id)}/payments`, {
    method: "PUT",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      payments,
      ...(totalAmount !== undefined ? { totalAmount } : {}),
    }),
  })
  return parseJson<ClientOrder>(res)
}

/** Filtering / Search */
export async function filterOrders(filters: OrderFilters): Promise<ClientOrder[]> {
  const res = await fetch(`${API}/orders${qs(filters)}`, { credentials: "include", cache: "no-store" })
  return parseJson<ClientOrder[]>(res)
}

export async function searchOrders(query: string, filters: Partial<OrderFilters> = {}): Promise<ClientOrder[]> {
  const res = await fetch(`${API}/orders${qs({ search: query, ...filters })}`, {
    credentials: "include",
    cache: "no-store",
  })
  return parseJson<ClientOrder[]>(res)
}

export interface Accessory { id: number; name: string; price?: number | null }

export async function getAccessories(): Promise<Accessory[]> {
  const token = typeof window !== "undefined" ? localStorage.getItem("authToken") : null
  const res = await fetch(`/api/accessories`, {
    credentials: "include",
    cache: "no-store",
    headers: token ? { Authorization: `Bearer ${token}` } : undefined,
  })
  if (!res.ok) throw new Error("Impossible de charger les accessoires")
  return res.json()
}

export async function getAccountingSummary(params: { from?: string; to?: string; status?: AccountingStatus } = {}) {
  const qs = new URLSearchParams()
  if (params.from) qs.set("from", params.from)
  if (params.to) qs.set("to", params.to)
  if (params.status) qs.set("status", params.status)

  const res = await fetch(`/api/accounting/summary?${qs.toString()}`, {
    credentials: "include",
    cache: "no-store",
  })
  if (!res.ok) {
    const msg = await res.text()
    throw new Error(msg || "Failed to load accounting summary")
  }
  return res.json() as Promise<AccountingSummary>
}

export async function getAccountingNeeds() {
  const res = await fetch(`/api/accounting/needs`, { credentials: "include", cache: "no-store" })
  if (!res.ok) throw new Error(await res.text())
  return res.json() as Promise<{
    items: Array<{
      id?: number
      name: string
      sellPrice: number
      buyPrice: number
      pendingQty: number
      requiredCash: number
      expectedSales: number
      profit: number
      marginPct: number
    }>
    totals: { pendingQty: number; requiredCash: number; expectedSales: number; profit: number }
  }>
}

// -------- KPI --------
export async function getKpiSales(params: {
  from?: string
  to?: string
  seller?: string
  accessory?: string
  groupBy?: KpiSalesGroup
  top?: number
} = {}): Promise<KpiSalesResponse> {
  const url = `/api/kpi/sales${qs(params as any)}`
  const res = await fetch(url, { credentials: "include", cache: "no-store" })
  return parseJson<KpiSalesResponse>(res)
}

export async function getKpiDelivery(params: {
  from?: string
  to?: string
  seller?: string
  accessory?: string
  groupBy?: KpiDeliveryGroup
  top?: number
} = {}): Promise<KpiDeliveryResponse> {
  const url = `/api/kpi/delivery${qs(params as any)}`
  const res = await fetch(url, { credentials: "include", cache: "no-store" })
  return parseJson<KpiDeliveryResponse>(res)
}

// -------- Stock --------
export async function getStockSummary(): Promise<StockItemSummary[]> {
  const res = await fetch(`/api/stock`, { credentials: "include", cache: "no-store" })
  return parseJson<StockItemSummary[]>(res)
}

export async function getStockMovements(params: { limit?: number; offset?: number; nameKey?: string } = {}): Promise<{ items: StockMovement[]; total: number }> {
  const qs = new URLSearchParams()
  if (params.limit) qs.set("limit", String(params.limit))
  if (params.offset) qs.set("offset", String(params.offset))
  if (params.nameKey) qs.set("nameKey", params.nameKey)

  const url = qs.toString() ? `/api/stock/movements?${qs.toString()}` : `/api/stock/movements`
  const res = await fetch(url, { credentials: "include", cache: "no-store" })
  return parseJson<{ items: StockMovement[]; total: number }>(res)
}

export async function addStockEntry(input: {
  accessoryId?: number
  accessoryName?: string
  qty: number
  unitCost?: number
  note?: string
}) {
  const res = await fetch(`/api/stock`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  })
  return parseJson<{ movement: StockMovement; stock?: number | null }>(res)
}

export async function exportStockExcel(params: { filter?: "all" | "available" | "low" | "zero" } = {}): Promise<Blob> {
  const qs = new URLSearchParams()
  if (params.filter && params.filter !== "all") qs.set("filter", params.filter)
  const url = qs.toString() ? `/api/stock/export?${qs.toString()}` : `/api/stock/export`
  const res = await fetch(url, { credentials: "include" })
  if (!res.ok) throw new Error(await res.text() || "Impossible d'exporter le stock")
  return res.blob()
}

export async function exportAccountingExcel(params: { status?: AccountingStatus; from?: string; to?: string; fields?: string[] } = {}): Promise<Blob> {
  const qs = new URLSearchParams()
  if (params.status) qs.set("status", params.status)
  if (params.from) qs.set("from", params.from)
  if (params.to) qs.set("to", params.to)
  if (params.fields?.length) qs.set("fields", params.fields.join(","))
  const res = await fetch(`/api/accounting/export?${qs.toString()}`, { credentials: "include" })
  if (!res.ok) throw new Error(await res.text() || "Impossible d'exporter la comptabilité")
  return res.blob()
}
