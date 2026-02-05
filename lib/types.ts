// lib/types.ts

export type Role = "primary" | "secondary" | "primary-lite" | "super-admin" | string

export type DeliveryStatus = "not-delivered" | "in-park" | "delivered"
export type ServiceStatus = "not-serviced" | "partially-serviced" | "serviced"
export type AccountingStatus = "all" | "open" | "delivered"

export interface Accessory {
  id: number
  name: string
  price: number | null
  buyingPrice?: number | null 
  stock?: number | null
  isHidden?: boolean
}

export interface OrderedAccessoryItem {
  id: number
  name: string
  unitPrice: number
  qty: number
  discountPct: number
  lineTotal: number
  // NEW (optional; safe in JSON blob)
  delivered?: boolean        // checkbox state
  deliveredQty?: number      // keep for future partial quantities (optional)
  deliveredAt?: string       // ISO timestamp when toggled true (optional)
  deliveredBy?: string       // user who marked delivered
}
export interface User {
  id: string
  email: string
  username?: string
  name: string
  role: Role
  permissions?: string[]
  capabilities?: string[]
  createdAt?: string
}
 
export interface StockItemSummary {
  accessoryId?: number | null
  name: string
  nameKey?: string
  stock: number
  incoming?: number
  outgoing?: number
  lastMovementAt?: string | null
  price?: number | null
  buyingPrice?: number | null
}

export interface StockMovement {
  id?: number
  accessoryId?: number | null
  accessoryName: string
  nameKey?: string
  qty: number
  unitCost?: number | null
  note?: string | null
  sourceType?: string | null
  sourceRef?: string | null
  createdBy?: string | null
  createdAt: string
}

export interface Payment {
  amount: number
  date: string // YYYY-MM-DD
  method?: string
  note?: string
}

export interface ClientOrder {
  id: string

  // Client
  lastName: string
  firstName: string
  phoneNumber: string

  // Vehicle
  vehicleModel: string
  chassisNumber?: string // optional (VIN can be added later)

  // Money
  totalAmount: number           // montant total dû
  paidAmount: number            // somme de tous les paiements
  paymentDate?: string          // date du 1er règlement (legacy/affichage)
  payments?: Payment[]          // historique des règlements

  // Accessories
  orderedAccessories: string[]

  // Notes
  observations?: string
  remarks?: string

  // Statuses
  deliveryStatus: DeliveryStatus
  serviceStatus: ServiceStatus
  appointmentDate?: string       // YYYY-MM-DD

  // Meta
  createdAt?: string
  updatedAt?: string
  createdBy?: string
  updatedBy?: string
  archived?: boolean
  archivedAt?: string | null
  archivedBy?: string | null

  deliveryProgramVN?: string
  rdvDateTime?: string
  restitutionDateTime?: string
}

// Input used on create/update forms (looser than ClientOrder)
export interface ClientOrderInput extends Partial<ClientOrder> {
  // When creating, backend accepts an optional initial payment:
  paymentAmount?: number
}

export interface ServiceUpdate {
  serviceStatus: ServiceStatus
  // Sent ONLY by primary users; secondary must not send it
  deliveryStatus?: DeliveryStatus
  appointmentDate?: string
  observations?: string
  remarks?: string
  rdvDateTime?: string
  restitutionDateTime?: string
}

export interface OrderFilters {
  deliveryStatus?: "all" | DeliveryStatus
  serviceStatus?: "all" | ServiceStatus
  search?: string
  archived?: "all" | "active" | "archived"
}

export interface AccountingItem {
  id?: number
  name: string
  sellPrice: number
  buyPrice: number
  pendingQty: number
  requiredCash: number
  expectedSales: number
  profit: number
  marginPct: number
}

export interface AccountingTotals {
  pendingQty: number
  requiredCash: number
  expectedSales: number
  profit: number
}

export interface AccountingSummary {
  items: AccountingItem[]
  totals: AccountingTotals
}

// KPI
export interface KpiVisibility {
  view: boolean
  financials: boolean
  profit: boolean
}

export type KpiSalesGroup = "accessory" | "seller" | "month"
export type KpiDeliveryGroup = "month" | "seller"

export interface KpiSalesRow {
  key: string
  name?: string
  seller?: string
  month?: string
  orders?: number
  qty?: number
  deliveredQty?: number
  revenue?: number
  cost?: number
  profit?: number
  marginPct?: number
}

export interface KpiSalesResponse {
  filters: { from: string; to: string; seller?: string | null; accessory?: string | null; groupBy: KpiSalesGroup; top: number }
  totals: {
    orders: number
    items: number
    deliveryRate: number
    revenue?: number
    aov?: number
    cost?: number
    profit?: number
    marginPct?: number
    cashToFulfill?: number
  }
  groups: { type: KpiSalesGroup; rows: KpiSalesRow[] }
  topAccessories: KpiSalesRow[]
  topSellers: Array<{ key: string; seller: string; orders: number }>
  topMargins?: KpiSalesRow[]
  bottomMargins?: KpiSalesRow[]
  months?: KpiSalesRow[]
  cashToFulfill?: { total: number; trend: Array<{ month: string; requiredCash: number }> }
  visibility: KpiVisibility
}

export interface KpiDeliveryRow {
  key: string
  month?: string
  seller?: string
  orders?: number
  delivered?: number
  pending?: number
  deliveryRate?: number
}

export interface KpiDeliveryResponse {
  filters: { from: string; to: string; seller?: string | null; accessory?: string | null; groupBy: KpiDeliveryGroup; top: number }
  totals: {
    orders: number
    items: number
    deliveredItems: number
    pendingItems: number
    deliveryRate: number
    avgDaysToDeliver: number | null
  }
  groups: { type: KpiDeliveryGroup; rows: KpiDeliveryRow[] }
  deliveryByMonth: KpiDeliveryRow[]
  deliveryBySeller: KpiDeliveryRow[]
  deliveryTimeline: Array<{ key: string; month: string; delivered: number }>
  visibility: KpiVisibility
}

declare module "@/lib/types" {
  interface ClientOrder {
    orderedAccessoryItems?: OrderedAccessoryItem[]
  }
  interface ClientOrderInput {
    orderedAccessoryItems?: OrderedAccessoryItem[]
  }
}
