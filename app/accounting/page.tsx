// app/accounting/page.tsx
"use client"

import * as React from "react"
import { useRouter } from "next/navigation"
import { exportAccountingExcel, getAccountingSummary } from "@/lib/storage"
import { fetchMe } from "@/lib/auth"
import type { AccountingItem, AccountingStatus, User } from "@/lib/types"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Checkbox } from "@/components/ui/checkbox"
import { toast } from "@/components/ui/use-toast"
import { FileDown } from "lucide-react"

function money(n: number) {
  return (Number(n) || 0).toLocaleString("fr-DZ", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " DZD"
}

function hasCap(user: User | null, cap: string) {
  return !!(user && Array.isArray(user.capabilities) && user.capabilities.includes(cap))
}

export default function AccountingPage() {
  const router = useRouter()
  const [user, setUser] = React.useState<User | null>(null)
  const [status, setStatus] = React.useState<AccountingStatus>("open")
  const [from, setFrom] = React.useState<string>("")
  const [to, setTo] = React.useState<string>("")
  const [onlyMissingBuy, setOnlyMissingBuy] = React.useState<boolean>(false)
  const [loading, setLoading] = React.useState<boolean>(true)
  const [items, setItems] = React.useState<AccountingItem[]>([])
  const [totals, setTotals] = React.useState({ pendingQty: 0, requiredCash: 0, expectedSales: 0, profit: 0 })

  // NEW: always show COGS for NOT-delivered (open) items
  const [openRequiredCash, setOpenRequiredCash] = React.useState<number>(0)
  const [openPendingQty, setOpenPendingQty] = React.useState<number>(0)
  const [exportOpen, setExportOpen] = React.useState<boolean>(false)
  const [exporting, setExporting] = React.useState<boolean>(false)
  const [exportFields, setExportFields] = React.useState<string[]>([
    "ordered",
    "stockAvailable",
    "qtyFromStock",
    "toBuy",
    "cashNeeded",
    "cogsBooked",
    "buyPrice",
    "sellPrice",
    "sales",
    "profit",
    "marginPct",
  ])

  const canSeeFinancials = React.useMemo(() => {
    if (!user) return false
    return user.role === "super-admin"
      || hasCap(user, "accounting:financials")
      || hasCap(user, "accounting:profit")
  }, [user])

  const canSeeProfit = React.useMemo(() => {
    if (!user) return false
    return user.role === "super-admin" || hasCap(user, "accounting:profit")
  }, [user])

  const exportFieldOptions = React.useMemo(
    () => [
      { key: "ordered", label: "Qté commandée" },
      { key: "stockAvailable", label: "Stock dispo" },
      { key: "qtyFromStock", label: "Qté prise sur stock" },
      { key: "toBuy", label: "Qté à acheter" },
      { key: "cashNeeded", label: "Cash à prévoir (non livrés)" },
      { key: "cogsBooked", label: "COGS total (réservé)" },
      { key: "buyPrice", label: "PU achat" },
      { key: "sellPrice", label: "PU vente" },
      { key: "sales", label: "CA attendu" },
      { key: "profit", label: "Profit", disabled: !canSeeProfit },
      { key: "marginPct", label: "Marge %", disabled: !canSeeProfit },
    ],
    [canSeeProfit]
  )

  React.useEffect(() => {
    if (user && !canSeeProfit) {
      setExportFields((prev) => prev.filter((f) => f !== "profit" && f !== "marginPct"))
    }
  }, [user, canSeeProfit])

  const tableColSpan = canSeeProfit ? 11 : 9

  React.useEffect(() => {
    let mounted = true
    ;(async () => {
      try {
        const me = await fetchMe()
        if (!mounted) return
        setUser(me)
        const canAccounting = hasCap(me, "accounting:read") || me?.role === "super-admin"
        if (!canAccounting) {
          toast({ title: "Accès refusé", description: "Vous n'avez pas accès à la page Comptabilité." })
          router.push("/")
          return
        }
        await load(me)
      } catch (e) {
        console.error(e)
        toast({ title: "Session requise", description: "Veuillez vous connecter." })
        router.push("/login")
      }
    })()
    return () => { mounted = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function load(currentUser?: User | null) {
    setLoading(true)
    const effectiveUser = currentUser ?? user
    const allowFinancials = (effectiveUser?.role === "super-admin")
      || hasCap(effectiveUser, "accounting:financials")
      || hasCap(effectiveUser, "accounting:profit")
    const allowProfit = (effectiveUser?.role === "super-admin") || hasCap(effectiveUser, "accounting:profit")
    try {
      // 1) Fetch for the currently selected status/date filter
      const raw: any = await getAccountingSummary({
        status,
        from: from || undefined,
        to: to || undefined,
      })

      // --- Map items (handles {items} or {byAccessory}) ---
      let mappedItems: AccountingItem[] = []
      if (Array.isArray(raw?.items)) {
        mappedItems = raw.items as AccountingItem[]
      } else if (Array.isArray(raw?.byAccessory)) {
        mappedItems = raw.byAccessory.map((r: any) => {
          const qty = Number(r.qty) || 0
          const stockAvailable = Math.max(0, Number(r.stockAvailable) || 0)
          const qtyFromStock = Number.isFinite(Number(r.qtyFromStock)) ? Number(r.qtyFromStock) : Math.min(qty, stockAvailable)
          const qtyToBuy = Number.isFinite(Number(r.qtyToBuy)) ? Number(r.qtyToBuy) : Math.max(0, qty - qtyFromStock)
          const buy = Number(r.buy) || 0
          const sell = Number(r.sell) || 0
          const sales = Number(r.sales) || (sell * qty)
          const requiredCash = Number(r.cogsAfterStock ?? r.cogs ?? (buy * qtyToBuy)) || 0
          const profit = sales - requiredCash
          const marginPct = sales > 0 ? (profit / sales) * 100 : 0
          return {
            id: r.id,
            name: r.name,
            pendingQty: qty,
            stockAvailable,
            qtyFromStock,
            qtyToBuy,
            buyPrice: buy,
            sellPrice: sell,
            expectedSales: sales,
            requiredCash,
            profit,
            marginPct,
          } as AccountingItem
        })
      }

      // --- Map totals for current status ---
      let mappedTotals = {
        pendingQty: 0,
        requiredCash: 0,
        expectedSales: 0,
        profit: 0,
      }
      if (raw?.totals) {
        const t = raw.totals
        mappedTotals = {
          pendingQty: mappedItems.reduce((a, b) => a + (Number(b.pendingQty) || 0), 0),
          requiredCash: Number(t.requiredCash ?? t.cogsTotal ?? 0),
          expectedSales: Number(t.expectedSales ?? t.salesTotal ?? 0),
          profit: Number(t.profit ?? 0),
        }
      } else {
        mappedTotals = mappedItems.reduce(
          (acc, r) => {
            acc.pendingQty += r.pendingQty
            acc.requiredCash += r.requiredCash
            acc.expectedSales += r.expectedSales
            acc.profit += r.profit
            return acc
          },
          { pendingQty: 0, requiredCash: 0, expectedSales: 0, profit: 0 }
        )
      }

      const sanitizedItems = mappedItems.map(i => ({
        ...i,
        buyPrice: allowFinancials ? i.buyPrice : 0,
        sellPrice: allowFinancials ? i.sellPrice : 0,
        expectedSales: allowFinancials ? i.expectedSales : 0,
        requiredCash: allowFinancials ? i.requiredCash : 0,
        profit: allowProfit ? i.profit : 0,
        marginPct: allowProfit ? i.marginPct : 0,
      }))

      const sanitizedTotals = {
        pendingQty: mappedTotals.pendingQty,
        requiredCash: allowFinancials ? mappedTotals.requiredCash : 0,
        expectedSales: allowFinancials ? mappedTotals.expectedSales : 0,
        profit: allowProfit ? mappedTotals.profit : 0,
      }

      setItems(sanitizedItems)
      setTotals(sanitizedTotals)

      // 2) Always fetch OPEN (not-delivered) for the same date range to show “cash to fulfill”
      let openRaw: any
      if (status === "open") {
        openRaw = raw // reuse
      } else {
        openRaw = await getAccountingSummary({
          status: "open",
          from: from || undefined,
          to: to || undefined,
        })
      }

      // Map open required cash
      let openCash = 0
      let openQty = 0
      if (openRaw?.totals) {
        openCash = Number(openRaw.totals.requiredCash ?? openRaw.totals.cogsTotal ?? 0)
        // qty from items if available
        if (Array.isArray(openRaw.items)) {
          openQty = openRaw.items.reduce((a: number, i: any) => a + (Number(i.pendingQty) || 0), 0)
        } else if (Array.isArray(openRaw.byAccessory)) {
          openQty = openRaw.byAccessory.reduce((a: number, i: any) => a + (Number(i.qty) || 0), 0)
        }
      } else if (Array.isArray(openRaw?.items)) {
        openCash = openRaw.items.reduce((a: number, i: any) => a + (Number(i.requiredCash) || 0), 0)
        openQty  = openRaw.items.reduce((a: number, i: any) => a + (Number(i.pendingQty) || 0), 0)
      } else if (Array.isArray(openRaw?.byAccessory)) {
        openCash = openRaw.byAccessory.reduce((a: number, i: any) => {
          const qty = Number(i.qty) || 0
          const stock = Math.max(0, Number(i.stockAvailable) || 0)
          const qtyFromStock = Number.isFinite(Number(i.qtyFromStock)) ? Number(i.qtyFromStock) : Math.min(qty, stock)
          const qtyToBuy = Number.isFinite(Number(i.qtyToBuy)) ? Number(i.qtyToBuy) : Math.max(0, qty - qtyFromStock)
          const buy = Number(i.buy) || 0
          const cogs = Number(i.cogsAfterStock ?? i.cogs ?? (buy * qtyToBuy)) || 0
          return a + cogs
        }, 0)
        openQty  = openRaw.byAccessory.reduce((a: number, i: any) => a + (Number(i.qty) || 0), 0)
      }

      setOpenRequiredCash(allowFinancials ? openCash : 0)
      setOpenPendingQty(openQty)
    } catch (e: any) {
      console.error(e)
      toast({ title: "Erreur", description: e?.message || "Impossible de charger la comptabilité" })
    } finally {
      setLoading(false)
    }
  }

  const toggleExportField = (key: string) => {
    setExportFields((prev) => {
      const exists = prev.includes(key)
      const next = exists ? prev.filter((f) => f !== key) : [...prev, key]
      return next.length === 0 ? prev : next
    })
  }

  async function exportExcel() {
    if (!canSeeFinancials) {
      toast({ title: "Accès refusé", description: "Export réservé aux comptes financiers." })
      return
    }
    setExporting(true)
    try {
      const blob = await exportAccountingExcel({
        status,
        from: from || undefined,
        to: to || undefined,
        fields: exportFields,
      })
      const url = URL.createObjectURL(blob)
      const a = document.createElement("a")
      a.href = url
      a.download = `comptabilite_${status}_${new Date().toISOString().slice(0, 10)}.xlsx`
      a.click()
      URL.revokeObjectURL(url)
      setExportOpen(false)
    } catch (e: any) {
      toast({ title: "Erreur export", description: e?.message || "Impossible d'exporter l'Excel", variant: "destructive" })
    } finally {
      setExporting(false)
    }
  }

  function filtered() {
    return items.filter(i => (onlyMissingBuy ? (Number(i.buyPrice) || 0) <= 0 : true))
  }

  function exportCSV() {
    if (!canSeeFinancials) return
    const head = ["Accessoire","Qté","Stock dispo","Qté à acheter","PU Achat","Cash Nécessaire","PU Vente","Ventes Att."]
    if (canSeeProfit) head.push("Profit","Marge %")
    const rows = filtered().map(i => {
      const base = [
        i.name,
        String(i.pendingQty ?? 0),
        String(i.stockAvailable ?? 0),
        String(i.qtyToBuy ?? 0),
        String(i.buyPrice ?? 0),
        String(i.requiredCash ?? 0),
        String(i.sellPrice ?? 0),
        String(i.expectedSales ?? 0),
      ]
      if (canSeeProfit) {
        base.push(
          String(i.profit ?? 0),
          String(Number.isFinite(i.marginPct) ? i.marginPct.toFixed(2) : "0"),
        )
      }
      return base
    })
    const csv = [head, ...rows].map(r => r.map(v => `"${String(v).replace(/"/g,'""')}"`).join(",")).join("\n")
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" })
    const url = URL.createObjectURL(blob)
    const a = document.createElement("a")
    a.href = url
    a.download = `accounting_${new Date().toISOString().slice(0,10)}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }

  return (
    <div className="p-6 space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">Comptabilité</h1>
        <div className="flex items-center gap-2">
          {canSeeFinancials && (
            <>
              <Button variant="secondary" onClick={() => setExportOpen(true)}>
                <FileDown className="h-4 w-4 mr-2" />
                Exporter Excel
              </Button>
              <Button variant="outline" onClick={exportCSV}>Exporter CSV</Button>
            </>
          )}
          <Button onClick={() => load()} disabled={loading}>{loading ? "Chargement..." : "Rafraîchir"}</Button>
        </div>
      </div>

      {/* Filters */}
      <Card>
        <CardContent className="pt-6">
          <div className="grid grid-cols-1 md:grid-cols-5 gap-3">
            <div className="md:col-span-1">
              <label className="text-sm text-muted-foreground">Statut</label>
              <Select value={status} onValueChange={(v: AccountingStatus) => setStatus(v)}>
                <SelectTrigger className="mt-1"><SelectValue placeholder="Statut" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Tous</SelectItem>
                  <SelectItem value="open">Ouverts</SelectItem>
                  <SelectItem value="delivered">Livrés</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div>
              <label className="text-sm text-muted-foreground">Du</label>
              <Input className="mt-1" type="date" value={from} onChange={e => setFrom(e.target.value)} />
            </div>
            <div>
              <label className="text-sm text-muted-foreground">Au</label>
              <Input className="mt-1" type="date" value={to} onChange={e => setTo(e.target.value)} />
            </div>
            <div className="flex items-end">
              <Button className="w-full" onClick={() => load()} disabled={loading}>Appliquer</Button>
            </div>
            <div className="flex items-end">
              <label className={`flex items-center gap-2 text-sm ${!canSeeFinancials ? "opacity-60" : ""}`}>
                <input type="checkbox" checked={onlyMissingBuy} onChange={e => setOnlyMissingBuy(e.target.checked)} disabled={!canSeeFinancials} />
                Afficher seulement sans prix d’achat
              </label>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* KPIs */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-4">
        {canSeeFinancials && (
          <Card><CardHeader><CardTitle>C.A Ventes attendues</CardTitle></CardHeader><CardContent className="text-xl font-semibold">{money(totals.expectedSales)}</CardContent></Card>
        )}

        {canSeeFinancials && (
          <Card>
            <CardHeader>
              <CardTitle>CDAV total (COGS)</CardTitle>
              <label className="text-xs text-muted-foreground">Coût d’achat total selon prix magasin (tous statuts)</label>
            </CardHeader>
            <CardContent className="text-xl font-semibold">{money(totals.requiredCash)}</CardContent>
          </Card>
        )}

        {canSeeFinancials && (
          <Card>
            <CardHeader>
              <CardTitle>Cash à prévoir (non livrés)</CardTitle>
              <label className="text-xs text-muted-foreground">COGS restant à dépenser pour acheter/livrer</label>
            </CardHeader>
            <CardContent className="text-xl font-semibold">
              {money(openRequiredCash)} {openPendingQty > 0 && <span className="block text-sm text-muted-foreground">({openPendingQty} pièces)</span>}
            </CardContent>
          </Card>
        )}

        {canSeeProfit && (
          <Card><CardHeader><CardTitle>Bénéfice</CardTitle></CardHeader><CardContent className="text-xl font-semibold">{money(totals.profit)}</CardContent></Card>
        )}

        {canSeeProfit && (
          <Card>
            <CardHeader><CardTitle>Marge Bénéficiaire %</CardTitle></CardHeader>
            <CardContent className="text-xl font-semibold">
              {totals.expectedSales > 0 ? ((totals.profit / totals.expectedSales) * 100).toFixed(2) + " %" : "0.00 %"}
            </CardContent>
          </Card>
        )}
      </div>
      {!canSeeFinancials && !canSeeProfit && (
        <div className="text-sm text-muted-foreground">
          Les indicateurs financiers sont masqués pour votre compte.
        </div>
      )}

      {/* Table */}
      {!canSeeFinancials ? (
        <div className="rounded-md border bg-muted/30 p-4 text-sm text-muted-foreground">
          Les montants comptables sont masqués pour votre compte. Contactez un administrateur pour activer l'accès.
        </div>
      ) : (
        <div className="rounded-md border bg-muted/30 overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-muted">
              <tr>
                <th className="p-2 text-left">Accessoire</th>
                <th className="p-2 text-right">Qté</th>
                <th className="p-2 text-right">Stock dispo</th>
                <th className="p-2 text-right">Qté à acheter</th>
                <th className="p-2 text-right">PU Achat</th>
                <th className="p-2 text-right">Cash Nécessaire</th>
                <th className="p-2 text-right">PU Vente</th>
                <th className="p-2 text-right">CA Ventes</th>
                {canSeeProfit && <th className="p-2 text-right">Bénéfice</th>}
                {canSeeProfit && <th className="p-2 text-right">Marge %</th>}
                <th className="p-2 text-right">État</th>
              </tr>
            </thead>
            <tbody>
              {filtered().length === 0 ? (
                <tr><td colSpan={tableColSpan} className="p-4 text-center text-muted-foreground">{loading ? "Chargement..." : "Aucun élément"}</td></tr>
              ) : filtered().map((i) => (
                <tr key={i.name} className="border-t">
                  <td className="p-2">{i.name}</td>
                  <td className="p-2 text-right">{i.pendingQty}</td>
                  <td className="p-2 text-right">{i.stockAvailable ?? 0}</td>
                  <td className="p-2 text-right">{i.qtyToBuy ?? i.pendingQty}</td>
                  <td className="p-2 text-right">{money(i.buyPrice)}</td>
                  <td className="p-2 text-right">{money(i.requiredCash)}</td>
                  <td className="p-2 text-right">{money(i.sellPrice)}</td>
                  <td className="p-2 text-right">{money(i.expectedSales)}</td>
                  {canSeeProfit && <td className="p-2 text-right">{money(i.profit)}</td>}
                  {canSeeProfit && (
                    <td className="p-2 text-right">
                      {Number.isFinite(i.marginPct) ? i.marginPct.toFixed(2) + " %" : "—"}
                    </td>
                  )}
                  <td className="p-2 text-right">
                    {(i.qtyToBuy ?? 0) <= 0
                      ? <Badge variant="secondary">Couvert par stock</Badge>
                      : (i.buyPrice || 0) > 0
                        ? <Badge variant="secondary">OK</Badge>
                        : <Badge variant="destructive">A compléter</Badge>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Dialog open={exportOpen} onOpenChange={setExportOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Exporter la comptabilité</DialogTitle>
            <DialogDescription>Les filtres (statut, dates) actuels seront appliqués au fichier Excel.</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
              {exportFieldOptions.map((f) => (
                <label key={f.key} className={`flex items-center gap-2 text-sm ${f.disabled ? "opacity-60" : ""}`}>
                  <Checkbox
                    checked={exportFields.includes(f.key)}
                    onCheckedChange={() => toggleExportField(f.key)}
                    disabled={!!f.disabled}
                  />
                  <span>{f.label}</span>
                </label>
              ))}
            </div>
            <div className="rounded-md border bg-muted/40 p-3 text-xs text-muted-foreground">
              Statut : {status} • Période : {from || "—"} → {to || "—"}. En-têtes colorées, ligne Total et formats devise/%. 
            </div>
          </div>
          <DialogFooter className="flex flex-row items-center justify-end gap-2">
            <Button variant="ghost" onClick={() => setExportOpen(false)} disabled={exporting}>Annuler</Button>
            <Button onClick={exportExcel} disabled={exporting || exportFields.length === 0}>
              {exporting ? "Export en cours..." : "Exporter"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
