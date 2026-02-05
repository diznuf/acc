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
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Badge } from "@/components/ui/badge"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { addStockEntry, getAccessories, getStockMovements, getStockSummary } from "@/lib/storage"
import type { Accessory, StockItemSummary, StockMovement } from "@/lib/types"
import { ArrowLeft, Loader2, PackagePlus, RefreshCcw } from "lucide-react"

function formatDateTime(s?: string | null) {
  if (!s) return "—"
  const d = new Date(s)
  if (isNaN(d.getTime())) return "—"
  return d.toLocaleString("fr-DZ", { dateStyle: "medium", timeStyle: "short" })
}

export default function StockPage() {
  const { isAuthenticated, user } = useAuth()
  const router = useRouter()

  const canManage = user?.role === "primary" || user?.role === "secondary"

  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [success, setSuccess] = useState<string | null>(null)
  const [summary, setSummary] = useState<StockItemSummary[]>([])
  const [movements, setMovements] = useState<StockMovement[]>([])
  const [accessories, setAccessories] = useState<Accessory[]>([])

  const [form, setForm] = useState({
    accessoryId: "",
    customName: "",
    qty: "",
    unitCost: "",
    note: "",
  })

  useEffect(() => {
    if (isAuthenticated === false) router.replace("/")
  }, [isAuthenticated, router])

  useEffect(() => {
    if (!canManage) return
    let mounted = true
    ;(async () => {
      setLoading(true)
      setError(null)
      try {
        const [sum, moves, acc] = await Promise.all([
          getStockSummary(),
          getStockMovements({ limit: 50 }),
          getAccessories(),
        ])
        if (!mounted) return
        setSummary(sum)
        setMovements(moves)
        setAccessories(acc)
      } catch (e: any) {
        if (mounted) setError(e?.message || "Impossible de charger le stock")
      } finally {
        if (mounted) setLoading(false)
      }
    })()
    return () => { mounted = false }
  }, [canManage])

  if (!isAuthenticated) return null

  if (!canManage) {
    return (
      <div className="min-h-screen bg-background">
        <Header />
        <main className="container mx-auto px-4 py-8">
          <Card>
            <CardHeader>
              <CardTitle>Accès refusé</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <p>Seuls les utilisateurs primaires ou secondaires peuvent gérer le stock.</p>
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

  const sortedAccessories = useMemo(
    () => [...accessories].sort((a, b) => a.name.localeCompare(b.name)),
    [accessories]
  )
  const sortedSummary = useMemo(
    () => [...summary].sort((a, b) => a.name.localeCompare(b.name)),
    [summary]
  )

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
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

      const [sum, moves] = await Promise.all([
        getStockSummary(),
        getStockMovements({ limit: 50 }),
      ])
      setSummary(sum)
      setMovements(moves)
    } catch (err: any) {
      setError(err?.message || "Impossible d'ajouter l'entrée")
    } finally {
      setSaving(false)
    }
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
          <Button variant="outline" size="sm" onClick={() => {
            setLoading(true)
            setError(null)
            Promise.all([getStockSummary(), getStockMovements({ limit: 50 }), getAccessories()])
              .then(([sum, moves, acc]) => {
                setSummary(sum); setMovements(moves); setAccessories(acc)
              })
              .catch(() => setError("Impossible de rafraîchir le stock"))
              .finally(() => setLoading(false))
          }}>
            <RefreshCcw className="h-4 w-4 mr-2" />
            Rafraîchir
          </Button>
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

          <Card className="h-full">
            <CardHeader className="flex flex-row items-center justify-between">
              <CardTitle>Mouvements récents</CardTitle>
              <Badge variant="secondary">{movements.length} entrées</Badge>
            </CardHeader>
            <CardContent className="space-y-3">
              {loading ? (
                <div className="text-sm text-muted-foreground">Chargement...</div>
              ) : movements.length === 0 ? (
                <div className="text-sm text-muted-foreground">Aucun mouvement enregistré.</div>
              ) : (
                <div className="space-y-2">
                  {movements.slice(0, 8).map((m) => {
                    const incoming = (Number(m.qty) || 0) > 0
                    const qty = Number(m.qty) || 0
                    return (
                      <div key={m.id ?? `${m.nameKey}-${m.createdAt}-${m.qty}`} className="flex items-center justify-between rounded-md border p-3">
                        <div>
                          <div className="font-medium">{m.accessoryName || m.nameKey || "—"}</div>
                          <div className="text-xs text-muted-foreground">
                            {m.sourceType === "order-delivery" ? "Auto déstockage commande" : "Entrée manuelle"} • {formatDateTime(m.createdAt)}
                          </div>
                          {m.note && <div className="text-xs text-muted-foreground">{m.note}</div>}
                        </div>
                        <Badge variant={incoming ? "default" : "secondary"}>
                          {incoming ? "+" : "-"}
                          {Math.abs(qty)}
                        </Badge>
                      </div>
                    )
                  })}
                </div>
              )}
            </CardContent>
          </Card>
        </div>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <CardTitle>Stock disponible</CardTitle>
            <span className="text-sm text-muted-foreground">{sortedSummary.length} articles suivis</span>
          </CardHeader>
          <CardContent>
            {loading ? (
              <div className="text-sm text-muted-foreground">Chargement...</div>
            ) : sortedSummary.length === 0 ? (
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
                      <th className="p-2 text-right">Dernier mouvement</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sortedSummary.map((row) => {
                      const stock = Number(row.stock) || 0
                      return (
                        <tr key={row.nameKey || row.name} className="border-t">
                          <td className="p-2">{row.name}</td>
                          <td className="p-2 text-right">
                            <Badge variant={stock <= 0 ? "destructive" : "secondary"}>
                              {stock}
                            </Badge>
                          </td>
                          <td className="p-2 text-right">{Number(row.incoming) || 0}</td>
                          <td className="p-2 text-right">{Number(row.outgoing) || 0}</td>
                          <td className="p-2 text-right text-muted-foreground">{formatDateTime(row.lastMovementAt)}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>
      </main>
    </div>
  )
}
