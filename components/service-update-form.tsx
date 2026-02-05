"use client"

import type React from "react" 
import { useEffect, useMemo, useState, useRef } from "react"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Input } from "@/components/ui/input"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { updateServiceStatus, updateDelivery } from "@/lib/storage"
import { useAuth } from "@/components/auth-provider"
import { AccessoriesModal } from "@/components/accessories-modal"
import type { ClientOrder, ServiceUpdate, OrderedAccessoryItem } from "@/lib/types"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { CheckCircle2 } from "lucide-react"
import { Separator } from "@/components/ui/separator"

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
  const role = user?.role
  const caps = user?.capabilities || []
  const hasCap = (cap: string) => caps.includes(cap) || role === "super-admin"
  const isPrimary = hasCap("orders:edit-delivery")
  const canEditItems = hasCap("orders:edit-items")
  const canMarkDelivered = hasCap("orders:mark-delivered")
  const canEditServiceStatus = hasCap("orders:edit-service-status")
  const canEditRdv = hasCap("orders:edit-rdv")
  const isSecondary = canMarkDelivered
  const isPrimaryStrict = isPrimary
  const isPrimaryLike  = isPrimary || hasCap("orders:create")
  const canViewOrder = isPrimary || isSecondary || canEditRdv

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
    if (!canMarkDelivered) return
    setItems(prev =>
      prev.map((x, i) =>
        i === realIdx
          ? { ...x, delivered: checked, deliveredAt: checked ? new Date().toISOString() : undefined }
          : x
      )
    )
  }

  // allow undo from delivered table (secondary)
  function undoDelivered(idxInDelivered: number) {
    const item = deliveredItems[idxInDelivered]
    const realIdx = items.findIndex(x =>
      x.name === item.name && x.qty === item.qty && x.unitPrice === item.unitPrice
    )
    if (realIdx < 0) return
    if (!canMarkDelivered) return
    setItems(prev =>
      prev.map((x, i) =>
        i === realIdx
          ? { ...x, delivered: false, deliveredAt: undefined }
          : x
      )
    )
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

    if (!canEditItems) return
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
        // Delivery fields
        await updateDelivery(order.id, {
          deliveryStatus,
          chassisNumber: chassisNumber?.trim() || undefined,
          deliveryProgramVN: deliveryProgramVN?.trim() || undefined,
          appointmentDate: deliveryDate || undefined,
        })
      }

      // Save service/items if the user can edit at least one part
      const payload: any = {}
      if (canEditServiceStatus) {
        payload.serviceStatus = serviceStatus
        payload.observations = observations
        payload.remarks = remarks
      }
      if (canEditRdv) {
        payload.rdvDateTime = rdvDateTime?.trim() || undefined
        payload.restitutionDateTime = restitutionDateTime?.trim() || undefined
      }
      if (canEditItems || canMarkDelivered) {
        payload.orderedAccessoryItems = items
      }
      if (Object.keys(payload).length > 0) {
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
    if (!(canEditItems || canMarkDelivered)) return false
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
  }, [initialItems, items, canEditItems, canMarkDelivered])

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
    // secondary or others: compare only editable fields
    const prev = initialItems
    const changedCount = canMarkDelivered
      ? prev.length !== items.length ||
        prev.some((p, i) => {
          const n = items[i]
          return !n || p.name !== n.name || !!p.delivered !== !!n.delivered
        })
      : false

    const rdvChanged = canEditRdv && (
      (rdvDateTime || "") !== (order.rdvDateTime || "") ||
      (restitutionDateTime || "") !== (order.restitutionDateTime || "")
    )

    const serviceChanged = (canEditServiceStatus && (
      serviceStatus !== (order.serviceStatus ?? "not-serviced") ||
      (observations || "") !== (order.observations || "") ||
      (remarks || "") !== (order.remarks || "")
    )) || rdvChanged

    return changedCount || serviceChanged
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
    canMarkDelivered,
    canEditServiceStatus,
    canEditRdv,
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
{canEditItems && (
  <Button
    type="button"
    variant="secondary"
    onClick={() => setShowAccModal(true)}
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
                                disabled={!canMarkDelivered}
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
                      onClick={() => {
                        // mark all pending as delivered
                        setItems(prev => prev.map(x => (x.delivered ? x : { ...x, delivered: true, deliveredAt: new Date().toISOString() })))
                      }}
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
                                disabled={!canMarkDelivered}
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
                  disabled={items.length > 0 || !canEditServiceStatus} // auto-driven by delivered flags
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
                    disabled={!canEditRdv}
                    readOnly={!canEditRdv}
                  />
                </div>

                <div className="space-y-2">
                  <Label htmlFor="restitutionDateTime">Date et heure de restitution</Label>
                  <Input
                    id="restitutionDateTime"
                    type="datetime-local"
                    value={restitutionDateTime}
                    onChange={(e) => setRestitutionDateTime(e.target.value)}
                    disabled={!canEditRdv}
                    readOnly={!canEditRdv}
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

          {/* RDV-only users: show read-only order context + RDV fields */}
          {!isPrimary && !isSecondary && canEditRdv && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="space-y-1">
                  <Label>Statut livraison</Label>
                  <div className="rounded-md border px-3 py-2 text-sm bg-muted/30">
                    {order.deliveryStatus === "delivered"
                      ? "Livrée"
                      : order.deliveryStatus === "in-park"
                      ? "VN au Parc"
                      : "Non livrée"}
                  </div>
                </div>
                <div className="space-y-1">
                  <Label>VIN / N° chassis</Label>
                  <div className="rounded-md border px-3 py-2 text-sm bg-muted/30">
                    {order.chassisNumber || "—"}
                  </div>
                </div>
                <div className="space-y-1">
                  <Label>Date de livraison (si renseignée)</Label>
                  <div className="rounded-md border px-3 py-2 text-sm bg-muted/30">
                    {order.appointmentDate || "—"}
                  </div>
                </div>
              </div>

              <div className="space-y-4">
                <div className="space-y-2">
                  <Label>À livrer</Label>
                  {pendingItems.length === 0 ? (
                    <p className="text-sm text-muted-foreground">Aucun accessoire en attente.</p>
                  ) : (
                    <div className="rounded-md border bg-muted/30">
                      <table className="w-full table-auto text-sm">
                        <thead className="bg-muted">
                          <tr>
                            <th className="p-2 text-left">Accessoire</th>
                            <th className="p-2 text-right">PU</th>
                            <th className="p-2 text-right">Qté</th>
                            <th className="p-2 text-right">Total</th>
                          </tr>
                        </thead>
                        <tbody>
                          {pendingItems.map((i, idx) => (
                            <tr key={i.name + idx} className="border-t">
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
                </div>

                <div className="space-y-2">
                  <Label>Livrés</Label>
                  {deliveredItems.length === 0 ? (
                    <p className="text-sm text-muted-foreground">Aucun accessoire livré.</p>
                  ) : (
                    <div className="rounded-md border bg-muted/30">
                      <table className="w-full table-auto text-sm">
                        <thead className="bg-muted">
                          <tr>
                            <th className="p-2 text-left">Accessoire</th>
                            <th className="p-2 text-right">PU</th>
                            <th className="p-2 text-right">Qté</th>
                            <th className="p-2 text-right">Total</th>
                            <th className="p-2 text-right">Livré le</th>
                          </tr>
                        </thead>
                        <tbody>
                          {deliveredItems.map((i, idx) => (
                            <tr key={i.name + idx} className="border-t">
                              <td className="p-2">{i.name}</td>
                              <td className="p-2 text-right">{money(i.unitPrice || 0)}</td>
                              <td className="p-2 text-right">{i.qty}</td>
                              <td className="p-2 text-right">{money(lineTotalOf(i))}</td>
                              <td className="p-2 text-right">
                                {i.deliveredAt
                                  ? new Date(i.deliveredAt).toLocaleString("fr-DZ", { dateStyle: "medium", timeStyle: "short" })
                                  : "—"}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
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
            </div>
          )}

          <Button type="submit" className="w-full" disabled={isSubmitting || !hasChanges}>
            {isSubmitting ? "Mise à jour..." : "Enregistrer"}
          </Button>
        </form>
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
