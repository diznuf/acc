//accessories-modal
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

function moneyDA(n: number) {
  return (Number(n) || 0).toLocaleString("fr-DZ", { maximumFractionDigits: 0 }) + " DA"
}

// Normalize strings to match pack item names with catalog names
function normName(s: string) {
  return (s || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "") // remove accents
    .replace(/[’]/g, "'")
    .replace(/\s+/g, " ")
    .trim()
}

type Pack = {
  id: string
  title: string
  priceDA: number
  items: string[]
}

const PACKS: Pack[] = [
  {
    id: "doblo-van-128500",
    title: "DOBLO VAN",
    priceDA: 128_500,
    items: [
      "ALARME",
      "ATTELAGE REMORQUE VAN/PANO",
      "CAMERA VAN/PANO",
      "BARRE DE TOIT VAN/PANO",
      "TAPIS AVANT DOBLO 5D 2PCS VAN",
      "TAPIS ARRIERE VAN EN PLASTIQUE",
      "TAPIS TABLEAU DE BORD VAN/PANO",
      "PARE-SOLEIL",
      "COMPRESSEUR AUTO 12V",
      "EXTINCTEUR",
    ],
  },
  {
    id: "doblo-panorama-cult-126000",
    title: "DOBLO PANORAMA CULT",
    priceDA: 126_000,
    items: [
      "ALARME",
      "ATTELAGE REMORQUE VAN/PANO",
      "CAMERA VAN/PANO",
      "BARRE DE TOIT VAN/PANO",
      "JEUX DE TAPIS 5D 4PCS PANO",
      "TAPIS DE COFFRE 5D PANO",
      "TAPIS TABLEAU DE BORD VAN/PANO",
      "BÂCHE DE PROTECTION VAN/PANO",
      "PARE-SOLEIL",
      "COMPRESSEUR AUTO 12V",
      "EXTINCTEUR",
    ],
  },
  {
    id: "doblo-panorama-club-142000",
    title: "DOBLO PANORAMA CLUB",
    priceDA: 142_000,
    items: [
      "ALARME",
      "ATTELAGE REMORQUE VAN/PANO",
      "JEUX DE TAPIS 5D 4PCS PANO",
      "TAPIS DE COFFRE 5D PANO",
      "TAPIS TABLEAU DE BORD VAN/PANO",
      "BÂCHE DE PROTECTION VAN/PANO",
      "PARE-SOLEIL",
      "COMPRESSEUR AUTO 12V",
      "EXTINCTEUR",
      "MARCHEPIED DE PORTE VAN/PANO NEW",
      "ELARGISSEUR D'AILE VAN/PANO NEW",
    ],
  },
]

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

  // Active pack mode: pins pack items at the top (but keeps other items visible below)
  const [activePackId, setActivePackId] = React.useState<string | null>(null)

  // Pack feedback (missing items / locked items)
  const [packFeedback, setPackFeedback] = React.useState<{
    packId: string
    missing: string[]
    locked: string[]
  } | null>(null)

  const tableScrollRef = React.useRef<HTMLDivElement | null>(null)

  const activePack = React.useMemo(
    () => (activePackId ? PACKS.find(p => p.id === activePackId) || null : null),
    [activePackId]
  )

  const packSet = React.useMemo(() => {
    if (!activePack) return null
    return new Set(activePack.items.map(normName))
  }, [activePack])

  const scrollTableTop = React.useCallback(() => {
    // A couple RAFs makes it more reliable after layout/state changes
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        tableScrollRef.current?.scrollTo({ top: 0, behavior: "smooth" })
      })
    })
  }, [])

  React.useEffect(() => {
    if (!open) return
    let mounted = true

    // reset pack feedback when opening
    setPackFeedback(null)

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

  // First apply search query (no pack filtering here!)
  const filteredRows = React.useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return rows
    return rows.filter(r => r.name.toLowerCase().includes(q) || String(r.basePrice).includes(q))
  }, [rows, query])

  // If pack mode is active, split into "pack items first" + "others below"
  const packRows = React.useMemo(() => {
    if (!packSet) return []
    return filteredRows.filter(r => packSet.has(normName(r.name)))
  }, [filteredRows, packSet])

  const otherRows = React.useMemo(() => {
    if (!packSet) return filteredRows
    return filteredRows.filter(r => !packSet.has(normName(r.name)))
  }, [filteredRows, packSet])

  const selectedRows = rows.filter(r => (r.locked && r.delivered) || (r.selected && r.qty > 0))
  const total = selectedRows.reduce((sum, r) => sum + r.basePrice * r.qty * (1 - (r.discountPct || 0) / 100), 0)
  const selectedCount = selectedRows.length

  const packSelectedSum = React.useMemo(() => {
    if (!packSet) return 0
    return rows.reduce((sum, r) => {
      if (!packSet.has(normName(r.name))) return sum
      if ((r.locked && r.delivered) || (r.selected && r.qty > 0)) {
        return sum + r.basePrice * r.qty * (1 - (r.discountPct || 0) / 100)
      }
      return sum
    }, 0)
  }, [rows, packSet])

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
        filteredRows.find(v => v.id === x.id)
          ? (x.locked ? x : { ...x, selected: true, qty: x.qty > 0 ? x.qty : 1 })
          : x
      )
    )

  const clearAll = () => {
    setPackFeedback(null)
    setActivePackId(null)
    setQuery("")
    setRows(prev =>
      prev.map(x => (x.locked ? x : { ...x, selected: false, qty: 0, discountPct: 0 }))
    )
    scrollTableTop()
  }

  // Selecting a pack:
  // - clears previous non-locked selections
  // - selects ONLY items of that pack
  // - pins pack items at top, BUT keeps other items visible for add-ons
  const applyPackExclusive = (pack: Pack) => {
    setActivePackId(pack.id)
    setQuery("") // show everything clearly, with pack items pinned at top

    let missing: string[] = []
    let locked: string[] = []

    setRows(prev => {
      // name -> index lookup
      const indexByNormName = new Map<string, number>()
      prev.forEach((r, idx) => {
        const key = normName(r.name)
        if (!indexByNormName.has(key)) indexByNormName.set(key, idx)
      })

      // 1) clear all non-locked lines
      const next = prev.map(r =>
        r.locked ? r : { ...r, selected: false, qty: 0, discountPct: 0 }
      )

      // 2) apply pack items
      for (const itemName of pack.items) {
        const idx = indexByNormName.get(normName(itemName))
        if (idx === undefined) {
          missing.push(itemName)
          continue
        }

        const r = next[idx]
        if (r.locked) {
          locked.push(r.name)
          continue
        }

        next[idx] = {
          ...r,
          selected: true,
          qty: 1,
          discountPct: 0,
        }
      }

      return next
    })

    setPackFeedback({ packId: pack.id, missing, locked })
    scrollTableTop()
  }

  return (
    <Dialog open={open} onOpenChange={(v) => (!v ? onClose() : null)}>
      <DialogContent className="w-[98vw] sm:max-w-[98vw] md:max-w-[1200px] lg:max-w-[1400px] xl:max-w-[1600px]">
        <DialogHeader className="space-y-3">
          <div className="flex items-center justify-between gap-3">
            <DialogTitle>Accessoires commandés</DialogTitle>
            <div className="flex items-center gap-2">
              <Badge variant="secondary" className="text-sm">Sélection : {selectedCount}</Badge>
              <Badge className="text-sm">Total sélection : {money(total)}</Badge>
            </div>
          </div>

          {/* Packs UI */}
          <div className="rounded-md border bg-muted/30 p-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-sm font-medium">
                Packs {activePack ? <span className="text-muted-foreground">— items épinglés en haut</span> : null}
              </div>

              {activePack && (
                <div className="flex items-center gap-2">
                  <Badge variant="secondary" className="text-xs">
                    Pack: {moneyDA(activePack.priceDA)}
                  </Badge>
                  <Badge className="text-xs">
                    Somme items pack: {money(packSelectedSum)}
                  </Badge>
                </div>
              )}
            </div>

            <div className="mt-2 flex flex-wrap gap-2">
              {PACKS.map((p) => {
                const isActive = p.id === activePackId
                return (
                  <Button
                    key={p.id}
                    type="button"
                    variant={isActive ? "default" : "outline"}
                    disabled={loading}
                    onClick={() => applyPackExclusive(p)}
                    className="h-auto items-start justify-start px-3 py-2"
                  >
                    <div className="flex flex-col items-start gap-1 text-left">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold">{p.title}</span>
                        <Badge variant="secondary" className="text-xs">{moneyDA(p.priceDA)}</Badge>
                      </div>
                      <div className="text-xs text-muted-foreground">
                        {p.items.length} article{p.items.length > 1 ? "s" : ""}
                      </div>
                    </div>
                  </Button>
                )
              })}
            </div>

            <div className="mt-2 text-xs text-muted-foreground">
              Choisir un pack remplace la sélection actuelle (hors lignes livrées/verrouillées). Ensuite vous pouvez ajouter des accessoires en bas.
            </div>

            {packFeedback && (
              <div className="mt-2 text-xs">
                {packFeedback.locked.length > 0 && (
                  <div className="text-muted-foreground">
                    Livrés/verrouillés (inchangés) : {packFeedback.locked.join(", ")}.
                  </div>
                )}
                {packFeedback.missing.length > 0 && (
                  <div className="text-destructive">
                    Introuvables dans le catalogue : {packFeedback.missing.join(", ")}.
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="flex items-center gap-2">
            <Input
              placeholder={activePack ? "Rechercher (pack + autres)…" : "Rechercher un accessoire…"}
              value={query}
              onChange={(e) => setQuery(e.currentTarget.value)}
              className="flex-1"
            />
            <Button type="button" variant="outline" onClick={selectAllVisible} disabled={loading || filteredRows.length === 0}>
              Tout sélectionner (liste filtrée)
            </Button>

            {/* Highlighted */}
            <Button
              type="button"
              variant="destructive"
              className="font-semibold"
              onClick={clearAll}
              disabled={loading}
              title="Efface la sélection (hors lignes livrées/verrouillées)"
            >
              Effacer la sélection
            </Button>
          </div>
        </DialogHeader>

        {loading && <div className="text-sm text-muted-foreground">Chargement…</div>}
        {error && <div className="text-sm text-destructive">{error}</div>}

        {!loading && !error && (
          <div ref={tableScrollRef} className="max-h-[60vh] overflow-auto rounded-md border">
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
                {filteredRows.length === 0 && (
                  <tr>
                    <td colSpan={6} className="p-6 text-center text-muted-foreground">
                      Aucun accessoire ne correspond à « {query} ».
                    </td>
                  </tr>
                )}

                {filteredRows.length > 0 && activePack && (
                  <>
                    <tr className="border-t bg-muted/40">
                      <td colSpan={6} className="p-2 text-xs font-semibold text-muted-foreground">
                        Articles du pack ({packRows.length})
                      </td>
                    </tr>

                    {packRows.length === 0 && (
                      <tr className="border-t">
                        <td colSpan={6} className="p-3 text-sm text-muted-foreground">
                          Aucun article du pack ne correspond à votre recherche.
                        </td>
                      </tr>
                    )}

                    {packRows.map((r) => {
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
                            <Badge variant="secondary" className="ml-2 text-[10px]">PACK</Badge>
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

                    <tr className="border-t bg-background">
                      <td colSpan={6} className="p-1" />
                    </tr>

                    <tr className="border-t bg-muted/40">
                      <td colSpan={6} className="p-2 text-xs font-semibold text-muted-foreground">
                        Autres accessoires ({otherRows.length})
                      </td>
                    </tr>
                  </>
                )}

                {(activePack ? otherRows : filteredRows).map((r) => {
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
                const keep = rows.filter(r => (r.locked && r.delivered) || (r.selected && r.qty > 0))
                const items: OrderedAccessoryItem[] = keep.map(r => ({
                  id: r.id > 0 ? r.id : 0, // sanitize ghost ids
                  name: r.name,
                  unitPrice: r.basePrice,
                  qty: r.qty,
                  discountPct: r.discountPct || 0,
                  lineTotal: r.basePrice * r.qty * (1 - (r.discountPct || 0) / 100),
                  delivered: !!r.delivered,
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
