// app/kpi/page.tsx
"use client"

import * as React from "react"
import { useRouter } from "next/navigation"
import { Header } from "@/components/header"
import { useAuth } from "@/components/auth-provider"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Badge } from "@/components/ui/badge"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { getKpiSales, getKpiDelivery } from "@/lib/storage"
import type { KpiSalesResponse, KpiDeliveryResponse, KpiSalesGroup, KpiDeliveryGroup } from "@/lib/types"
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  LineChart,
  Line,
  CartesianGrid,
  XAxis,
  YAxis,
  Tooltip,
  Legend,
} from "recharts"
import { Loader2, Download, RefreshCcw, Calendar, LineChart as LineIcon, PackageSearch, Clock3, TrendingUp } from "lucide-react"

const money = (n?: number) =>
  (Number(n) || 0).toLocaleString("fr-DZ", { maximumFractionDigits: 0 }) + " DZD"
const numberFmt = (n?: number) => (Number(n) || 0).toLocaleString("fr-DZ")
const pct = (n?: number) => `${(Number(n) || 0).toFixed(1)}%`

function defaultRange() {
  const today = new Date()
  const to = today.toISOString().slice(0, 10)
  const fromDate = new Date(today.getTime() - 89 * 24 * 60 * 60 * 1000)
  const from = fromDate.toISOString().slice(0, 10)
  return { from, to }
}

function downloadTable(
  name: string,
  rows: any[],
  columns: Array<{ key: string; label: string; formatter?: (v: any, row: any) => string }>,
  format: "csv" | "excel" = "csv",
) {
  if (!rows?.length) return
  const header = columns.map((c) => `"${c.label.replace(/"/g, '""')}"`).join(",")
  const body = rows
    .map((row) =>
      columns
        .map((c) => {
          const raw = c.formatter ? c.formatter((row as any)[c.key], row) : (row as any)[c.key]
          const val = raw == null ? "" : String(raw)
          return `"${val.replace(/"/g, '""')}"`
        })
        .join(","),
    )
    .join("\n")
  const mime = format === "excel" ? "application/vnd.ms-excel" : "text/csv;charset=utf-8;"
  const ext = format === "excel" ? "xls" : "csv"
  const blob = new Blob([`${header}\n${body}`], { type: mime })
  const url = URL.createObjectURL(blob)
  const a = document.createElement("a")
  a.href = url
  a.download = `${name}.${ext}`
  a.click()
  URL.revokeObjectURL(url)
}

