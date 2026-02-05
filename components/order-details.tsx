"use client"

import { useEffect, useMemo, useState } from "react"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Separator } from "@/components/ui/separator"
import type { ClientOrder, OrderedAccessoryItem } from "@/lib/types"

interface OrderDetailsProps { order: ClientOrder }

export function OrderDetails({ order }: OrderDetailsProps) {
  // ---------------- helpers ----------------
  const formatDate = (s?: string) => {
    if (!s) return "—"
    const d = new Date(s)
    return isNaN(d.getTime())
      ? "—"
      : d.toLocaleDateString("fr-DZ", { year: "numeric", month: "long", day: "numeric" })
  }

  const formatDateTime = (s?: string) => {
    if (!s) return "—"
    const d = new Date(s)
    return isNaN(d.getTime())
      ? "—"
      : d.toLocaleString("fr-DZ", { dateStyle: "medium", timeStyle: "short" })
  }

  const money = (v?: number) =>
    isFinite(Number(v))
      ? new Intl.NumberFormat("fr-DZ", { style: "currency", currency: "DZD" }).format(Number(v))
      : "—"

  const serviceLabel = (status?: string) =>
    status === "serviced" ? "Servi" : status === "partially-serviced" ? "Partiellement servi" : "Non servi"

  const deliveryLabel = (s?: string) =>
    s === "delivered" ? "Livrée" : s === "in-park" ? "VN au Parc" : "Non livrée"

  const deliveryVariant = (s?: string) =>
    s === "delivered" ? "default" : s === "in-park" ? "outline" : "secondary"

  const remaining = Math.max(0, (Number(order?.totalAmount) || 0) - (Number(order?.paidAmount) || 0))

  // ---------- Accessoires commandés (rich + fallback) ----------
  type AccessoryLookup = { id: number; name: string; price: number | null }
  const [accPrices, setAccPrices] = useState<Record<string, number>>({})

  // Only fetch lookup if the order does NOT already carry structured items
  useEffect(() => {
    if (Array.isArray((order as any)?.orderedAccessoryItems) && (order as any).orderedAccessoryItems.length > 0) return
    let mounted = true
    ;(async () => {
      try {
        const res = await fetch("/api/accessories", { credentials: "include", cache: "no-store" })
        if (!res.ok) return
        const rows: AccessoryLookup[] = await res.json()
        if (!mounted) return
        const map: Record<string, number> = {}
        rows.forEach(a => { if (a.name) map[a.name] = Number(a.price) || 0 })
        setAccPrices(map)
      } catch { /* ignore */ }
    })()
    return () => { mounted = false }
  }, [order?.id])

  const accRows: OrderedAccessoryItem[] = useMemo(() => {
    const rich = (order as any)?.orderedAccessoryItems as OrderedAccessoryItem[] | undefined
    if (Array.isArray(rich) && rich.length > 0) {
      return rich.map(r => ({
        ...r,
        unitPrice: Number(r.unitPrice) || 0,
        qty: Number(r.qty) || 0,
        discountPct: Number(r.discountPct) || 0,
        lineTotal:
          Number(r.lineTotal) ||
          (Number(r.unitPrice) || 0) * (Number(r.qty) || 0) * (1 - (Number(r.discountPct) || 0) / 100),
      }))
    }
    // Fallback from names only
    const names = order?.orderedAccessories ?? []
    return names.map(name => {
      const unit = accPrices[name] ?? 0
      return {
        id: 0,
        name,
        unitPrice: unit,
        qty: 1,
        discountPct: 0,
        lineTotal: unit,
      }
    })
  }, [order, accPrices])

  const accessoriesTotal = accRows.reduce((s, r) => s + (Number(r.lineTotal) || 0), 0)

  // ---------------- render ----------------
  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <div className="flex items-start justify-between">
            <div>
              <CardTitle>Commande {order?.id ?? "—"}</CardTitle>
              <CardDescription>
                Créée par {order?.createdBy || "—"} le {formatDate(order?.createdAt)}
                {order?.archived && order?.archivedAt ? ` - Archivée le ${formatDateTime(order.archivedAt)}` : ""}
              </CardDescription>
            </div>
            <div className="flex gap-2">
              {order?.archived && <Badge variant="secondary">Archivée</Badge>}
              <Badge variant={deliveryVariant(order?.deliveryStatus)}>
                {deliveryLabel(order?.deliveryStatus)}
              </Badge>
              <Badge
                variant={
                  order?.serviceStatus === "serviced"
                    ? "default"
                    : order?.serviceStatus === "partially-serviced"
                    ? "outline"
                    : "secondary"
                }
              >
                {serviceLabel(order?.serviceStatus)}
              </Badge>
            </div>
          </div>
        </CardHeader>
      </Card>

      <Card>
        <CardHeader><CardTitle>Informations client</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <p className="text-sm text-muted-foreground">Nom complet</p>
              <p className="font-medium">{order?.firstName || "—"} {order?.lastName || ""}</p>
            </div>
            <div>
              <p className="text-sm text-muted-foreground">Numéro de téléphone</p>
              <p className="font-medium">{order?.phoneNumber || "—"}</p>
            </div>
          </div>
        </CardContent>
      </Card>

{/* --- Accessoires commandés (delivered vs pending, with prices) --- */}
<Card>
  <CardHeader><CardTitle>Accessoires commandés</CardTitle></CardHeader>
  <CardContent className="space-y-4">
    {(() => {
      // Fallback: synthesize items from names if old order
      const items = Array.isArray((order as any).orderedAccessoryItems) && (order as any).orderedAccessoryItems.length
        ? (order as any).orderedAccessoryItems
        : (Array.isArray(order?.orderedAccessories) ? order!.orderedAccessories : []).map(n => ({
            name: n, unitPrice: 0, qty: 1, discountPct: 0, lineTotal: 0, delivered: false,
          }));

      if (!items.length) return <p className="text-sm text-muted-foreground">—</p>;

      const toMoney = (v?: number) =>
        isFinite(Number(v))
          ? new Intl.NumberFormat("fr-DZ", { style: "currency", currency: "DZD" }).format(Number(v))
          : "—";

      const lineTotal = (i: any) => {
        const pu = Number(i.unitPrice) || 0;
        const q = Number(i.qty) || 0;
        const d = Math.min(100, Math.max(0, Number(i.discountPct) || 0));
        return pu * q * (1 - d / 100);
      };

      const delivered = items.filter((i: any) => !!i.delivered);
      const pending   = items.filter((i: any) => !i.delivered);

      const sum = (xs: any[]) => xs.reduce((t, i) => t + lineTotal(i), 0);

      return (
        <div className="space-y-6">
          {/* Pending */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <h4 className="font-semibold">À livrer</h4>
              <span className="text-sm text-muted-foreground">
                {pending.length} élément{pending.length>1?"s":""} — Total: <span className="font-medium">{toMoney(sum(pending))}</span>
              </span>
            </div>

            {pending.length === 0 ? (
              <p className="text-sm text-muted-foreground">Aucun élément en attente.</p>
            ) : (
              <div className="rounded-md border overflow-x-auto">
                <table className="w-full table-auto text-sm">
                  <thead className="bg-muted">
                    <tr>
                      <th className="p-2 text-left">Accessoire</th>
                      <th className="p-2 text-right">PU</th>
                      <th className="p-2 text-right">Qté</th>
                      <th className="p-2 text-right">Remise %</th>
                      <th className="p-2 text-right">Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pending.map((i: any, idx: number) => (
                      <tr key={(i.name ?? "item")+idx} className="border-t">
                        <td className="p-2">{i.name || "—"}</td>
                        <td className="p-2 text-right">{toMoney(i.unitPrice)}</td>
                        <td className="p-2 text-right">{i.qty ?? 1}</td>
                        <td className="p-2 text-right">{Number(i.discountPct)||0}</td>
                        <td className="p-2 text-right">{toMoney(lineTotal(i))}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Delivered */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <h4 className="font-semibold">Livrés</h4>
              <span className="text-sm text-muted-foreground">
                {delivered.length} élément{delivered.length>1?"s":""} — Total: <span className="font-medium">{toMoney(sum(delivered))}</span>
              </span>
            </div>

            {delivered.length === 0 ? (
              <p className="text-sm text-muted-foreground">Aucun accessoire livré pour le moment.</p>
            ) : (
              <div className="rounded-md border overflow-x-auto">
                <table className="w-full table-auto text-sm">
                  <thead className="bg-muted">
                    <tr>
                      <th className="p-2 text-left">Accessoire</th>
                      <th className="p-2 text-right">PU</th>
                      <th className="p-2 text-right">Qté</th>
                      <th className="p-2 text-right">Remise %</th>
                      <th className="p-2 text-right">Total</th>
                      <th className="p-2 text-right">Livré le</th>
                    </tr>
                  </thead>
                  <tbody>
                    {delivered.map((i: any, idx: number) => (
                      <tr key={(i.name ?? "item")+idx} className="border-t">
                        <td className="p-2">{i.name || "—"}</td>
                        <td className="p-2 text-right">{toMoney(i.unitPrice)}</td>
                        <td className="p-2 text-right">{i.qty ?? 1}</td>
                        <td className="p-2 text-right">{Number(i.discountPct)||0}</td>
                        <td className="p-2 text-right">{toMoney(lineTotal(i))}</td>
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
        </div>
      );
    })()}
  </CardContent>
</Card>


      <Card>
        <CardHeader><CardTitle>Informations véhicule</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <p className="text-sm text-muted-foreground">Modèle de véhicule</p>
              <p className="font-medium">{order?.vehicleModel || "—"}</p>
            </div>
            <div>
              <p className="text-sm text-muted-foreground">Numéro de châssis</p>
              <p className="font-medium font-mono">{order?.chassisNumber || "—"}</p>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Planification / RDV */}
      <Card>
        <CardHeader><CardTitle>Planification / RDV</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <p className="text-sm text-muted-foreground">Programme de livraison VN</p>
              <p className="font-medium">{formatDateTime(order?.deliveryProgramVN)}</p>
            </div>
            <div>
              <p className="text-sm text-muted-foreground">Date de livraison</p>
              <p className="font-medium">{formatDate(order?.appointmentDate)}</p>
            </div>
            <div>
              <p className="text-sm text-muted-foreground">Date et heure de RDV</p>
              <p className="font-medium">{formatDateTime(order?.rdvDateTime)}</p>
            </div>
            <div>
              <p className="text-sm text-muted-foreground">Date et heure de restitution</p>
              <p className="font-medium">{formatDateTime(order?.restitutionDateTime)}</p>
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Notes</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <p className="text-sm text-muted-foreground">Observations</p>
              <p className="font-medium whitespace-pre-line">
                {order?.observations?.trim() ? order.observations : "—"}
              </p>
            </div>
            <div>
              <p className="text-sm text-muted-foreground">Remarques</p>
              <p className="font-medium whitespace-pre-line">
                {order?.remarks?.trim() ? order.remarks : "—"}
              </p>
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Informations de paiement</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <p className="text-sm text-muted-foreground">Montant total</p>
              <p className="font-medium text-lg">{money(order?.totalAmount ?? (order as any)?.paymentAmount)}</p>
            </div>
            <div>
              <p className="text-sm text-muted-foreground">Total réglé</p>
              <p className="font-medium text-lg">{money(order?.paidAmount)}</p>
            </div>
            <div>
              <p className="text-sm text-muted-foreground">Reste à payer</p>
              <p className="font-medium text-lg">{money(remaining)}</p>
            </div>
          </div>

          {order?.paymentDate && (
            <div className="text-sm text-muted-foreground">
              Premier règlement : {formatDate(order.paymentDate)}
            </div>
          )}

          {Array.isArray((order as any).payments) && (order as any).payments.length > 0 && (
            <>
              <Separator />
              <div className="space-y-2">
                <p className="text-sm text-muted-foreground">Historique des règlements</p>
                <div className="space-y-1">
                  {(order as any).payments.map(
                    (p: { amount: number; date?: string; note?: string }, i: number) => (
                      <div key={i} className="flex items-center justify-between text-sm">
                        <span>{formatDate(p.date)} {p.note ? `— ${p.note}` : ""}</span>
                        <span className="font-medium">{money(p.amount)}</span>
                      </div>
                    )
                  )}
                </div>
              </div>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
