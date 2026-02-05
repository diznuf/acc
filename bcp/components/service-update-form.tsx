"use client"

import type React from "react" 
import { useEffect, useMemo, useState, useRef } from "react"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Input } from "@/components/ui/input"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { getStockSummary, updateServiceStatus, updateDelivery } from "@/lib/storage"
import { useAuth } from "@/components/auth-provider"
import { AccessoriesModal } from "@/components/accessories-modal"
import type { ClientOrder, ServiceUpdate, OrderedAccessoryItem, StockItemSummary } from "@/lib/types"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { CheckCircle2 } from "lucide-react"
import { Separator } from "@/components/ui/separator"
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"

interface ServiceUpdateFormProps {
  order: ClientOrder
  onSuccess?: () => void
}

const money = (n: number) =>
  (Number(n) || 0).toLocaleString("fr-DZ", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " DZD"

function lineTotalOf(i: OrderedAccessoryItem): number {
  const pu = Number(i.unitPrice) || 0
  const q = Number(i.qty) || 0
  const d = Math.min(100, Math.max(0, Number(i.discountPct) || 0))
  return pu * q * (1 - d / 100)
}

function computeServiceStatus(items: OrderedAccessoryItem[]): "not-serviced" | "partially-serviced" | "serviced" {
  if (!items || items.length === 0) return "not-serviced"
  const delivered = items.filter(i => !!i.delivered).length
  if (delivered === 0) return "not-serviced"
  if (delivered < items.length) return "partially-serviced"
  return "serviced"
}

// helper: stable, comparable shape of a line (ignoring deliveredAt noise)
const serialOf = (i: OrderedAccessoryItem) => ({
  name: i.name,
  unitPrice: Number(i.unitPrice) || 0,
  qty: Number(i.qty) || 0,
  discountPct: Number(i.discountPct) || 0,
  delivered: !!i.delivered,
})

export function ServiceUpdateForm({ order, onSuccess }: ServiceUpdateFormProps) {
  const { user } = useAuth()
  const isPrimary = user?.role === "primary"
  const isSecondary = user?.role === "secondary"
  const role = user?.role;
  const isPrimaryStrict = role === 'primary';
  const isPrimaryLike  = role === 'primary' || role === 'primary-lite';

  const [showAccModal, setShowAccModal] = useState(false)

  const [isSubmitting, setIsSubmitting] = useState(false)
  const [successMessage, setSuccessMessage] = useState("")
  const [error, setError] = useState<string | null>(null)

  // --- shared / role-specific state ---
  const [deliveryStatus, setDeliveryStatus] = useState<ClientOrder["deliveryStatus"]>(
    order.deliveryStatus ?? "not-delivered"
  )
  const [chassisNumber, setChassisNumber] = useState<string>(order.chassisNumber ?? "")
  const [deliveryProgramVN, setDeliveryProgramVN] = useState<string>(order.deliveryProgramVN ?? "")
  const [deliveryDate, setDeliveryDate] = useState<string>(order.appointmentDate ?? "")

  const [serviceStatus, setServiceStatus] = useState<ClientOrder["serviceStatus"]>(
    order.serviceStatus ?? "not-serviced"
  )
  const [observations, setObservations] = useState<string>(order.observations ?? "")
  const [remarks, setRemarks] = useState<string>(order.remarks ?? "")
  const [rdvDateTime, setRdvDateTime] = useState<string>(order.rdvDateTime ?? "")
  const [restitutionDateTime, setRestitutionDateTime] = useState<string>(order.restitutionDateTime ?? "")

  // -------- Normalize accessories from order --------
  const initialItems: OrderedAccessoryItem[] = useMemo(() => {
    const rich = (order as any)?.orderedAccessoryItems as OrderedAccessoryItem[] | undefined
    if (Array.isArray(rich) && rich.length > 0) {
      return rich.map(i => {
        const lt = Number(i.lineTotal)
        const computed = isFinite(lt) && lt > 0 ? lt : lineTotalOf(i)
        return {
          id: i.id ?? 0,
          name: i.name,
          unitPrice: Number(i.unitPrice) || 0,
          qty: Number(i.qty) || 0,
          discountPct: Number(i.discountPct) || 0,
          lineTotal: computed,
          delivered: !!i.delivered,
          deliveredQty: i.deliveredQty ?? undefined,
          deliveredAt: i.deliveredAt ?? undefined,
        }
      })
    }
    // Fallback: names only → temp items (we'll price them below)
    const names = order?.orderedAccessories ?? []
    return names.map(n => ({
      id: 0,
      name: n,
      unitPrice: 0,
      qty: 1,
      discountPct: 0,
      lineTotal: 0,
      delivered: false,
    }))
  }, [order])

  const [items, setItems] = useState<OrderedAccessoryItem[]>(initialItems)
  const fetchedMissingRef = useRef<string>("")
  const [stockRows, setStockRows] = useState<StockItemSummary[]>([])
  const [stockLoaded, setStockLoaded] = useState(false)
  const [stockDialogOpen, setStockDialogOpen] = useState(false)
  const [stockDialogTarget, setStockDialogTarget] = useState<{ index: number; item: OrderedAccessoryItem } | null>(
    null
  )
  const [stockDialogCandidates, setStockDialogCandidates] = useState<StockItemSummary[]>([])
  const [stockDialogChoice, setStockDialogChoice] = useState<number | null>(null)

  const norm = (s: string) =>
    String(s || "")
      .normalize("NFKC")
      .replace(/\s+/g, " ")
      .trim()
      .toLowerCase()

  useEffect(() => {
    if (!isSecondary) return
    let active = true
    ;(async () => {
      try {
        const rows = await getStockSummary()
        if (active) {
          setStockRows(Array.isArray(rows) ? rows : [])
          setStockLoaded(true)
        }
      } catch {
        if (active) {
          setStockRows([])
          setStockLoaded(false)
        }
      }
    })()
    return () => {
      active = false
    }
  }, [isSecondary])

  const stockById = useMemo(() => {
    const map = new Map<number, StockItemSummary>()
    stockRows.forEach((r) => {
      if (r.accessoryId != null) map.set(Number(r.accessoryId), r)
    })
    return map
  }, [stockRows])

  const stockByName = useMemo(() => {
    const map = new Map<string, StockItemSummary>()
    stockRows.forEach((r) => {
      if (r.nameKey) map.set(norm(r.nameKey), r)
      else if (r.name) map.set(norm(r.name), r)
    })
    return map
  }, [stockRows])

  const stockForItem = (item: OrderedAccessoryItem) => {
    if (item?.id && stockById.has(Number(item.id))) return stockById.get(Number(item.id)) || null
    if (item?.name) return stockByName.get(norm(item.name)) || null
    return null
  }

  const suggestStock = (item: OrderedAccessoryItem) => {
    const tokens = norm(item?.name || "").split(/[^a-z0-9]+/).filter((t) => t.length >= 3)
    if (!tokens.length) return []
    const candidates = stockRows
      .filter((r) => (Number(r.stock) || 0) > 0)
      .map((r) => {
        const name = norm(r.name || "")
        const score = tokens.reduce((sum, t) => (name.includes(t) ? sum + 1 : sum), 0)
        return { row: r, score }
      })
      .filter((r) => r.score > 0 && r.row.name && r.row.name !== item.name)
      .sort((a, b) => {
        if (b.score !== a.score) return b.score - a.score
        return (Number(b.row.stock) || 0) - (Number(a.row.stock) || 0)
      })
      .map((r) => r.row)
    return candidates
  }

  const markDelivered = (index: number, override?: StockItemSummary | null) => {
    setItems((prev) =>
      prev.map((x, i) => {
        if (i !== index) return x
        const next = {
          ...x,
          delivered: true,
          deliveredAt: new Date().toISOString(),
        }
        if (override?.accessoryId || override?.name) {
          return {
            ...next,
            stockSourceId: override?.accessoryId ?? undefined,
            stockSourceName: override?.name ?? undefined,
          }
        }
        return { ...next, stockSourceId: undefined, stockSourceName: undefined }
      })
    )
  }

  const requestDelivery = (index: number) => {
    if (!stockLoaded) {
      markDelivered(index)
      return
    }
    const item = items[index]
    if (!item) return
    const stockRow = stockForItem(item)
    const available = stockRow ? Math.max(0, Number(stockRow.stock) || 0) : 0
    if (available > 0) {
      markDelivered(index)
      return
    }
    const candidates = suggestStock(item)
    setStockDialogTarget({ index, item })
    setStockDialogCandidates(candidates)
    setStockDialogChoice(null)
    setStockDialogOpen(true)
  }

  // -------- Price lookup for legacy names-only items --------
  useEffect(() => {
    const missing = items
      .filter(i => i.name && (!Number(i.unitPrice) || Number(i.unitPrice) === 0))
      .map(i => i.name.trim())
      .filter(Boolean)
      .sort((a,b) => a.localeCompare(b))
      .join(",")

    if (!missing) return
    if (fetchedMissingRef.current === missing) return
    fetchedMissingRef.current = missing

    let active = true
    ;(async () => {
      try {
        const res = await fetch("/api/accessories", { credentials: "include", cache: "no-store" })
        if (!res.ok) return
        const rows: { name: string; price: number | null }[] = await res.json()
        if (!active) return

        const priceMap: Record<string, number> = {}
        rows.forEach(a => { if (a?.name) priceMap[a.name] = Number(a.price) || 0 })

        setItems(prev => {
          let changed = false
          const next = prev.map(i => {
            const currentPU = Number(i.unitPrice) || 0
            const filledPU = currentPU > 0 ? currentPU : (priceMap[i.name] ?? 0)
            const newLine = lineTotalOf({ ...i, unitPrice: filledPU })
            if (filledPU !== currentPU || newLine !== i.lineTotal) changed = true
            return changed ? { ...i, unitPrice: filledPU, lineTotal: newLine } : i
          })
          return changed ? next : prev
        })
      } catch {/* ignore */}
    })()

    return () => { active = false }
  }, [items])

  // -------- Secondary: auto-derive service status when delivered flags change --------
  useEffect(() => {
    if (!isSecondary) return
    setServiceStatus(computeServiceStatus(items))
  }, [items, isSecondary])

  const deliveredCount = items.filter(i => !!i.delivered).length

  // split views
  const pendingItems = items.filter(i => !i.delivered)
  const deliveredItems = items.filter(i => i.delivered)

  function toggleDelivered(idxInPending: number, checked: boolean) {
    const item = pendingItems[idxInPending]
    const realIdx = items.findIndex(x =>
      x.name === item.name && x.qty === item.qty && x.unitPrice === item.unitPrice
    )
    if (realIdx < 0) return
    if (!checked) {
      setItems(prev =>
        prev.map((x, i) =>
          i === realIdx
            ? { ...x, delivered: false, deliveredAt: undefined, stockSourceId: undefined, stockSourceName: undefined }
            : x
        )
      )
      return
    }
    requestDelivery(realIdx)
  }

  // allow undo from delivered table (secondary)
  function undoDelivered(idxInDelivered: number) {
    const item = deliveredItems[idxInDelivered]
    const realIdx = items.findIndex(x =>
      x.name === item.name && x.qty === item.qty && x.unitPrice === item.unitPrice
    )
    if (realIdx < 0) return
    setItems(prev =>
      prev.map((x, i) =>
        i === realIdx
          ? { ...x, delivered: false, deliveredAt: undefined, stockSourceId: undefined, stockSourceName: undefined }
          : x
      )
    )
  }

  const deliverAllPendingWithCheck = () => {
    if (!pendingItems.length) return
    if (!stockLoaded) {
      setItems((prev) =>
        prev.map((x) =>
          x.delivered
            ? x
            : { ...x, delivered: true, deliveredAt: new Date().toISOString(), stockSourceId: undefined, stockSourceName: undefined }
        )
      )
      return
    }
    let targetIndex: number | null = null
    const now = new Date().toISOString()
    const next = items.map((x, idx) => {
      if (x.delivered) return x
      if (targetIndex != null) return x
      const stockRow = stockForItem(x)
      const available = stockRow ? Math.max(0, Number(stockRow.stock) || 0) : 0
      if (available > 0) return { ...x, delivered: true, deliveredAt: now, stockSourceId: undefined, stockSourceName: undefined }
      targetIndex = idx
      return x
    })

    if (targetIndex != null) {
      setItems(next)
      const item = items[targetIndex]
      const candidates = suggestStock(item)
      setStockDialogTarget({ index: targetIndex, item })
      setStockDialogCandidates(candidates)
      setStockDialogChoice(null)
      setStockDialogOpen(true)
      return
    }

    setItems(next)
  }

  const closeStockDialog = () => {
    setStockDialogOpen(false)
    setStockDialogTarget(null)
    setStockDialogCandidates([])
    setStockDialogChoice(null)
  }

  const confirmStockDialog = (useOverride: boolean) => {
    if (!stockDialogTarget) return
    const idx = stockDialogTarget.index
    let override: StockItemSummary | null = null
    if (useOverride && stockDialogChoice != null) {
      override = stockDialogCandidates[stockDialogChoice] || null
    }
    markDelivered(idx, override || undefined)
    closeStockDialog()
  }

  // -------- Primary: edit accessories via modal --------
  const handleAccessoriesConfirm = (updated: OrderedAccessoryItem[]) => {
    // preserve delivered flags when line still matches (name, unitPrice, qty)
    const key = (x: OrderedAccessoryItem) => `${x.name}__${Number(x.unitPrice)||0}__${Number(x.qty)||0}`
    const deliveredMap = new Map(
      items.filter(i => i.delivered).map(i => [key(i), { delivered: true, deliveredAt: i.deliveredAt }])
    )

    const next = (updated || []).map(u => {
      const base = {
        ...u,
        unitPrice: Number(u.unitPrice) || 0,
        qty: Number(u.qty) || 1,
        discountPct: Number(u.discountPct) || 0,
      }
      const k = key(base as any)
      const keep = deliveredMap.get(k)
      const lineTotal = lineTotalOf(base as any)
      return keep
        ? { ...base, delivered: true, deliveredAt: keep.deliveredAt, lineTotal }
        : { ...base, delivered: false, deliveredAt: undefined, lineTotal }
    })

    setItems(next)
    setShowAccModal(false)
  }

  // ---------------- submit ----------------
  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!user) return
    setIsSubmitting(true)
    setSuccessMessage("")
    setError(null)

    try {
      if (isPrimary) {
        await updateDelivery(order.id, {
          deliveryStatus,
          chassisNumber: chassisNumber?.trim() || undefined,
          deliveryProgramVN: deliveryProgramVN?.trim() || undefined,
          appointmentDate: deliveryDate || undefined,
        })
        if (accessoriesChanged) {
          await updateServiceStatus(order.id, {
            orderedAccessoryItems: items,
          } as any)
        }
      } else if (isSecondary) {
        const payload = {
          serviceStatus,
          observations,
          remarks,
          rdvDateTime: rdvDateTime?.trim() || undefined,
          restitutionDateTime: restitutionDateTime?.trim() || undefined,
          orderedAccessoryItems: items,
        } as ServiceUpdate & { rdvDateTime?: string; orderedAccessoryItems?: OrderedAccessoryItem[] }
        await updateServiceStatus(order.id, payload)
      }

      setSuccessMessage("Commande mise à jour.")
      onSuccess?.()
    } catch (err: any) {
      setError(err?.message || "Mise à jour impossible")
      console.error("Error updating order:", err)
    } finally {
      setIsSubmitting(false)
    }
  }

  // ---------------- dirty checks ----------------
  const accessoriesChanged = useMemo(() => {
    const A = initialItems.map(serialOf)
    const B = items.map(serialOf)
    if (A.length !== B.length) return true
    for (let i = 0; i < A.length; i++) {
      const a = A[i], b = B[i]
      if (!b) return true
      if (
        a.name !== b.name ||
        a.unitPrice !== b.unitPrice ||
        a.qty !== b.qty ||
        a.discountPct !== b.discountPct ||
        a.delivered !== b.delivered
      ) return true
    }
    return false
  }, [initialItems, items])

  const hasChanges = useMemo(() => {
    if (isPrimary) {
      return (
        deliveryStatus !== (order.deliveryStatus ?? "not-delivered") ||
        (chassisNumber || "") !== (order.chassisNumber || "") ||
        (deliveryProgramVN || "") !== (order.deliveryProgramVN || "") ||
        (deliveryDate || "") !== (order.appointmentDate || "") ||
        accessoriesChanged
      )
    }
    // secondary: compare editable fields + delivered flags
    const prev = initialItems
    const changedCount =
      prev.length !== items.length ||
      prev.some((p, i) => {
        const n = items[i]
        return !n || p.name !== n.name || !!p.delivered !== !!n.delivered
      })

    return (
      changedCount ||
      serviceStatus !== (order.serviceStatus ?? "not-serviced") ||
      (observations || "") !== (order.observations || "") ||
      (remarks || "") !== (order.remarks || "") ||
      (rdvDateTime || "") !== (order.rdvDateTime || "") ||
      (restitutionDateTime || "") !== (order.restitutionDateTime || "")
    )
  }, [
    isPrimary,
    deliveryStatus,
    chassisNumber,
    deliveryProgramVN,
    deliveryDate,
    order.deliveryStatus,
    order.chassisNumber,
    order.deliveryProgramVN,
    order.appointmentDate,
    // secondary deps
    items,
    initialItems,
    serviceStatus,
    observations,
    remarks,
    rdvDateTime,
    restitutionDateTime,
    order.serviceStatus,
    order.observations,
    order.remarks,
    order.rdvDateTime,
    order.restitutionDateTime,
    accessoriesChanged,
  ])

  // ---------------- render ----------------
  return (
    <Card>
      <CardHeader>
        <div className="flex items-start justify-between gap-3">
          <div>
            <CardTitle>Mettre à jour la commande {order.id}</CardTitle>
            <CardDescription>
              {isPrimary
                ? "Mettez à jour le statut de livraison, le N° de châssis, ou modifiez les accessoires de la commande."
                : "Cochez les accessoires livrés ; le statut du service se met à jour automatiquement. Les éléments livrés disparaissent de la liste et s’affichent en dessous."}
            </CardDescription>
          </div>
{isPrimaryLike && (
  <Button
    type="button"
    variant="secondary"
    disabled={!isPrimaryStrict}
    onClick={() => isPrimaryStrict && setShowAccModal(true)}
    title={!isPrimaryStrict ? "Accès restreint pour ce rôle" : undefined}
  >
    Modifier les accessoires
  </Button>
)}


        </div>
      </CardHeader>

      <CardContent>
        <form onSubmit={submit} className="space-y-6">
          {error && (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
          {successMessage && (
            <Alert>
              <CheckCircle2 className="h-4 w-4" />
              <AlertDescription>{successMessage}</AlertDescription>
            </Alert>
          )}

          {/* PRIMARY: Delivery + VIN + Program VN + Accessories summary */}
          {isPrimary && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label htmlFor="deliveryStatus">Statut de livraison</Label>
                  <Select value={deliveryStatus} onValueChange={(v) => setDeliveryStatus(v as any)}>
                    <SelectTrigger id="deliveryStatus">
                      <SelectValue placeholder="Choisir un statut" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="not-delivered">Non livrée</SelectItem>
                      <SelectItem value="in-park">VN au Parc</SelectItem>
                      <SelectItem value="delivered">Livrée</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="chassisNumber">N° de châssis (VIN)</Label>
                  <Input
                    id="chassisNumber"
                    value={chassisNumber}
                    onChange={(e) => setChassisNumber(e.target.value)}
                    placeholder="Ex: VF1RFB009…"
                  />
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="deliveryProgramVN">Programme de livraison VN</Label>
                <Input
                  id="deliveryProgramVN"
                  type="datetime-local"
                  value={deliveryProgramVN}
                  onChange={(e) => setDeliveryProgramVN(e.target.value)}
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="deliveryDate">Date de livraison</Label>
                <Input
                  id="deliveryDate"
                  type="date"
                  value={deliveryDate}
                  onChange={(e) => setDeliveryDate(e.target.value)}
                  placeholder="AAAA-MM-JJ"
                />
                <p className="text-xs text-muted-foreground">
                  Optionnelle — c’est la date de livraison (pas un RDV).
                </p>
              </div>

              {/* Accessories quick summary for primary (read-only table + edit button above) */}
              <div className="space-y-2">
                <Label>Accessoires de la commande</Label>
                {items.length === 0 ? (
                  <p className="text-sm text-muted-foreground">Aucun accessoire. Cliquez « Modifier les accessoires » pour en ajouter.</p>
                ) : (
                  <div className="rounded-md border">
                    <table className="w-full table-auto text-sm">
                      <thead className="bg-muted">
                        <tr>
                          <th className="p-2 text-left">Accessoire</th>
                          <th className="p-2 text-right">PU</th>
                          <th className="p-2 text-right">Qté</th>
                          <th className="p-2 text-right">Remise %</th>
                          <th className="p-2 text-right">Total</th>
                          <th className="p-2 text-right">État</th>
                        </tr>
                      </thead>
                      <tbody>
                        {items.map((i, idx) => (
                          <tr key={i.name + idx} className="border-t">
                            <td className="p-2">{i.name}</td>
                            <td className="p-2 text-right">{money(i.unitPrice || 0)}</td>
                            <td className="p-2 text-right">{i.qty}</td>
                            <td className="p-2 text-right">{Number(i.discountPct) || 0}</td>
                            <td className="p-2 text-right">{money(lineTotalOf(i))}</td>
                            <td className="p-2 text-right">{i.delivered ? "Livré" : "À livrer"}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* SECONDARY: Delivered accessories + Service + RDV + Restitution */}
          {isSecondary && (
            <div className="space-y-6">
              {/* Pending checklist */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-lg font-semibold">À livrer (non livrés)</h3>
                  <div className="text-sm text-muted-foreground">
                    {deliveredCount}/{items.length} livrés — Statut service :{" "}
                    <span className="font-medium">
                      {serviceStatus === "serviced"
                        ? "Servi"
                        : serviceStatus === "partially-serviced"
                        ? "Partiellement servi"
                        : "Non servi"}
                    </span>
                  </div>
                </div>

                {pendingItems.length === 0 ? (
                  <p className="text-sm text-muted-foreground">Aucun élément en attente.</p>
                ) : (
                  <div className="rounded-md border">
                    <table className="w-full table-auto text-sm">
                      <thead className="bg-muted">
                        <tr>
                          <th className="p-2 text-left">Livré</th>
                          <th className="p-2 text-left">Accessoire</th>
                          <th className="p-2 text-right">PU</th>
                          <th className="p-2 text-right">Qté</th>
                          <th className="p-2 text-right">Total</th>
                        </tr>
                      </thead>
                      <tbody>
                        {pendingItems.map((i, idx) => (
                          <tr key={i.name + idx} className="border-t">
                            <td className="p-2">
                              <input
                                type="checkbox"
                                checked={false}
                                onChange={(e) => toggleDelivered(idx, e.currentTarget.checked)}
                              />
                            </td>
                            <td className="p-2">{i.name}</td>
                            <td className="p-2 text-right">{money(i.unitPrice || 0)}</td>
                            <td className="p-2 text-right">{i.qty}</td>
                            <td className="p-2 text-right">{money(lineTotalOf(i))}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {pendingItems.length > 0 && (
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={deliverAllPendingWithCheck}
                    >
                      Tout cocher (en attente)
                    </Button>
                  </div>
                )}
              </div>

              {/* Delivered summary */}
              <div className="space-y-3">
                <h3 className="text-lg font-semibold">Livrés</h3>
                {deliveredItems.length === 0 ? (
                  <p className="text-sm text-muted-foreground">Aucun accessoire livré pour le moment.</p>
                ) : (
                  <div className="rounded-md border bg-muted/30">
                    <table className="w-full table-auto text-sm">
                      <thead className="bg-muted">
                        <tr>
                          <th className="p-2 w-10"></th> 
                          <th className="p-2 text-left">Accessoire</th>
                          <th className="p-2 text-right">PU</th>
                          <th className="p-2 text-right">Qté</th>
                          <th className="p-2 text-right">Remise %</th>
                          <th className="p-2 text-right">Total</th>
                          <th className="p-2 text-right">Livré le</th>
                        </tr>
                      </thead>
                      <tbody>
                        {deliveredItems.map((i, idx) => (
                          <tr key={i.name + idx} className="border-t">
                            <td className="p-2">
                              <input
                                type="checkbox"
                                checked={true}
                                onChange={() => undoDelivered(idx)}
                              />
                            </td>
                            <td className="p-2">{i.name}</td>
                            <td className="p-2 text-right">{money(i.unitPrice || 0)}</td>
                            <td className="p-2 text-right">{i.qty}</td>
                            <td className="p-2 text-right">{Number(i.discountPct) || 0}</td>
                            <td className="p-2 text-right">{money(lineTotalOf(i))}</td>
                            <td className="p-2 text-right">
                              {i.deliveredAt ? new Date(i.deliveredAt).toLocaleString("fr-DZ", { dateStyle: "medium", timeStyle: "short" }) : "—"}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              <Separator />

              {/* Service status (auto when items exist) */}
              <div className="space-y-2">
                <Label htmlFor="serviceStatus">Statut du service</Label>
                <Select
                  value={serviceStatus}
                  onValueChange={(v) => setServiceStatus(v as any)}
                  disabled={items.length > 0} // auto-driven by delivered flags
                >
                  <SelectTrigger id="serviceStatus">
                    <SelectValue placeholder="Choisir un statut" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="not-serviced">Non servi</SelectItem>
                    <SelectItem value="partially-serviced">Partiellement servi</SelectItem>
                    <SelectItem value="serviced">Servi</SelectItem>
                  </SelectContent>
                </Select>
                {items.length > 0 && (
                  <p className="text-xs text-muted-foreground">
                    Le statut est piloté par la sélection « Livré ». Les éléments livrés ne sont plus cochables.
                  </p>
                )}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label htmlFor="rdvDateTime">Date et heure de RDV</Label>
                  <Input
                    id="rdvDateTime"
                    type="datetime-local"
                    value={rdvDateTime}
                    onChange={(e) => setRdvDateTime(e.target.value)}
                  />
                </div>

                <div className="space-y-2">
                  <Label htmlFor="restitutionDateTime">Date et heure de restitution</Label>
                  <Input
                    id="restitutionDateTime"
                    type="datetime-local"
                    value={restitutionDateTime}
                    onChange={(e) => setRestitutionDateTime(e.target.value)}
                  />
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="observations">Observations</Label>
                <Textarea
                  id="observations"
                  rows={3}
                  value={observations}
                  onChange={(e) => setObservations(e.target.value)}
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="remarks">Remarques</Label>
                <Textarea id="remarks" rows={3} value={remarks} onChange={(e) => setRemarks(e.target.value)} />
              </div>
            </div>
          )}

          <Button type="submit" className="w-full" disabled={isSubmitting || !hasChanges}>
            {isSubmitting ? "Mise à jour..." : "Enregistrer"}
          </Button>
        </form>

        <Dialog open={stockDialogOpen} onOpenChange={(open) => (!open ? closeStockDialog() : null)}>
          <DialogContent className="sm:max-w-[520px]">
            <DialogHeader>
              <DialogTitle>Stock insuffisant</DialogTitle>
            </DialogHeader>
            <div className="space-y-4">
              <p className="text-sm text-muted-foreground">
                L'article <span className="font-medium text-foreground">{stockDialogTarget?.item?.name}</span> n'a pas de stock disponible.
              </p>
              {stockDialogCandidates.length > 0 ? (
                <div className="space-y-3">
                  <p className="text-sm text-muted-foreground">Sélectionnez un article de remplacement pour déstocker :</p>
                  <div className="max-h-[240px] overflow-auto rounded-md border">
                    <table className="w-full text-sm">
                      <thead className="bg-muted">
                        <tr>
                          <th className="p-2 text-left">Choix</th>
                          <th className="p-2 text-left">Accessoire</th>
                          <th className="p-2 text-right">Stock</th>
                        </tr>
                      </thead>
                      <tbody>
                        {stockDialogCandidates.map((c, idx) => (
                          <tr key={String(c.accessoryId || c.name || idx)} className="border-t">
                            <td className="p-2">
                              <input
                                type="radio"
                                name="stock-choice"
                                checked={stockDialogChoice === idx}
                                onChange={() => setStockDialogChoice(idx)}
                              />
                            </td>
                            <td className="p-2">{c.name}</td>
                            <td className="p-2 text-right">{Math.max(0, Number(c.stock) || 0)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              ) : (
                <p className="text-sm text-muted-foreground">
                  Aucun accessoire de remplacement trouvé avec du stock disponible.
                </p>
              )}
            </div>
            <DialogFooter className="gap-2">
              <Button variant="ghost" onClick={closeStockDialog}>
                Annuler
              </Button>
              {stockDialogCandidates.length > 0 ? (
                <>
                  <Button
                    variant="outline"
                    onClick={() => confirmStockDialog(false)}
                  >
                    Livrer quand même
                  </Button>
                  <Button
                    onClick={() => confirmStockDialog(true)}
                    disabled={stockDialogChoice == null}
                  >
                    Utiliser la sélection
                  </Button>
                </>
              ) : (
                <Button onClick={() => confirmStockDialog(false)}>Confirmer</Button>
              )}
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </CardContent>

      {/* Accessories edit modal (primary only) */}
      {isPrimary && (
        <AccessoriesModal
          open={showAccModal}
          onClose={() => setShowAccModal(false)}
          initialItems={items}
          onConfirm={handleAccessoriesConfirm}
        />
      )}
    </Card>
  )
}
