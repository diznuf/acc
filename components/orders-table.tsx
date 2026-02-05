// orders-table.tsx
"use client"

import React, { useState, useEffect, useRef } from "react"
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Eye, Search, Filter, Printer, AlertTriangle, FileSpreadsheet } from "lucide-react"
import type { ClientOrder } from "@/lib/types"
import { searchOrders, filterOrders } from "@/lib/storage"
import { printDeliveryNote } from "@/lib/print-delivery-note"
import { useAuth } from "@/components/auth-provider"
import Link from "next/link"
import { printOrderPDF } from "@/lib/print-order"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog"

type DeliveryFilter = "all" | "delivered" | "in-park" | "not-delivered"
type ServiceFilter = "all" | "serviced" | "partially-serviced" | "not-serviced"
type SortMode = "none" | "delivery-asc" | "delivery-desc"
type MonthPreset = "all" | "this-month" | "last-month" | "last-3-months"
type ArchivedFilter = "active" | "archived"

const TABLE_MIN_WIDTH = "min-w-[1280px] lg:min-w-[1480px]"
const PAGE_SIZE = 20

export function OrdersTable({ archivedFilter = "active" }: { archivedFilter?: ArchivedFilter }) {
  const { user } = useAuth()
  const caps = user?.capabilities || []
  const hasCap = (cap: string) => caps.includes(cap) || user?.role === "super-admin"
  const canPrintDelivery =
    hasCap("orders:mark-delivered") ||
    hasCap("orders:edit-items") ||
    hasCap("orders:edit-service-status") ||
    hasCap("orders:edit-rdv")
  const [orders, setOrders] = useState<ClientOrder[]>([])
  const [searchQuery, setSearchQuery] = useState("")

  const [deliveryFilter, setDeliveryFilter] = useState<DeliveryFilter>("all")
  const [serviceFilter, setServiceFilter] = useState<ServiceFilter>("all")
  const [monthFilter, setMonthFilter] = useState<MonthPreset>("all")

  // Date de création (commande)
  const [dateFrom, setDateFrom] = useState<string>("")
  const [dateTo, setDateTo] = useState<string>("")
  // Date de restitution (servi)
  const [restitutionFrom, setRestitutionFrom] = useState<string>("")
  const [restitutionTo, setRestitutionTo] = useState<string>("")

  // sorting by date de livraison (appointmentDate)
  const [sortMode, setSortMode] = useState<SortMode>("none")

  // printing state
  const [printingId, setPrintingId] = useState<string | number | null>(null)
  const [tableScrollWidth, setTableScrollWidth] = useState(0)
  const [page, setPage] = useState(1)
  const [exportDialogOpen, setExportDialogOpen] = useState(false)
  const [exportDateFrom, setExportDateFrom] = useState("")
  const [exportDateTo, setExportDateTo] = useState("")
  const [exportDelivery, setExportDelivery] = useState<DeliveryFilter>("all")
  const [exportService, setExportService] = useState<ServiceFilter>("all")
  const [exporting, setExporting] = useState(false)

  // --- NEW: refs for synced top/bottom scrollbars ---
  const topScrollRef = useRef<HTMLDivElement | null>(null)
  const tableScrollRef = useRef<HTMLDivElement | null>(null)
  const isSyncingRef = useRef(false)

  const handleTopScroll: React.UIEventHandler<HTMLDivElement> = (e) => {
    if (isSyncingRef.current) return
    isSyncingRef.current = true
    if (tableScrollRef.current) {
      tableScrollRef.current.scrollLeft = e.currentTarget.scrollLeft
    }
    isSyncingRef.current = false
  }

  const handleBottomScroll: React.UIEventHandler<HTMLDivElement> = (e) => {
    if (isSyncingRef.current) return
    isSyncingRef.current = true
    if (topScrollRef.current) {
      topScrollRef.current.scrollLeft = e.currentTarget.scrollLeft
    }
    isSyncingRef.current = false
  }

  useEffect(() => {
    const updateWidth = () => {
      if (tableScrollRef.current) {
        setTableScrollWidth(tableScrollRef.current.scrollWidth)
      }
    }

    updateWidth()
    window.addEventListener("resize", updateWidth)
    return () => window.removeEventListener("resize", updateWidth)
  }, [])

  useEffect(() => {
    if (tableScrollRef.current) {
      setTableScrollWidth(tableScrollRef.current.scrollWidth)
      if (topScrollRef.current) {
        topScrollRef.current.scrollLeft = tableScrollRef.current.scrollLeft
      }
    }
  }, [orders])

  useEffect(() => {
    setPage((p) => {
      const totalPages = Math.max(1, Math.ceil(orders.length / PAGE_SIZE))
      return Math.min(p, totalPages)
    })
  }, [orders])

  const totalPages = Math.max(1, Math.ceil(orders.length / PAGE_SIZE))
  const pagedOrders = orders.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)

  const formatDate = (dateString?: string) =>
    dateString ? new Date(dateString).toLocaleDateString("fr-DZ") : "—"

  const formatDateTime = (dateString?: string) =>
    dateString ? new Date(dateString).toLocaleString("fr-DZ", { dateStyle: "short", timeStyle: "short" }) : "—"

  const money = (amount?: number) =>
    isFinite(Number(amount))
      ? new Intl.NumberFormat("fr-DZ", { style: "currency", currency: "DZD" }).format(Number(amount))
      : "—"

  const getServiceStatusLabel = (status: string) =>
    status === "serviced" ? "Servi" : status === "partially-serviced" ? "Partiellement servi" : "Non servi"

  const getDeliveryStatusLabel = (status: string) =>
    status === "delivered" ? "Livrée" : status === "in-park" ? "VN au Parc" : "Non livrée"

  const passesStatusFilters = (o: ClientOrder) => {
    const deliveryOk = deliveryFilter === "all" || o.deliveryStatus === deliveryFilter
    const serviceOk = serviceFilter === "all" || o.serviceStatus === serviceFilter
    return deliveryOk && serviceOk
  }

  const dateKey = (value?: string) => {
    if (!value) return ""
    const d = new Date(value)
    if (isNaN(d.getTime())) return ""
    return d.toISOString().slice(0, 10)
  }

  const inMonthPreset = (o: ClientOrder) => {
    if (monthFilter === "all") return true
    const raw = (o as any).createdAt || (o as any).created_at
    if (!raw) return false
    const d = new Date(raw)
    if (isNaN(d.getTime())) return false

    const now = new Date()
    const startOfThisMonth = new Date(now.getFullYear(), now.getMonth(), 1)
    const startOfLastMonth = new Date(now.getFullYear(), now.getMonth() - 1, 1)
    const startOfThreeMonthsAgo = new Date(now.getFullYear(), now.getMonth() - 2, 1)

    const start =
      monthFilter === "this-month"
        ? startOfThisMonth
        : monthFilter === "last-month"
        ? startOfLastMonth
        : startOfThreeMonthsAgo

    const end =
      monthFilter === "this-month"
        ? new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59, 999)
        : monthFilter === "last-month"
        ? new Date(now.getFullYear(), now.getMonth(), 0, 23, 59, 59, 999)
        : new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59, 999)

    return d >= start && d <= end
  }

  // createdAt is ISO; compare YYYY-MM-DD lexicographically
  const inDateRange = (o: ClientOrder) => {
    const d = dateKey((o as any).createdAt || (o as any).created_at)
    if (!d) return false
    if (dateFrom && d < dateFrom) return false
    if (dateTo && d > dateTo) return false
    return true
  }

  const inRestitutionRange = (o: ClientOrder) => {
    const d = dateKey((o as any).restitutionDateTime || (o as any).restitution_date)
    if (!d) return false
    if (restitutionFrom && d < restitutionFrom) return false
    if (restitutionTo && d > restitutionTo) return false
    return true
  }

  const sortByDelivery = (list: ClientOrder[]) => {
    if (sortMode === "none") return list
    const copy = [...list]
    copy.sort((a, b) => {
      const da = (a.appointmentDate || "").trim()
      const db = (b.appointmentDate || "").trim()
      const aHas = /^\d{4}-\d{2}-\d{2}$/.test(da)
      const bHas = /^\d{4}-\d{2}-\d{2}$/.test(db)
      if (!aHas && !bHas) return 0
      if (!aHas) return 1
      if (!bHas) return -1

      const cmp = da.localeCompare(db)
      return sortMode === "delivery-asc" ? cmp : -cmp
    })
    return copy
  }

  const refetchAndApply = async () => {
    let base: ClientOrder[] = []
    const archivedParam = archivedFilter === "active" ? undefined : archivedFilter

    if (searchQuery.trim()) {
      base = await searchOrders(searchQuery, { archived: archivedParam })
    } else {
      base = await filterOrders({ deliveryStatus: deliveryFilter, serviceStatus: serviceFilter, archived: archivedParam })
    }

    let out = base.filter(passesStatusFilters)

    if (dateFrom || dateTo) out = out.filter(inDateRange)
    if (restitutionFrom || restitutionTo) out = out.filter(inRestitutionRange)
    if (monthFilter !== "all") out = out.filter(inMonthPreset)

    out = sortByDelivery(out)

    setOrders(out)
  }

  useEffect(() => {
    setPage(1)
    refetchAndApply()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchQuery, deliveryFilter, serviceFilter, dateFrom, dateTo, restitutionFrom, restitutionTo, sortMode, monthFilter, archivedFilter])

  const handleSearch = (q: string) => setSearchQuery(q)
  const handleDeliveryFilterChange = (value: DeliveryFilter) => setDeliveryFilter(value)
  const handleServiceFilterChange = (value: ServiceFilter) => setServiceFilter(value)
  const clearDates = () => {
    setDateFrom("")
    setDateTo("")
  }
  const clearRestitutionDates = () => {
    setRestitutionFrom("")
    setRestitutionTo("")
  }

  const fetchOrderById = async (id: string | number) => {
    const res = await fetch(`/api/orders/${id}`, { cache: "no-store" })
    const data = await res.json()
    return data?.order ?? data
  }
  const handlePrint = async (id: string | number) => {
    try {
      setPrintingId(id)
      const order = await fetchOrderById(id)
      await printOrderPDF(order, { printedBy: "na", currency: "DZD" })
    } catch (err) {
      console.error(err)
      alert("Échec de l’impression. Réessayez.")
    } finally {
      setPrintingId(null)
    }
  }

  const handlePrintDelivery = async (id: string | number) => {
    try {
      setPrintingId(id)
      const order = await fetchOrderById(id)
      await printDeliveryNote(order as any, { printedBy: user?.name || user?.email || "" })
    } catch (err) {
      console.error(err)
      alert("Échec de l’impression du bon de livraison.")
    } finally {
      setPrintingId(null)
    }
  }

  const accessoryLists = (order: ClientOrder) => {
    const items = Array.isArray((order as any).orderedAccessoryItems)
      ? ((order as any).orderedAccessoryItems as any[])
      : []
    if (items.length === 0) {
      const names = Array.isArray(order.orderedAccessories) ? order.orderedAccessories : []
      return { delivered: "", pending: names.join(" | ") }
    }

    const deliveredList: string[] = []
    const pendingList: string[] = []

    items.forEach((it) => {
      const qty = Number(it.qty) || 0
      const deliveredQty = it.delivered
        ? Number.isFinite(Number(it.deliveredQty))
          ? Number(it.deliveredQty)
          : qty
        : 0
      if (deliveredQty > 0) deliveredList.push(`${it.name} x${deliveredQty}`)
      const remaining = Math.max(0, qty - deliveredQty)
      if (remaining > 0) pendingList.push(`${it.name} x${remaining}`)
    })

    return {
      delivered: deliveredList.join(" | "),
      pending: pendingList.join(" | "),
    }
  }

  const escapeHtml = (value: any) => {
    const str = value == null ? "" : String(value)
    return str
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;")
  }

  const handleExport = async () => {
    try {
      setExporting(true)
      const archivedParam = archivedFilter === "active" ? undefined : archivedFilter
      const base = await filterOrders({
        deliveryStatus: exportDelivery,
        serviceStatus: exportService,
        archived: archivedParam,
      })

      const inRange = (o: ClientOrder) => {
        const d = dateKey((o as any).createdAt || (o as any).created_at)
        if (!d) return false
        if (exportDateFrom && d < exportDateFrom) return false
        if (exportDateTo && d > exportDateTo) return false
        return true
      }

      const filtered = base.filter((o) => (!exportDateFrom && !exportDateTo ? true : inRange(o)))
      if (!filtered.length) {
        alert("Aucune commande ne correspond aux filtres d'export.")
        return
      }

      const header = [
        "Client",
        "Téléphone",
        "Véhicule",
        "VIN",
        "Créée le",
        "Date de livraison VN",
        "Statut livraison",
        "Statut service",
        "Restitution",
        "Total",
        "Payé",
        "Restant",
        "Créée par",
        "Accessoires livrés",
        "Accessoires à livrer",
      ]

      const rows = filtered.map((o) => {
        const paid = Number((o as any).paidAmount) || 0
        const total = Number((o as any).totalAmount) || 0
        const remaining = Math.max(0, total - paid)
        const { delivered, pending } = accessoryLists(o)

        return [
          `${o.firstName} ${o.lastName}`.trim(),
          o.phoneNumber || "",
          o.vehicleModel || "",
          o.chassisNumber || "",
          o.createdAt ? formatDate(o.createdAt) : "",
          o.appointmentDate ? formatDate(o.appointmentDate) : "",
          getDeliveryStatusLabel(o.deliveryStatus),
          getServiceStatusLabel(o.serviceStatus),
          (o as any).restitutionDateTime ? formatDateTime((o as any).restitutionDateTime) : "",
          money(total),
          money(paid),
          money(remaining),
          o.createdBy || "",
          delivered,
          pending,
        ]
      })

      const tableHead = `<thead><tr>${header
        .map((h) => `<th style="border:1px solid #ccc;padding:6px;background:#f7f7f7;text-align:left;">${escapeHtml(h)}</th>`)
        .join("")}</tr></thead>`
      const tableBody = `<tbody>${rows
        .map(
          (row) =>
            `<tr>${row
              .map((cell) => `<td style="border:1px solid #eee;padding:6px;">${escapeHtml(cell)}</td>`)
              .join("")}</tr>`
        )
        .join("")}</tbody>`
      const html = `
        <html>
          <head>
            <meta charset="UTF-8" />
            <style>
              table { border-collapse: collapse; font-family: sans-serif; font-size: 13px; }
              th { font-weight: 600; white-space: nowrap; }
              td { vertical-align: top; }
            </style>
          </head>
          <body>
            <table>
              ${tableHead}
              ${tableBody}
            </table>
          </body>
        </html>
      `

      const blob = new Blob([html], { type: "application/vnd.ms-excel;charset=utf-8;" })
      const url = URL.createObjectURL(blob)
      const a = document.createElement("a")
      a.href = url
      a.download = `orders-export-${new Date().toISOString().slice(0, 10)}.xls`
      a.click()
      URL.revokeObjectURL(url)
      setExportDialogOpen(false)
    } catch (err) {
      console.error(err)
      alert("Export impossible. Réessayez ou vérifiez vos filtres.")
    } finally {
      setExporting(false)
    }
  }

  const openExportDialog = () => {
    setExportDelivery(deliveryFilter)
    setExportService(serviceFilter)
    setExportDateFrom(dateFrom)
    setExportDateTo(dateTo)
    setExportDialogOpen(true)
  }

  return (
    <div className="space-y-6">
      <div className="bg-card border rounded-lg p-4">
        <div className="flex items-center gap-2 mb-4">
          <Filter className="h-5 w-5 text-muted-foreground" />
          <h3 className="font-semibold">Recherche et filtres</h3>
          <div className="ml-auto">
            <Button onClick={openExportDialog}>
              <FileSpreadsheet className="h-4 w-4 mr-2" />
              Exporter (Excel)
            </Button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="relative md:col-span-3">
            <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <Input
              placeholder="Rechercher par nom, téléphone, châssis ou modèle..."
              value={searchQuery}
              onChange={(e) => handleSearch(e.target.value)}
              className="pl-10"
            />
          </div>

          {/* Delivery status */}
          <div className="space-y-2">
            <label className="text-sm font-medium text-muted-foreground">Statut de livraison VN</label>
            <Select value={deliveryFilter} onValueChange={handleDeliveryFilterChange}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">
                  <div className="flex items-center gap-2">
                    <div className="w-2 h-2 rounded-full bg-muted" />
                    Toutes
                  </div>
                </SelectItem>
                <SelectItem value="delivered">
                  <div className="flex items-center gap-2">
                    <div className="w-2 h-2 rounded-full bg-green-500" />
                    Livrée
                  </div>
                </SelectItem>

                <SelectItem value="in-park">
                  <div className="flex items-center gap-2">
                    <div className="w-2 h-2 rounded-full bg-blue-500" />
                    VN au Parc
                  </div>
                </SelectItem>

                <SelectItem value="not-delivered">
                  <div className="flex items-center gap-2">
                    <div className="w-2 h-2 rounded-full bg-orange-500" />
                    Non livrée
                  </div>
                </SelectItem>
              </SelectContent>
            </Select>
          </div>

          {/* Service status */}
          <div className="space-y-2">
            <label className="text-sm font-medium text-muted-foreground">Statut d'accessoires</label>
            <Select value={serviceFilter} onValueChange={handleServiceFilterChange}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">
                  <div className="flex items-center gap-2">
                    <div className="w-2 h-2 rounded-full bg-muted" />
                    Tous les états
                  </div>
                </SelectItem>
                <SelectItem value="serviced">
                  <div className="flex items-center gap-2">
                    <div className="w-2 h-2 rounded-full bg-green-500" />
                    Servi
                  </div>
                </SelectItem>
                <SelectItem value="partially-serviced">
                  <div className="flex items-center gap-2">
                    <div className="w-2 h-2 rounded-full bg-blue-500" />
                    Partiellement servi
                  </div>
                </SelectItem>
                <SelectItem value="not-serviced">
                  <div className="flex items-center gap-2">
                    <div className="w-2 h-2 rounded-full bg-orange-500" />
                    Non servi
                  </div>
                </SelectItem>
              </SelectContent>
            </Select>
          </div>

          {/* Month preset (created_at) */}
          <div className="space-y-2">
            <label className="text-sm font-medium text-muted-foreground">Mois (création commande)</label>
            <Select value={monthFilter} onValueChange={(v: MonthPreset) => setMonthFilter(v)}>
              <SelectTrigger>
                <SelectValue placeholder="Mois" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Tous les mois</SelectItem>
                <SelectItem value="this-month">Ce mois-ci</SelectItem>
                <SelectItem value="last-month">Mois dernier</SelectItem>
                <SelectItem value="last-3-months">3 derniers mois</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {/* Date de création */}
          <div className="space-y-2">
            <label className="text-sm font-medium text-muted-foreground">Filtrer par date de création (commande)</label>
            <div className="grid grid-cols-2 gap-2">
              <Input
                type="date"
                value={dateFrom}
                onChange={(e) => setDateFrom(e.target.value)}
                placeholder="Du (création)"
              />
              <Input
                type="date"
                value={dateTo}
                onChange={(e) => setDateTo(e.target.value)}
                placeholder="Au (création)"
              />
            </div>
            <p className="text-xs text-muted-foreground">
              Ce filtre utilise la date de <span className="font-medium">création</span> de la commande (champ
              created_at).
            </p>
            {(dateFrom || dateTo) && (
              <Button variant="ghost" size="sm" onClick={clearDates} className="mt-1">
                Effacer dates
              </Button>
            )}
          </div>

          {/* Date de restitution */}
          <div className="space-y-2">
            <label className="text-sm font-medium text-muted-foreground">Filtrer par date de restitution</label>
            <div className="grid grid-cols-2 gap-2">
              <Input
                type="date"
                value={restitutionFrom}
                onChange={(e) => setRestitutionFrom(e.target.value)}
                placeholder="Du (restitution)"
              />
              <Input
                type="date"
                value={restitutionTo}
                onChange={(e) => setRestitutionTo(e.target.value)}
                placeholder="Au (restitution)"
              />
            </div>
            <p className="text-xs text-muted-foreground">
              Filtre sur la date de restitution (service servi). Peut être combiné avec la date de création.
            </p>
            {(restitutionFrom || restitutionTo) && (
              <Button variant="ghost" size="sm" onClick={clearRestitutionDates} className="mt-1">
                Effacer restitution
              </Button>
            )}
          </div>

          {/* Sorting */}
          <div className="space-y-2">
            <label className="text-sm font-medium text-muted-foreground">Trier</label>
            <Select value={sortMode} onValueChange={(v: SortMode) => setSortMode(v)}>
              <SelectTrigger>
                <SelectValue placeholder="Tri" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none">Aucun tri</SelectItem>
                <SelectItem value="delivery-asc">Date de livraison → plus ancienne à plus récente</SelectItem>
                <SelectItem value="delivery-desc">Date de livraison → plus récente à plus ancienne</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="flex items-end">
            <div className="text-sm text-muted-foreground">
              <span className="font-semibold text-foreground">{orders.length}</span>{" "}
              {orders.length === 1 ? "commande trouvée" : "commandes trouvées"}
            </div>
          </div>
        </div>
      </div>

      <Dialog open={exportDialogOpen} onOpenChange={setExportDialogOpen}>
        <DialogContent className="sm:max-w-[520px]">
          <DialogHeader>
            <DialogTitle>Exporter les commandes</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <p className="text-sm text-muted-foreground">
              Laissez les dates vides pour exporter toutes les commandes. Les filtres ci-dessous ne concernent que
              l'export.
            </p>
            <div className="space-y-2">
              <label className="text-sm font-medium text-muted-foreground">Date de création (du ƒ?" au)</label>
              <div className="grid grid-cols-2 gap-2">
                <Input type="date" value={exportDateFrom} onChange={(e) => setExportDateFrom(e.target.value)} />
                <Input type="date" value={exportDateTo} onChange={(e) => setExportDateTo(e.target.value)} />
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-2">
                <label className="text-sm font-medium text-muted-foreground">Statut livraison</label>
                <Select value={exportDelivery} onValueChange={(v: DeliveryFilter) => setExportDelivery(v)}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">Tous</SelectItem>
                    <SelectItem value="delivered">Livrée</SelectItem>
                    <SelectItem value="in-park">VN au Parc</SelectItem>
                    <SelectItem value="not-delivered">Non livrée</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <label className="text-sm font-medium text-muted-foreground">Statut service</label>
                <Select value={exportService} onValueChange={(v: ServiceFilter) => setExportService(v)}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">Tous</SelectItem>
                    <SelectItem value="serviced">Servi</SelectItem>
                    <SelectItem value="partially-serviced">Partiellement servi</SelectItem>
                    <SelectItem value="not-serviced">Non servi</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
          </div>
          <DialogFooter className="gap-2">
            <Button variant="ghost" onClick={() => setExportDialogOpen(false)} disabled={exporting}>
              Annuler
            </Button>
            <Button onClick={handleExport} disabled={exporting}>
              {exporting ? "Export..." : "Exporter"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* TABLE + SYNCED TOP SCROLLBAR */}
      <div className="-mx-4 lg:-mx-8 space-y-2">
        {/* Top scrollbar - synced with table below */}
        <div
          ref={topScrollRef}
          className="overflow-x-auto h-5 rounded border bg-muted/40"
          style={{ scrollbarGutter: "stable both-edges" }}
          onScroll={handleTopScroll}
          aria-hidden="true"
        >
          {/* Dummy inner that matches table min width so scroll distance is identical */}
          <div className={TABLE_MIN_WIDTH} style={{ width: tableScrollWidth || undefined }} />
        </div>

        {/* Main scrollable table */}
        <div
          ref={tableScrollRef}
          className="border rounded-lg bg-card relative overflow-x-auto"
          style={{ scrollbarGutter: "stable both-edges" }}
          onScroll={handleBottomScroll}
        >
          <table className={`w-full caption-bottom text-sm ${TABLE_MIN_WIDTH}`}>
            <TableHeader>
              <TableRow>
                <TableHead className="w-[100px]">ID</TableHead>
                <TableHead>Nom du client</TableHead>
                <TableHead>Téléphone</TableHead>
                <TableHead>Véhicule</TableHead>
                <TableHead>Paiement</TableHead>
                <TableHead>Livraison</TableHead>
                <TableHead>Service</TableHead>
                <TableHead className="min-w-[190px]">Date restitution (servi)</TableHead>
                <TableHead className="text-right sticky right-0 bg-card z-10 shadow-[inset_1px_0_0_0_rgba(0,0,0,0.06)]">
                  Actions
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {orders.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={9} className="text-center text-muted-foreground py-12">
                    <div className="flex flex-col items-center gap-2">
                      <Search className="h-8 w-8 text-muted-foreground/50" />
                      <p className="font-medium">Aucune commande trouvée</p>
                      <p className="text-sm">Essayez de modifier vos filtres ou créez une nouvelle commande</p>
                    </div>
                  </TableCell>
                </TableRow>
              ) : (
                pagedOrders.map((order) => {
                  const total = Number((order as any).totalAmount ?? (order as any).paymentAmount) || 0
                  const paid = Number((order as any).paidAmount) || 0
                  const remaining = Math.max(0, total - paid)
                  const breatheDelivery = order.deliveryStatus !== "delivered"
                  const breatheService = order.serviceStatus !== "serviced"
                  return (
                    <TableRow key={order.id}>
                      <TableCell className="font-semibold whitespace-nowrap">{order.id}</TableCell>
                      <TableCell className="whitespace-nowrap">
                        <div className="font-medium">
                          {order.firstName} {order.lastName}
                        </div>
                      </TableCell>
                      <TableCell className="text-muted-foreground whitespace-nowrap">{order.phoneNumber}</TableCell>
                      <TableCell className="text-sm">
                        <div className="font-medium max-w-[360px] truncate">{order.vehicleModel}</div>
                        <div className="text-muted-foreground text-xs max-w-[360px] truncate">
                          {order.chassisNumber || "—"}
                        </div>
                      </TableCell>
                      <TableCell>
                        <div className="text-sm whitespace-nowrap">
                          <div className="font-medium">
                            {paid ? `${money(paid)} / ${money(total)}` : money(total)}
                          </div>
                          {order.paymentDate && (
                            <div className="text-muted-foreground text-xs">{formatDate(order.paymentDate)}</div>
                          )}
                          {remaining > 0 && (
                            <div className="flex items-center gap-1 text-amber-600 text-xs animate-pulse mt-1">
                              <AlertTriangle className="h-4 w-4" />
                              <span>Reste à payer : {money(remaining)}</span>
                            </div>
                          )}
                        </div>
                      </TableCell>
                      <TableCell className="whitespace-nowrap">
                        <div
                          className={`inline-flex items-center ${
                            breatheDelivery ? "animate-pulse bg-amber-50 rounded-md px-1" : ""
                          }`}
                        >
                          <Badge
                            variant={
                              order.deliveryStatus === "delivered"
                                ? "default"
                                : order.deliveryStatus === "in-park"
                                ? "outline"
                                : "secondary"
                            }
                          >
                            {order.deliveryStatus === "delivered"
                              ? "Livrée"
                              : order.deliveryStatus === "in-park"
                              ? "VN au Parc"
                              : "En attente"}
                          </Badge>
                        </div>
                      </TableCell>
                      <TableCell className="whitespace-nowrap">
                        <div
                          className={`inline-flex items-center ${
                            breatheService ? "animate-pulse bg-blue-50 rounded-md px-1" : ""
                          }`}
                        >
                          <Badge
                            variant={
                              order.serviceStatus === "serviced"
                                ? "default"
                                : order.serviceStatus === "partially-serviced"
                                ? "outline"
                                : "secondary"
                            }
                          >
                            {getServiceStatusLabel(order.serviceStatus)}
                          </Badge>
                        </div>
                      </TableCell>
                      <TableCell className="text-sm whitespace-nowrap">
                        {formatDateTime((order as any).restitutionDateTime)}
                      </TableCell>

                      <TableCell className="text-right sticky right-0 bg-card z-10 shadow-[inset_1px_0_0_0_rgba(0,0,0,0.06)]">
                        <div className="hidden md:inline-flex items-center gap-2">
                          <Button variant="ghost" size="sm" asChild>
                            <Link href={`/order/${order.id}`}>
                              <Eye className="h-4 w-4 mr-2" />
                              Voir
                            </Link>
                          </Button>
                          {canPrintDelivery && (
                            <Button
                              variant="secondary"
                              size="sm"
                              onClick={() => handlePrintDelivery(order.id)}
                              disabled={printingId === order.id}
                              title="Imprimer le bon de livraison"
                            >
                              <Printer className="h-4 w-4 mr-2" />
                              Bon livraison
                            </Button>
                          )}
                          <Button
                            variant="default"
                            size="sm"
                            onClick={() => handlePrint(order.id)}
                            disabled={printingId === order.id}
                            title="Imprimer le bon"
                          >
                            <Printer className="h-4 w-4 mr-2" />
                            {printingId === order.id ? "Impression..." : "Imprimer"}
                          </Button>
                        </div>

                        <div className="md:hidden inline-flex items-center gap-1">
                          <Button variant="ghost" size="icon" asChild aria-label="Voir">
                            <Link href={`/order/${order.id}`}>
                              <Eye className="h-4 w-4" />
                            </Link>
                          </Button>
                          {canPrintDelivery && (
                            <Button
                              variant="secondary"
                              size="icon"
                              onClick={() => handlePrintDelivery(order.id)}
                              disabled={printingId === order.id}
                              aria-label="Bon de livraison"
                              title="Imprimer le bon de livraison"
                            >
                              <Printer className="h-4 w-4" />
                            </Button>
                          )}
                          <Button
                            variant="default"
                            size="icon"
                            onClick={() => handlePrint(order.id)}
                            disabled={printingId === order.id}
                            aria-label="Imprimer"
                            title="Imprimer le bon"
                          >
                            <Printer className="h-4 w-4" />
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  )
                })
              )}
            </TableBody>
          </table>
        </div>

        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 px-2 text-sm text-muted-foreground">
          <div>
            Page {page} / {totalPages} • {orders.length} commande{orders.length > 1 ? "s" : ""} filtrée{orders.length > 1 ? "s" : ""} • {PAGE_SIZE} / page
          </div>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={page <= 1}>
              Précédent
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              disabled={page >= totalPages}
            >
              Suivant
            </Button>
          </div>
        </div>
      </div>
    </div>
  )
}
