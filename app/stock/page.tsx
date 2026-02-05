"use client"

import { useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { Header } from "@/components/header"
import { useAuth } from "@/components/auth-provider"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Badge } from "@/components/ui/badge"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { addStockEntry, exportStockExcel, getAccessories, getStockMovements, getStockSummary } from "@/lib/storage"
import type { Accessory, StockItemSummary, StockMovement } from "@/lib/types"
import { ArrowLeft, Loader2, PackagePlus, RefreshCcw, ChevronLeft, ChevronRight, FileDown } from "lucide-react"

function formatDateTime(s?: string | null) {
  if (!s) return "—"
  const d = new Date(s)
  if (isNaN(d.getTime())) return "—"
  return d.toLocaleString("fr-DZ", { dateStyle: "medium", timeStyle: "short" })
}

export default function StockPage() {
  const { isAuthenticated, user } = useAuth()
  const router = useRouter()

  const caps = user?.capabilities || []
  const canView = caps.includes("stock:read")
  const canManage = caps.includes("stock:write")
  const ALL_MOVEMENT_FILTER = "__all__"

  const [loading, setLoading] = useState(true)
  const [movementLoading, setMovementLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [success, setSuccess] = useState<string | null>(null)
  const [summary, setSummary] = useState<StockItemSummary[]>([])
  const [movements, setMovements] = useState<StockMovement[]>([])
  const [movementsTotal, setMovementsTotal] = useState(0)
  const [movementPage, setMovementPage] = useState(1)
  const [pageSize, setPageSize] = useState(10)
  const [movementFilter, setMovementFilter] = useState<string>(ALL_MOVEMENT_FILTER)
  const [stockSearch, setStockSearch] = useState("")
  const [stockFilter, setStockFilter] = useState<"all" | "low" | "zero">("all")
  const [accessories, setAccessories] = useState<Accessory[]>([])

  const [form, setForm] = useState({
    accessoryId: "",
    customName: "",
    qty: "",
    unitCost: "",
    note: "",
  })

  const [exportOpen, setExportOpen] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [exportFilter, setExportFilter] = useState<"all" | "available" | "low" | "zero">("all")

  useEffect(() => {
    if (isAuthenticated === false) router.replace("/")
  }, [isAuthenticated, router])

  const loadMovements = async (page = 1, filter = movementFilter, customPageSize?: number) => {
    if (!canView) return
    const nextFilter = filter === "" || filter == null ? ALL_MOVEMENT_FILTER : filter
    setMovementLoading(true)
    try {
      const size = customPageSize || pageSize
      const offset = (page - 1) * size
      const res = await getStockMovements({
        limit: size,
        offset,
        nameKey: nextFilter === ALL_MOVEMENT_FILTER ? undefined : nextFilter,
      })
      setMovements(res.items || [])
      setMovementsTotal(res.total || 0)
      setMovementPage(page)
      setMovementFilter(nextFilter)
    } catch (e: any) {
      setError(e?.message || "Impossible de charger les mouvements")
    } finally {
      setMovementLoading(false)
    }
  }

  const reloadAll = async (page = 1, filter = movementFilter) => {
    if (!canView) return
    setLoading(true)
    setError(null)
    try {
      const [sum, acc] = await Promise.all([
        getStockSummary(),
        getAccessories(),
      ])
      setSummary(sum)
      setAccessories(acc)
    } catch (e: any) {
      setError(e?.message || "Impossible de charger le stock")
    } finally {
      setLoading(false)
    }
    await loadMovements(page, filter === "" || filter == null ? ALL_MOVEMENT_FILTER : filter)
  }

  useEffect(() => {
    if (!canView) return
    reloadAll(1, ALL_MOVEMENT_FILTER)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canView])

  useEffect(() => {
    setExportFilter(stockFilter)
  }, [stockFilter])

  const sortedAccessories = useMemo(
    () => [...accessories].sort((a, b) => a.name.localeCompare(b.name)),
    [accessories]
  )
  const sortedSummary = useMemo(
    () => [...summary].sort((a, b) => {
      const sa = Number(b.stock) || 0
      const sb = Number(a.stock) || 0
      if (sa !== sb) return sa - sb
      return a.name.localeCompare(b.name)
    }),
    [summary]
  )
  const filteredSummary = useMemo(() => {
    const term = stockSearch.trim().toLowerCase()
    return sortedSummary.filter((row) => {
      const stock = Number(row.stock) || 0
      if (stockFilter === "low" && !(stock > 0 && stock <= 2)) return false
      if (stockFilter === "zero" && stock > 0) return false
      if (term && !row.name.toLowerCase().includes(term)) return false
      return true
    })
  }, [sortedSummary, stockSearch, stockFilter])

  const stockStats = useMemo(() => {
    const totalItems = summary.length
    const inStock = summary.filter((s) => (Number(s.stock) || 0) > 0).length
    const lowStock = summary.filter((s) => {
      const st = Number(s.stock) || 0
      return st > 0 && st <= 2
    }).length
    const zeroStock = summary.filter((s) => (Number(s.stock) || 0) <= 0).length
    return { totalItems, inStock, lowStock, zeroStock }
  }, [summary])

  const movementFilterLabel = useMemo(() => {
    if (!movementFilter || movementFilter === ALL_MOVEMENT_FILTER) return ""
    const found = summary.find((s) => (s.nameKey || s.name || "").toLowerCase() === movementFilter.toLowerCase())
    return found?.name || movementFilter
  }, [movementFilter, summary])

  const handleExportStock = async () => {
    if (!canView) return
    setError(null)
    setExporting(true)
    try {
      const blob = await exportStockExcel({ filter: exportFilter })
      const url = URL.createObjectURL(blob)
      const a = document.createElement("a")
      a.href = url
      a.download = `stock_${new Date().toISOString().slice(0, 10)}.xlsx`
      a.click()
      URL.revokeObjectURL(url)
      setExportOpen(false)
    } catch (e: any) {
      setError(e?.message || "Impossible d'exporter le stock")
    } finally {
      setExporting(false)
    }
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!canManage) return
    if (saving) return
    setError(null)
    setSuccess(null)

    const qty = Number(form.qty)
    if (!Number.isFinite(qty) || qty <= 0) {
      setError("Saisissez une quantité valide")
      return
    }

    const accessoryId = form.accessoryId ? Number(form.accessoryId) : undefined
    const customName = form.customName.trim()
    if (!accessoryId && !customName) {
      setError("Choisissez un accessoire ou saisissez un nom")
      return
    }

    try {
      setSaving(true)
      await addStockEntry({
        accessoryId,
        accessoryName: customName || undefined,
        qty,
        unitCost: form.unitCost ? Number(form.unitCost) : undefined,
        note: form.note.trim() || undefined,
      })
      setSuccess("Entrée de stock ajoutée.")
      setForm({ accessoryId: "", customName: "", qty: "", unitCost: "", note: "" })

      const sum = await getStockSummary()
      setSummary(sum)
      await loadMovements(1, movementFilter)
    } catch (err: any) {
      setError(err?.message || "Impossible d'ajouter l'entrée")
    } finally {
      setSaving(false)
    }
  }

  if (!isAuthenticated) return null

  if (!canView) {
    return (
      <div className="min-h-screen bg-background">
        <Header />
        <main className="container mx-auto px-4 py-8">
          <Card>
            <CardHeader>
              <CardTitle>Accès refusé</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <p>Vous n'avez pas les droits pour consulter le stock.</p>
              <Button asChild>
                <Link href="/dashboard">
                  <ArrowLeft className="h-4 w-4 mr-2" />
                  Retour au tableau de bord
                </Link>
              </Button>
            </CardContent>
          </Card>
        </main>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-background">
      <Header />
      <main className="container mx-auto px-4 py-8 space-y-6">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h1 className="text-3xl font-bold">Gestion du stock accessoires</h1>
            <p className="text-muted-foreground">
              Ajoutez les achats réalisés par les utilisateurs secondaires et suivez le stock disponible.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="secondary" size="sm" onClick={() => setExportOpen(true)}>
              <FileDown className="h-4 w-4 mr-2" />
              Exporter Excel
            </Button>
            <Button variant="outline" size="sm" onClick={() => {
              reloadAll(movementPage, movementFilter)
            }}>
              <RefreshCcw className="h-4 w-4 mr-2" />
              Rafraîchir
            </Button>
          </div>
        </div>

        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        {success && (
          <Alert>
            <AlertDescription>{success}</AlertDescription>
          </Alert>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {canManage && (
            <Card>
              <CardHeader className="flex flex-row items-center justify-between">
                <CardTitle>Entrée de stock (achat)</CardTitle>
                <PackagePlus className="h-5 w-5 text-muted-foreground" />
              </CardHeader>
              <CardContent>
                <form className="space-y-4" onSubmit={handleSubmit}>
                  <div className="space-y-2">
                    <Label>Accessoire</Label>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                      <Select
                        value={form.accessoryId}
                        onValueChange={(v) => setForm((s) => ({ ...s, accessoryId: v, customName: "" }))}
                      >
                        <SelectTrigger>
                          <SelectValue placeholder="Choisir dans le catalogue" />
                        </SelectTrigger>
                        <SelectContent>
                          {sortedAccessories.map((a) => (
                            <SelectItem key={a.id} value={String(a.id)}>
                              {a.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <Input
                        placeholder="Ou saisir un nouveau nom"
                        value={form.customName}
                        onChange={(e) => setForm((s) => ({ ...s, customName: e.target.value, accessoryId: "" }))}
                      />
                    </div>
                    <p className="text-xs text-muted-foreground">
                      Choisissez un accessoire existant ou renseignez un nom libre si l'article n'est pas au catalogue.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                    <div className="space-y-2">
                      <Label>Quantité achetée</Label>
                      <Input
                        type="number"
                        inputMode="numeric"
                        min="0"
                        step="1"
                        value={form.qty}
                        onChange={(e) => setForm((s) => ({ ...s, qty: e.target.value }))}
                        required
                      />
                    </div>
                    <div className="space-y-2">
                      <Label>Coût unitaire (optionnel)</Label>
                      <Input
                        type="number"
                        inputMode="decimal"
                        min="0"
                        step="0.01"
                        value={form.unitCost}
                        onChange={(e) => setForm((s) => ({ ...s, unitCost: e.target.value }))}
                      />
                    </div>
                    <div className="space-y-2">
                      <Label>Note</Label>
                      <Input
                        value={form.note}
                        onChange={(e) => setForm((s) => ({ ...s, note: e.target.value }))}
                        placeholder="Fournisseur, réf..."
                      />
                    </div>
                  </div>

                  <Button type="submit" className="w-full" disabled={saving}>
                    {saving ? (
                      <>
                        <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                        Enregistrement...
                      </>
                    ) : (
                      "Ajouter au stock"
                    )}
                  </Button>
                </form>
              </CardContent>
            </Card>
          )}

          <Card className="h-full">
            <CardHeader className="flex flex-row items-center justify-between">
              <CardTitle>Aperçu stock</CardTitle>
              <Badge variant="secondary">{stockStats.totalItems} suivis</Badge>
            </CardHeader>
            <CardContent className="grid grid-cols-2 gap-3">
              <div className="rounded-md border p-3">
                <div className="text-xs text-muted-foreground">Articles avec stock &gt; 0</div>
                <div className="text-xl font-semibold">{stockStats.inStock}</div>
              </div>
              <div className="rounded-md border p-3">
                <div className="text-xs text-muted-foreground">Ruptures (stock ≤ 0)</div>
                <div className="text-xl font-semibold text-destructive">{stockStats.zeroStock}</div>
              </div>
              <div className="rounded-md border p-3">
                <div className="text-xs text-muted-foreground">Stocks bas (≤ 2)</div>
                <div className="text-xl font-semibold">{stockStats.lowStock}</div>
              </div>
              <div className="rounded-md border p-3">
                <div className="text-xs text-muted-foreground">Articles suivis</div>
                <div className="text-xl font-semibold">{stockStats.totalItems}</div>
              </div>
            </CardContent>
          </Card>
        </div>

        <Card>
          <CardHeader className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
            <div>
              <CardTitle>Stock disponible</CardTitle>
              <span className="text-sm text-muted-foreground">{filteredSummary.length} lignes affichées</span>
            </div>
            <div className="flex flex-wrap gap-2">
              <Input
                placeholder="Rechercher un accessoire..."
                value={stockSearch}
                onChange={(e) => setStockSearch(e.target.value)}
                className="w-60"
              />
              <Select value={stockFilter} onValueChange={(v: any) => setStockFilter(v)}>
                <SelectTrigger className="w-40">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Tous</SelectItem>
                  <SelectItem value="low">Stock bas (≤ 2)</SelectItem>
                  <SelectItem value="zero">Rupture (≤ 0)</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </CardHeader>
          <CardContent>
            {loading ? (
              <div className="text-sm text-muted-foreground">Chargement...</div>
            ) : filteredSummary.length === 0 ? (
              <div className="text-sm text-muted-foreground">Aucune entrée de stock pour le moment.</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-muted">
                    <tr>
                      <th className="p-2 text-left">Accessoire</th>
                      <th className="p-2 text-right">Stock</th>
                      <th className="p-2 text-right">Entrées</th>
                      <th className="p-2 text-right">Sorties</th>
                      <th className="p-2 text-right">Prix achat</th>
                      <th className="p-2 text-right">Prix vente</th>
                      <th className="p-2 text-right">Dernier mouvement</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredSummary.map((row) => {
                      const stock = Number(row.stock) || 0
                      const buying = row.buyingPrice != null ? Number(row.buyingPrice) : null
                      const price = row.price != null ? Number(row.price) : null
                      const low = stock <= 2
                      return (
                        <tr
                          key={row.nameKey || row.name}
                          className="border-t hover:bg-muted/40 cursor-pointer"
                          onClick={() => loadMovements(1, row.nameKey || row.name || ALL_MOVEMENT_FILTER)}
                          title="Voir les mouvements de cet article"
                        >
                          <td className="p-2">{row.name}</td>
                          <td className="p-2 text-right">
                            <Badge variant={stock <= 0 ? "destructive" : low ? "secondary" : "outline"}>
                              {stock}
                            </Badge>
                          </td>
                          <td className="p-2 text-right">{Number(row.incoming) || 0}</td>
                          <td className="p-2 text-right">{Number(row.outgoing) || 0}</td>
                          <td className="p-2 text-right text-muted-foreground">
                            {buying != null ? `${buying}` : "—"}
                          </td>
                          <td className="p-2 text-right text-muted-foreground">
                            {price != null ? `${price}` : "—"}
                          </td>
                          <td className="p-2 text-right text-muted-foreground">{formatDateTime(row.lastMovementAt)}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
                <p className="text-xs text-muted-foreground mt-2">Cliquer sur une ligne pour filtrer les mouvements dessous.</p>
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
            <div className="space-y-1">
              <CardTitle>Mouvements</CardTitle>
              <p className="text-sm text-muted-foreground">
                {movementFilter !== ALL_MOVEMENT_FILTER ? `Filtré sur ${movementFilterLabel}` : "Derniers mouvements"}
              </p>
            </div>
            <div className="flex flex-wrap gap-2 items-center">
              <Select
                value={movementFilter}
                onValueChange={(v) => loadMovements(1, v)}
              >
                <SelectTrigger className="w-64">
                  <SelectValue placeholder="Filtrer par accessoire" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL_MOVEMENT_FILTER}>Tous les accessoires</SelectItem>
                  {sortedSummary.map((r) => {
                    const value = r.nameKey || r.name
                    if (!value) return null
                    return (
                      <SelectItem key={value} value={value}>{r.name}</SelectItem>
                    )
                  })}
                </SelectContent>
              </Select>
              {movementFilter !== ALL_MOVEMENT_FILTER && (
                <Button variant="ghost" size="sm" onClick={() => loadMovements(1, ALL_MOVEMENT_FILTER)}>
                  Effacer le filtre
                </Button>
              )}
            </div>
          </CardHeader>
          <CardContent className="space-y-3">
            {movementLoading ? (
              <div className="text-sm text-muted-foreground">Chargement...</div>
            ) : movements.length === 0 ? (
              <div className="text-sm text-muted-foreground">Aucun mouvement enregistré.</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-muted">
                    <tr>
                      <th className="p-2 text-left">Date</th>
                      <th className="p-2 text-left">Accessoire</th>
                      <th className="p-2 text-right">Qté</th>
                      <th className="p-2 text-right">Coût</th>
                      <th className="p-2 text-left">Source</th>
                      <th className="p-2 text-left">Utilisateur</th>
                      <th className="p-2 text-left">Note</th>
                    </tr>
                  </thead>
                  <tbody>
                    {movements.map((m) => {
                      const incoming = (Number(m.qty) || 0) > 0
                      const qty = Number(m.qty) || 0
                      return (
                        <tr key={m.id ?? `${m.nameKey}-${m.createdAt}-${m.qty}`} className="border-t">
                          <td className="p-2">{formatDateTime(m.createdAt)}</td>
                          <td className="p-2">{m.accessoryName || m.nameKey || "—"}</td>
                          <td className={`p-2 text-right ${incoming ? "text-green-600" : "text-red-600"}`}>
                            {incoming ? "+" : "-"}{Math.abs(qty)}
                          </td>
                          <td className="p-2 text-right text-muted-foreground">
                            {m.unitCost != null ? Number(m.unitCost) : "—"}
                          </td>
                          <td className="p-2 text-left text-muted-foreground">
                            {m.sourceType === "order-delivery" ? "Auto déstockage" : "Entrée manuelle"}
                          </td>
                          <td className="p-2 text-left text-muted-foreground">{m.createdBy || "—"}</td>
                          <td className="p-2 text-left text-muted-foreground">{m.note || "—"}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => loadMovements(Math.max(1, movementPage - 1), movementFilter)}
                  disabled={movementPage <= 1 || movementLoading}
                >
                  <ChevronLeft className="h-4 w-4" /> Précédent
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => loadMovements(movementPage + 1, movementFilter)}
                  disabled={movementLoading || movementPage * pageSize >= movementsTotal}
                >
                  Suivant <ChevronRight className="h-4 w-4" />
                </Button>
              </div>
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                Page {movementPage} • {movementsTotal} mouvements
                <Select value={String(pageSize)} onValueChange={(v) => {
                  const nextSize = Number(v) || 10
                  setPageSize(nextSize)
                  loadMovements(1, movementFilter, nextSize)
                }}>
                  <SelectTrigger className="w-24">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="10">10</SelectItem>
                    <SelectItem value="20">20</SelectItem>
                    <SelectItem value="50">50</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
          </CardContent>
        </Card>
      </main>

      <Dialog open={exportOpen} onOpenChange={setExportOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Exporter le stock en Excel</DialogTitle>
            <DialogDescription>Sélectionnez le filtre avant de générer le fichier.</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label className="text-sm">Filtre</Label>
              <RadioGroup value={exportFilter} onValueChange={(v) => setExportFilter(v as any)}>
                <label className="flex items-center gap-2 text-sm">
                  <RadioGroupItem value="all" /> Tous les articles
                </label>
                <label className="flex items-center gap-2 text-sm">
                  <RadioGroupItem value="available" /> Stock disponible (&gt; 0)
                </label>
                <label className="flex items-center gap-2 text-sm">
                  <RadioGroupItem value="low" /> Stock bas (1 à 2)
                </label>
                <label className="flex items-center gap-2 text-sm">
                  <RadioGroupItem value="zero" /> Rupture (≤ 0)
                </label>
              </RadioGroup>
            </div>
            <div className="rounded-md border bg-muted/40 p-3 text-xs text-muted-foreground">
              Le fichier inclut la valeur stock (prix d&apos;achat x stock) et une ligne Total. En-têtes colorées pour une lecture rapide.
            </div>
          </div>
          <DialogFooter className="flex flex-row items-center justify-end gap-2">
            <Button variant="ghost" onClick={() => setExportOpen(false)} disabled={exporting}>Annuler</Button>
            <Button onClick={handleExportStock} disabled={exporting}>
              {exporting ? (
                <>
                  <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                  Export...
                </>
              ) : (
                "Exporter"
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
