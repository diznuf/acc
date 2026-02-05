"use client"

import * as React from "react"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { getAccessories } from "@/lib/storage"
import type { Accessory, OrderedAccessoryItem } from "@/lib/types"

function money(n: number) {
  return (Number(n) || 0).toLocaleString("fr-DZ", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " DZD"
}

type Row = {
  id: number
  name: string
  basePrice: number
  qty: number
  discountPct: number
  selected: boolean
  ghost?: boolean
  delivered?: boolean       // delivered in the saved order
  locked?: boolean          // delivered rows are locked (not editable, not uncheckable)
}

type Props = {
  open: boolean
  onClose: () => void
  onConfirm: (items: OrderedAccessoryItem[]) => void
  initialItems?: OrderedAccessoryItem[]
}

// per-session cache to avoid fetch storms when reopening
const accessoriesCache: { list: Accessory[] | null } = { list: null }

export function AccessoriesModal({ open, onClose, onConfirm, initialItems }: Props) {
  const [rows, setRows] = React.useState<Row[]>([])
  const [loading, setLoading] = React.useState(true)
  const [error, setError] = React.useState<string | null>(null)
  const [query, setQuery] = React.useState("")

  React.useEffect(() => {
    if (!open) return
    let mounted = true

    const seedFrom = (list: Accessory[]) => {
      const byId = new Map<number, OrderedAccessoryItem>()
      const byName = new Map<string, OrderedAccessoryItem>()
      ;(initialItems || []).forEach(i => {
        if (i?.id) byId.set(i.id, i)
        if (i?.name) byName.set(i.name, i)
      })

      const baseRows: Row[] = list.map((a) => {
        const init = byId.get(a.id) || byName.get(a.name)
        const delivered = !!init?.delivered
        return {
          id: a.id,
          name: a.name,
          basePrice: Number(a.price) || 0,
          qty: Math.max(0, Number(init?.qty) || 0),
          discountPct: Math.min(100, Math.max(0, Number(init?.discountPct) || 0)),
          selected: !!init && (Number(init?.qty) || 0) > 0,
          delivered,
          locked: delivered, // lock delivered lines
        }
      })

      // include legacy (not in catalog anymore) but present in initialItems
      const fetchedIds = new Set(baseRows.map(r => r.id))
      const legacyRows: Row[] = []
      ;(initialItems || []).forEach(i => {
        const exists = (i.id && fetchedIds.has(i.id)) || baseRows.some(r => r.name === i.name)
        if (!exists) {
          const delivered = !!i.delivered
          legacyRows.push({
            id: i.id || -Math.floor(Math.random() * 1e9),
            name: i.name,
            basePrice: Number(i.unitPrice) || 0,
            qty: Math.max(0, Number(i.qty) || 0),
            discountPct: Math.min(100, Math.max(0, Number(i.discountPct) || 0)),
            selected: (Number(i.qty) || 0) > 0,
            ghost: true,
            delivered,
            locked: delivered,
          })
        }
      })

      const next = [...legacyRows, ...baseRows]
      setRows(next)
    }

    ;(async () => {
      try {
        setLoading(true)
        setError(null)
        if (accessoriesCache.list) {
          seedFrom(accessoriesCache.list)
        } else {
          const list = await getAccessories()
          accessoriesCache.list = list
          seedFrom(list)
        }
      } catch (e: any) {
        setError(e?.message || "Erreur de chargement")
      } finally {
        if (mounted) setLoading(false)
      }
    })()

    return () => { mounted = false }
  }, [open, initialItems])

  const visible = React.useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return rows
    return rows.filter(r => r.name.toLowerCase().includes(q) || String(r.basePrice).includes(q))
  }, [rows, query])

  const selectedRows = rows.filter(r => (r.locked && r.delivered) || (r.selected && r.qty > 0))
  const total = selectedRows.reduce((sum, r) => sum + r.basePrice * r.qty * (1 - (r.discountPct || 0) / 100), 0)
  const selectedCount = selectedRows.length

  const setRow = (idx: number, patch: Partial<Row>) =>
    setRows(prev => prev.map((x, i) => (i === idx ? { ...x, ...patch } : x)))

  const bumpQty = (idx: number, delta: number) =>
    setRows(prev =>
      prev.map((x, i) => {
        if (i !== idx) return x
        if (x.locked) return x // no changes for delivered rows
        const nextQty = Math.max(0, (x.qty || 0) + delta)
        return { ...x, qty: nextQty, selected: nextQty > 0 || x.selected }
      })
    )

  const selectAllVisible = () =>
    setRows(prev =>
      prev.map(x =>
        visible.find(v => v.id === x.id)
          ? (x.locked ? x : { ...x, selected: true, qty: x.qty > 0 ? x.qty : 1 })
          : x
      )
    )

  const clearAll = () =>
    setRows(prev =>
      prev.map(x => (x.locked ? x : { ...x, selected: false, qty: 0, discountPct: 0 }))
    )

  return (
    <Dialog open={open} onOpenChange={(v) => (!v ? onClose() : null)}>
      <DialogContent className="w-[98vw] sm:max-w-[98vw] md:max-w-[1200px] lg:max-w-[1400px] xl:max-w-[1600px]">
        <DialogHeader className="space-y-2">
          <div className="flex items-center justify-between gap-3">
            <DialogTitle>Accessoires commandés</DialogTitle>
            <div className="flex items-center gap-2">
              <Badge variant="secondary" className="text-sm">Sélection : {selectedCount}</Badge>
              <Badge className="text-sm">Total sélection : {money(total)}</Badge>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Input
              placeholder="Rechercher un accessoire…"
              value={query}
              onChange={(e) => setQuery(e.currentTarget.value)}
              className="flex-1"
            />
            <Button type="button" variant="outline" onClick={selectAllVisible} disabled={loading || visible.length === 0}>
              Tout sélectionner (liste filtrée)
            </Button>
            <Button type="button" variant="ghost" onClick={clearAll} disabled={loading}>
              Effacer la sélection
            </Button>
          </div>
        </DialogHeader>

        {loading && <div className="text-sm text-muted-foreground">Chargement…</div>}
        {error && <div className="text-sm text-destructive">{error}</div>}

        {!loading && !error && (
          <div className="max-h-[60vh] overflow-auto rounded-md border">
            <table className="w-full table-fixed text-sm">
              <colgroup>
                <col style={{ width: 72 }} />
                <col style={{ width: 360 }} />
                <col style={{ width: 128 }} />
                <col style={{ width: 168 }} />
                <col style={{ width: 140 }} />
                <col style={{ width: 148 }} />
              </colgroup>
              <thead className="sticky top-0 bg-muted z-10">
                <tr>
                  <th className="p-2 text-left">Sélection</th>
                  <th className="p-2 text-left">Accessoire</th>
                  <th className="p-2 text-right">Prix</th>
                  <th className="p-2 text-right">Qté</th>
                  <th className="p-2 text-right">Remise %</th>
                  <th className="p-2 text-right">Total</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((r) => {
                  const globalIdx = rows.findIndex(x => x.id === r.id)
                  const lineTotal = r.basePrice * (r.qty || 0) * (1 - (r.discountPct || 0) / 100)
                  return (
                    <tr key={r.id} className={`border-t align-middle ${r.ghost ? "bg-amber-50/60" : ""}`}>
                      <td className="p-2">
                        <input
                          type="checkbox"
                          checked={r.selected || r.locked}
                          disabled={r.locked}
                          onChange={(e) => {
                            if (r.locked) return
                            setRow(globalIdx, {
                              selected: e.currentTarget.checked,
                              qty: e.currentTarget.checked ? (r.qty || 1) : 0
                            })
                          }}
                        />
                      </td>
                      <td
                        className="p-2 whitespace-nowrap overflow-hidden truncate"
                        title={r.name + (r.ghost ? " (hors catalogue)" : "")}
                      >
                        {r.name}{r.ghost ? " (hors catalogue)" : ""}
                        {r.locked && <span className="ml-2 text-xs text-muted-foreground">(livré — verrouillé)</span>}
                      </td>
                      <td className="p-2 text-right tabular-nums">{money(r.basePrice)}</td>
                      <td className="p-2">
                        <div className="ml-auto flex w-full items-center justify-end gap-1">
                          <Button
                            type="button"
                            variant="outline"
                            size="icon"
                            className="h-7 w-7"
                            onClick={() => !r.locked && bumpQty(globalIdx, -1)}
                            disabled={r.locked || (!r.selected && r.qty === 0)}
                            aria-label="Diminuer"
                          >
                            –
                          </Button>
                          <Input
                            type="number"
                            inputMode="numeric"
                            min={0}
                            value={r.qty}
                            onChange={(e) => {
                              if (r.locked) return
                              const qty = Math.max(0, Number(e.currentTarget.value) || 0)
                              setRow(globalIdx, { qty, selected: qty > 0 || r.selected })
                            }}
                            className="h-7 w-[72px] text-right tabular-nums"
                            disabled={r.locked}
                          />
                          <Button
                            type="button"
                            variant="outline"
                            size="icon"
                            className="h-7 w-7"
                            onClick={() => !r.locked && bumpQty(globalIdx, +1)}
                            disabled={r.locked}
                            aria-label="Augmenter"
                          >
                            +
                          </Button>
                        </div>
                      </td>
                      <td className="p-2 text-right">
                        <Input
                          type="number"
                          inputMode="numeric"
                          min={0}
                          max={100}
                          value={r.discountPct}
                          onChange={(e) => {
                            if (r.locked) return
                            const v = Number(e.currentTarget.value)
                            const discountPct = Number.isFinite(v) ? Math.min(100, Math.max(0, v)) : 0
                            setRow(globalIdx, { discountPct })
                          }}
                          className="h-7 w-[96px] ml-auto text-right tabular-nums"
                          disabled={r.locked}
                        />
                      </td>
                      <td className="p-2 text-right tabular-nums">{money(lineTotal)}</td>
                    </tr>
                  )
                })}
                {visible.length === 0 && (
                  <tr>
                    <td colSpan={6} className="p-6 text-center text-muted-foreground">
                      Aucun accessoire ne correspond à « {query} ».
                    </td>
                  </tr>
                )}
              </tbody>
              <tfoot className="sticky bottom-0 bg-background">
                <tr>
                  <td colSpan={5} className="p-2 text-right font-semibold">Total sélection</td>
                  <td className="p-2 text-right font-semibold tabular-nums">{money(total)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}

        <DialogFooter className="flex items-center justify-between">
          <div className="text-sm text-muted-foreground">
            {selectedCount} article{selectedCount > 1 ? "s" : ""} sélectionné{selectedCount > 1 ? "s" : ""} — {money(total)}
          </div>
          <div className="flex items-center gap-2">
            <Button variant="ghost" onClick={onClose}>Annuler</Button>
            <Button
              onClick={() => {
                // IMPORTANT:
                // - Keep locked delivered rows no matter what
                // - Keep only selected non-delivered rows with qty > 0
                const keep = rows.filter(r => (r.locked && r.delivered) || (r.selected && r.qty > 0))
                const items: OrderedAccessoryItem[] = keep.map(r => ({
                  id: r.id > 0 ? r.id : 0, // sanitize ghost ids
                  name: r.name,
                  unitPrice: r.basePrice,
                  qty: r.qty,
                  discountPct: r.discountPct || 0,
                  lineTotal: r.basePrice * r.qty * (1 - (r.discountPct || 0) / 100),
                  delivered: !!r.delivered, // preserve delivered flag for locked rows
                }))
                onConfirm(items)
                onClose()
              }}
            >
              Confirmer
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
