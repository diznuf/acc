// lib/types.ts

export type Role = "primary" | "secondary" | "primary-lite"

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
  delivered?: boolean 
  deliveredQty?: number
  deliveredAt?: string       
  stockSourceId?: number
  stockSourceName?: string
}
export interface User {
  id: string
  email: string
  name: string
  role: Role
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
}

export interface AccountingItem {
  id?: number
  name: string
  qtyOrdered?: number
  stockAvailable?: number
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

declare module "@/lib/types" {
  interface ClientOrder {
    orderedAccessoryItems?: OrderedAccessoryItem[]
  }
  interface ClientOrderInput {
    orderedAccessoryItems?: OrderedAccessoryItem[]
  }
}