export default function KpiPage() {
  const router = useRouter()
  const { user, isAuthenticated } = useAuth()

  const caps = user?.capabilities || []
  const canViewKpi = user?.role === "super-admin" || caps.includes("kpi:view") || caps.includes("kpi:financials") || caps.includes("kpi:profit")
  const canSeeFinancials = user?.role === "super-admin" || caps.includes("kpi:financials") || caps.includes("kpi:profit")
  const canSeeProfit = user?.role === "super-admin" || caps.includes("kpi:profit")

  const [from, setFrom] = React.useState(defaultRange().from)
  const [to, setTo] = React.useState(defaultRange().to)
  const [seller, setSeller] = React.useState("")
  const [accessory, setAccessory] = React.useState("")
  const [appliedFrom, setAppliedFrom] = React.useState(defaultRange().from)
  const [appliedTo, setAppliedTo] = React.useState(defaultRange().to)
  const [appliedSeller, setAppliedSeller] = React.useState("")
  const [appliedAccessory, setAppliedAccessory] = React.useState("")
  const [groupBy, setGroupBy] = React.useState<KpiSalesGroup>("accessory")
  const [deliveryGroup, setDeliveryGroup] = React.useState<KpiDeliveryGroup>("month")
  const [top, setTop] = React.useState<number>(8)
  const [sales, setSales] = React.useState<KpiSalesResponse | null>(null)
  const [delivery, setDelivery] = React.useState<KpiDeliveryResponse | null>(null)
  const [loading, setLoading] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)

  const loadData = React.useCallback(async () => {
    if (!canViewKpi) return
    setLoading(true)
    setError(null)
    try {
      const [s, d] = await Promise.all([
        getKpiSales({
          from: appliedFrom,
          to: appliedTo,
          seller: appliedSeller || undefined,
          accessory: appliedAccessory || undefined,
          groupBy,
          top,
        }),
        getKpiDelivery({
          from: appliedFrom,
          to: appliedTo,
          seller: appliedSeller || undefined,
          accessory: appliedAccessory || undefined,
          groupBy: deliveryGroup,
          top,
        }),
      ])
      setSales(s)
      setDelivery(d)
    } catch (e: any) {
      setError(e?.message || "Impossible de charger les KPIs")
    } finally {
      setLoading(false)
    }
  }, [appliedAccessory, appliedFrom, appliedSeller, appliedTo, canViewKpi, deliveryGroup, groupBy, top])

  React.useEffect(() => {
    if (isAuthenticated === false) router.replace("/")
  }, [isAuthenticated, router])

  React.useEffect(() => {
    if (!canViewKpi) return
    loadData()
  }, [canViewKpi, loadData])

  const handleReset = () => {
    const range = defaultRange()
    setFrom(range.from)
    setTo(range.to)
    setSeller("")
    setAccessory("")
    setAppliedFrom(range.from)
    setAppliedTo(range.to)
    setAppliedSeller("")
    setAppliedAccessory("")
    setTop(8)
    setGroupBy("accessory")
    setDeliveryGroup("month")
  }

  if (!canViewKpi) {
    return (
      <div className="min-h-screen bg-background">
        <Header />
        <main className="container mx-auto px-4 py-10">
          <Card className="max-w-2xl mx-auto">
            <CardHeader>
              <CardTitle>AccÃ¨s limitÃ©</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-muted-foreground">
                Vous n&apos;avez pas les droits <Badge variant="secondary">kpi:view</Badge>. Demandez un accès à un administrateur.
              </p>
            </CardContent>
          </Card>
        </main>
      </div>
    )
  }

  const salesRows = sales?.groups.rows || []
  const salesLabelKey = sales?.groups.type === "seller" ? "seller" : sales?.groups.type === "month" ? "month" : "name"
  const salesValueKey = canSeeFinancials
    ? "revenue"
    : sales?.groups.type === "seller"
      ? "orders"
      : sales?.groups.type === "month"
        ? "items"
        : "qty"

  const deliveryRows = delivery?.groups.rows || []
  const deliveryLabelKey = delivery?.groups.type === "seller" ? "seller" : "month"

  return (
    <div className="min-h-screen bg-background">
      <Header />
      <main className="container mx-auto px-4 py-8 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-3xl font-bold">KPIs</h1>
            <p className="text-muted-foreground">
              Fenêtre par défaut : 90 jours. Filtrez par vendeur ou accessoire et basculez les regroupements.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={handleReset} disabled={loading}>
              <RefreshCcw className="h-4 w-4 mr-2" />
              RÃ©initialiser
            </Button>
            <Button
              size="sm"
              disabled={loading}
              onClick={() => {
                setAppliedFrom(from)
                setAppliedTo(to)
                setAppliedSeller(seller.trim())
                setAppliedAccessory(accessory.trim())
              }}
            >
              {loading ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Calendar className="h-4 w-4 mr-2" />}
              Appliquer les filtres
            </Button>
          </div>
        </div>

        <Card>
          <CardHeader>
            <CardTitle>Filtres</CardTitle>
          </CardHeader>
          <CardContent className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            <div className="space-y-2">
              <label className="text-sm font-medium text-muted-foreground">Du</label>
              <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium text-muted-foreground">Au</label>
              <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium text-muted-foreground">Vendeur</label>
              <Input placeholder="Nom vendeur" value={seller} onChange={(e) => setSeller(e.target.value)} />
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium text-muted-foreground">Accessoire (recherche)</label>
              <Input placeholder="Ex: pare-choc" value={accessory} onChange={(e) => setAccessory(e.target.value)} />
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium text-muted-foreground">Regroupement ventes</label>
              <Select value={groupBy} onValueChange={(v) => setGroupBy(v as KpiSalesGroup)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="accessory">Par accessoire</SelectItem>
                  <SelectItem value="seller">Par vendeur</SelectItem>
                  <SelectItem value="month">Par mois</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium text-muted-foreground">Regroupement livraisons</label>
              <Select value={deliveryGroup} onValueChange={(v) => setDeliveryGroup(v as KpiDeliveryGroup)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="month">Par mois</SelectItem>
                  <SelectItem value="seller">Par vendeur</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium text-muted-foreground">Top N</label>
              <Input
                type="number"
                min={3}
                max={20}
                value={top}
                onChange={(e) => setTop(Math.max(3, Math.min(20, Number(e.target.value) || 0)))}
              />
            </div>
          </CardContent>
        </Card>

        {error && (
          <Card className="border-destructive">
            <CardContent className="py-3 text-destructive">{error}</CardContent>
          </Card>
        )}

        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          <StatCard label="Commandes" value={numberFmt(sales?.totals.orders)} icon={<PackageSearch className="h-4 w-4" />} />
          <StatCard label="Articles" value={numberFmt(sales?.totals.items)} icon={<PackageSearch className="h-4 w-4" />} />
          <StatCard label="Taux de livraison" value={pct(delivery?.totals.deliveryRate || sales?.totals.deliveryRate)} icon={<LineIcon className="h-4 w-4" />} />
          <StatCard label="Delai moyen" value={delivery?.totals.avgDaysToDeliver != null ? `${delivery?.totals.avgDaysToDeliver?.toFixed(1)} j` : "—"} icon={<Clock3 className="h-4 w-4" />} />
          {canSeeFinancials && (
            <>
              <StatCard label="Chiffre d'affaires" value={money(sales?.totals.revenue)} icon={<LineIcon className="h-4 w-4" />} />
              <StatCard label="Panier moyen" value={money(sales?.totals.aov)} icon={<LineIcon className="h-4 w-4" />} />
              <StatCard label="Cash Ã  prÃ©voir" value={money(sales?.totals.cashToFulfill)} icon={<LineIcon className="h-4 w-4" />} />
            </>
          )}
          {canSeeProfit && (
            <>
              <StatCard label="Profit" value={money(sales?.totals.profit)} icon={<TrendingUp className="h-4 w-4" />} />
              <StatCard label="Marge" value={pct(sales?.totals.marginPct)} icon={<TrendingUp className="h-4 w-4" />} />
            </>
          )}
        </div>

        <Tabs defaultValue="sales" className="space-y-4">
          <TabsList>
            <TabsTrigger value="sales">Ventes</TabsTrigger>
            <TabsTrigger value="delivery">Livraisons</TabsTrigger>
          </TabsList>
          <TabsContent value="sales" className="space-y-4">
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <Card>
              <CardHeader className="flex flex-row items-center justify-between">
                  <div>
                    <CardTitle>Vue {groupBy === "seller" ? "par vendeur" : groupBy === "month" ? "par mois" : "par accessoire"}</CardTitle>
                    <p className="text-xs text-muted-foreground">Top {top} selon le regroupement choisi</p>
                  </div>
                  <ExportMenu
                    name={`kpi_${groupBy}`}
                    rows={salesRows}
                    columns={[
                      { key: salesLabelKey, label: "LibellÃ©" },
                      { key: "orders", label: "Commandes" },
                      { key: "qty", label: "QtÃ©" },
                      { key: "revenue", label: "CA", formatter: (v) => (canSeeFinancials ? money(v) : "") },
                      { key: "profit", label: "Profit", formatter: (v) => (canSeeProfit ? money(v) : "") },
                      { key: "marginPct", label: "Marge %", formatter: (v) => (canSeeProfit ? pct(v) : "") },
                    ]}
                  />
                </CardHeader>
                <CardContent className="h-[320px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={salesRows}>
                      <CartesianGrid strokeDasharray="3 3" />
                      <XAxis dataKey={salesLabelKey} />
                      <YAxis />
                      <Tooltip formatter={(value: any, name: string) => {
                        if (name === "revenue" || name === "profit" || name === "cost") return money(Number(value))
                        if (name === "marginPct") return pct(Number(value))
                        return numberFmt(Number(value))
                      }} />
                      <Legend />
                      <Bar dataKey={salesValueKey} name={salesValueKey === "revenue" ? "CA" : salesValueKey === "orders" ? "Commandes" : "QtÃ©"} fill="#0f4c81" />
                      {canSeeProfit && <Bar dataKey="profit" name="Profit" fill="#10b981" />}
                    </BarChart>
                  </ResponsiveContainer>
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="flex flex-row items-center justify-between">
                  <div>
                    <CardTitle>Tendance mensuelle</CardTitle>
                    <p className="text-xs text-muted-foreground">CA et cash Ã  prÃ©voir</p>
                  </div>
                  {canSeeFinancials && sales?.cashToFulfill?.trend?.length ? (
                    <Badge variant="outline">Cash prévisionnel</Badge>
                  ) : null}
                </CardHeader>
                <CardContent className="h-[320px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={sales?.months || []}>
                      <CartesianGrid strokeDasharray="3 3" />
                      <XAxis dataKey="month" />
                      <YAxis />
                      <Tooltip formatter={(value: any, name: string) => {
                        if (name === "revenue" || name === "profit") return money(Number(value))
                        if (name === "marginPct") return pct(Number(value))
                        return numberFmt(Number(value))
                      }} />
                      <Legend />
                      {canSeeFinancials ? <Line type="monotone" dataKey="revenue" stroke="#0f4c81" name="CA" /> : <Line type="monotone" dataKey="qty" stroke="#0f4c81" name="QtÃ©" />}
                      {canSeeProfit && <Line type="monotone" dataKey="profit" stroke="#10b981" name="Profit" />}
                    </LineChart>
                  </ResponsiveContainer>
                  {canSeeFinancials && sales?.cashToFulfill?.trend?.length ? (
                    <div className="mt-3 text-xs text-muted-foreground">
                      Cash à prévoir (non livrés) : {money(sales.cashToFulfill.total)}
                    </div>
                  ) : null}
                </CardContent>
              </Card>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <DataTable
                title="Top accessoires"
                rows={sales?.topAccessories || []}
                labelKey="name"
                canSeeFinancials={canSeeFinancials}
                canSeeProfit={canSeeProfit}
                exportName="top_accessoires"
              />
              <DataTable
                title="Top vendeurs"
                rows={sales?.topSellers || []}
                labelKey="seller"
                showQty={false}
                exportName="top_vendeurs"
              />
            </div>
          </TabsContent>

          <TabsContent value="delivery" className="space-y-4">
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <Card>
                <CardHeader className="flex flex-row items-center justify-between">
                  <div>
                    <CardTitle>Livraison ({deliveryGroup === "seller" ? "par vendeur" : "par mois"})</CardTitle>
                    <p className="text-xs text-muted-foreground">Livré vs en attente</p>
                  </div>
                  <ExportMenu
                    name={`livraison_${deliveryGroup}`}
                    rows={deliveryRows}
                    columns={[
                      { key: deliveryLabelKey, label: "LibellÃ©" },
                      { key: "orders", label: "Commandes" },
                      { key: "delivered", label: "LivrÃ©s" },
                      { key: "pending", label: "En attente" },
                      { key: "deliveryRate", label: "Taux", formatter: (v) => pct(v) },
                    ]}
                  />
                </CardHeader>
                <CardContent className="h-[320px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={deliveryRows}>
                      <CartesianGrid strokeDasharray="3 3" />
                      <XAxis dataKey={deliveryLabelKey} />
                      <YAxis />
                      <Tooltip formatter={(value: any, name: string) => numberFmt(Number(value))} />
                      <Legend />
                      <Bar dataKey="delivered" name="LivrÃ©s" stackId="a" fill="#10b981" />
                      <Bar dataKey="pending" name="En attente" stackId="a" fill="#f97316" />
                    </BarChart>
                  </ResponsiveContainer>
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle>Livraisons réalisées (timeline)</CardTitle>
                </CardHeader>
                <CardContent className="h-[320px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={delivery?.deliveryTimeline || []}>
                      <CartesianGrid strokeDasharray="3 3" />
                      <XAxis dataKey="month" />
                      <YAxis />
                      <Tooltip formatter={(value: any) => numberFmt(Number(value))} />
                      <Legend />
                      <Line type="monotone" dataKey="delivered" stroke="#0f4c81" name="LivrÃ©s" />
                    </LineChart>
                  </ResponsiveContainer>
                </CardContent>
              </Card>
            </div>

            <Card>
              <CardHeader className="flex flex-row items-center justify-between">
                <CardTitle>Détails mensuels</CardTitle>
                <ExportMenu
                  name="livraison_mensuelle"
                  rows={delivery?.deliveryByMonth || []}
                  columns={[
                    { key: "month", label: "Mois" },
                    { key: "orders", label: "Commandes" },
                    { key: "delivered", label: "LivrÃ©s" },
                    { key: "pending", label: "En attente" },
                    { key: "deliveryRate", label: "Taux", formatter: (v) => pct(v) },
                  ]}
                />
              </CardHeader>
              <CardContent className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-left text-muted-foreground">
                      <th className="py-2">Mois</th>
                      <th className="py-2">Commandes</th>
                      <th className="py-2">Livrés</th>
                      <th className="py-2">En attente</th>
                      <th className="py-2">Taux</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(delivery?.deliveryByMonth || []).map((row) => (
                      <tr key={row.key} className="border-t">
                        <td className="py-2">{row.month}</td>
                        <td className="py-2">{numberFmt(row.orders)}</td>
                        <td className="py-2">{numberFmt(row.delivered)}</td>
                        <td className="py-2">{numberFmt(row.pending)}</td>
                        <td className="py-2">{pct(row.deliveryRate)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      </main>
    </div>
  )
}

function StatCard({ label, value, icon }: { label: string; value?: string | number | null; icon?: React.ReactNode }) {
  return (
    <Card>
      <CardContent className="pt-6">
        <div className="flex items-center justify-between">
          <div>
            <p className="text-xs text-muted-foreground">{label}</p>
            <p className="text-2xl font-semibold">{value ?? "—"}</p>
          </div>
          <div className="text-muted-foreground">{icon}</div>
        </div>
      </CardContent>
    </Card>
  )
}

function ExportMenu({
  name,
  rows,
  columns,
}: {
  name: string
  rows: any[]
  columns: Array<{ key: string; label: string; formatter?: (v: any, row: any) => string }>
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm">
          <Download className="h-4 w-4 mr-2" />
          Export
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onClick={() => downloadTable(name, rows || [], columns, "csv")}>CSV</DropdownMenuItem>
        <DropdownMenuItem onClick={() => downloadTable(name, rows || [], columns, "excel")}>Excel</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function DataTable({
  title,
  rows,
  labelKey,
  extraColumns,
  canSeeFinancials,
  canSeeProfit,
  exportName,
  showQty = true,
  showOrders = true,
}: {
  title: string
  rows: any[]
  labelKey: string
  extraColumns?: Array<{ key: string; label: string }>
  canSeeFinancials?: boolean
  canSeeProfit?: boolean
  exportName: string
  showQty?: boolean
  showOrders?: boolean
}) {
  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between">
        <CardTitle>{title}</CardTitle>
        <ExportMenu
          name={exportName}
          rows={rows || []}
          columns={[
            { key: labelKey, label: "LibellÃ©" },
            ...(extraColumns || []),
            ...(showQty ? [{ key: "qty", label: "QtÃ©" }] : []),
            ...(showOrders ? [{ key: "orders", label: "Commandes" }] : []),
            { key: "revenue", label: "CA", formatter: (v) => (canSeeFinancials ? money(v) : "") },
            { key: "profit", label: "Profit", formatter: (v) => (canSeeProfit ? money(v) : "") },
            { key: "marginPct", label: "Marge %", formatter: (v) => (canSeeProfit ? pct(v) : "") },
          ]}
        />
      </CardHeader>
      <CardContent className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-muted-foreground">
              <th className="py-2">Libellé</th>
              {extraColumns?.map((col) => (
                <th key={col.key} className="py-2">{col.label}</th>
              ))}
              {showQty && <th className="py-2">Qté</th>}
              {showOrders && <th className="py-2">Commandes</th>}
              {canSeeFinancials && <th className="py-2">CA</th>}
              {canSeeProfit && <th className="py-2">Profit</th>}
              {canSeeProfit && <th className="py-2">Marge</th>}
            </tr>
          </thead>
          <tbody>
            {(rows || []).map((row: any) => (
              <tr key={row.key || row[labelKey]} className="border-t">
                <td className="py-2">{row[labelKey]}</td>
                {extraColumns?.map((col) => (
                  <td key={col.key} className="py-2">{row[col.key] ?? "—"}</td>
                ))}
                {showQty && <td className="py-2">{numberFmt(row.qty ?? row.deliveredQty ?? 0)}</td>}
                {showOrders && <td className="py-2">{numberFmt(row.orders ?? 0)}</td>}
                {canSeeFinancials && <td className="py-2">{money(row.revenue)}</td>}
                {canSeeProfit && <td className="py-2">{money(row.profit)}</td>}
                {canSeeProfit && <td className="py-2">{pct(row.marginPct)}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </CardContent>
    </Card>
  )
}
