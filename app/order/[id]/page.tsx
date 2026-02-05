"use client"

import React, { useEffect, useState } from "react"
import Link from "next/link"
import { useRouter, useParams } from "next/navigation"

import { useAuth } from "@/components/auth-provider"
import { Header } from "@/components/header"
import { OrderDetails } from "@/components/order-details"
import { ServiceUpdateForm } from "@/components/service-update-form"
import PaymentForm from "@/components/payment-form"

import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { ArrowLeft, Archive, ArchiveRestore } from "lucide-react"

import { getOrderById, setOrderArchived, setPayments } from "@/lib/storage"
import type { ClientOrder } from "@/lib/types"
import { printDeliveryNote } from "@/lib/print-delivery-note"

export default function OrderDetailPage() {
  const { isAuthenticated, user } = useAuth()
  const router = useRouter()
  const params = useParams()
  const id = Array.isArray(params?.id) ? (params.id[0] as string) : (params?.id as string)

  const [order, setOrder] = useState<ClientOrder | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [editablePayments, setEditablePayments] = useState<ClientOrder["payments"]>([])
  const [editableTotal, setEditableTotal] = useState<string>("0")
  const [archiving, setArchiving] = useState(false)

  useEffect(() => {
    if (isAuthenticated === false) router.replace("/")
  }, [isAuthenticated, router])

  useEffect(() => {
    if (!id) return
    let alive = true
    setLoading(true)
    ;(async () => {
      try {
        const o = await getOrderById(id)
        if (alive) setOrder(o)
      } catch (e: any) {
        if (alive) setError(e?.message || "Chargement impossible")
      } finally {
        if (alive) setLoading(false)
      }
    })()
    return () => { alive = false }
  }, [id])

  useEffect(() => {
    setEditablePayments(order?.payments || [])
    setEditableTotal(
      order?.totalAmount !== undefined && order?.totalAmount !== null
        ? String(order.totalAmount)
        : "0"
    )
  }, [order])

  if (!isAuthenticated) return null

  if (loading) {
    return (
      <div className="min-h-screen bg-background">
        <Header />
        <main className="container mx-auto px-4 py-8">
          <div className="text-muted-foreground">Chargement…</div>
        </main>
      </div>
    )
  }

  if (error || !order) {
    return (
      <div className="min-h-screen bg-background">
        <Header />
        <main className="container mx-auto px-4 py-8">
          <div className="text-center space-y-4">
            <h2 className="text-2xl font-bold">Commande introuvable</h2>
            <p className="text-muted-foreground">{error ?? "La commande que vous recherchez n'existe pas."}</p>
            <Button asChild><Link href="/dashboard">Aller au tableau de bord</Link></Button>
          </div>
        </main>
      </div>
    )
  }

  // capabilities drive access
  const caps = user?.capabilities || []
  const hasCap = (cap: string) => caps.includes(cap) || user?.role === "super-admin"
  const canSeeUpdateTab =
    hasCap("orders:edit-items") ||
    hasCap("orders:mark-delivered") ||
    hasCap("orders:edit-service-status") ||
    hasCap("orders:edit-delivery") ||
    hasCap("orders:edit-rdv")
  const canManagePayments = hasCap("payments:add")
  const canEditPayments = hasCap("payments:edit")
  const canPrintDelivery =
    hasCap("orders:mark-delivered") ||
    hasCap("orders:edit-items") ||
    hasCap("orders:edit-service-status") ||
    hasCap("orders:edit-rdv")
  const canArchive = hasCap("orders:archive")

  const addPaymentRow = () => {
    setEditablePayments((prev) => [
      ...(prev || []),
      {
        amount: 0,
        date: new Date().toISOString().slice(0, 10),
        method: "",
        note: "",
      },
    ])
  }

  const updatePaymentRow = (idx: number, field: string, value: any) => {
    setEditablePayments((prev) => (prev || []).map((p, i) => (i === idx ? { ...p, [field]: value } : p)))
  }

  const removePaymentRow = (idx: number) => {
    setEditablePayments((prev) => (prev || []).filter((_, i) => i !== idx))
  }

  const savePayments = async () => {
    if (!order) return
    try {
      const cleaned = (editablePayments || []).map((p) => ({
        amount: Number(p.amount) || 0,
        date: p.date || new Date().toISOString().slice(0, 10),
        method: p.method,
        note: p.note,
      }))
      const parsedTotal = Number(editableTotal)
      const totalAmount = Number.isFinite(parsedTotal) && parsedTotal >= 0 ? parsedTotal : undefined
      const updated = await setPayments(order.id, cleaned, totalAmount)
      setOrder(updated)
    } catch (e: any) {
      console.error(e)
      alert(e?.message || "Impossible de mettre à jour les paiements")
    }
  }

  const printDelivery = async () => {
    if (!order) return
    await printDeliveryNote(order as any, { printedBy: user?.name || user?.email || "" })
  }

  const toggleArchive = async () => {
    if (!order) return
    const next = !order.archived
    const msg = next ? "Archiver cette commande ?" : "Restaurer cette commande ?"
    if (!window.confirm(msg)) return
    try {
      setArchiving(true)
      const updated = await setOrderArchived(order.id, next)
      setOrder(updated)
    } catch (e: any) {
      console.error(e)
      alert(e?.message || "Impossible de modifier l'archive")
    } finally {
      setArchiving(false)
    }
  }

  return (
    <div className="min-h-screen bg-background">
      <Header />
      <main className="container mx-auto px-4 py-8">
        <div className="mb-6">
          <Button variant="ghost" asChild>
            <Link href="/dashboard">
              <ArrowLeft className="h-4 w-4 mr-2" />
              Retour au tableau de bord
            </Link>
          </Button>
        </div>

        <Tabs defaultValue="details" className="space-y-6">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <TabsList>
              <TabsTrigger value="details">Voir les détails</TabsTrigger>
              <TabsTrigger value="update" disabled={!canSeeUpdateTab}>Mettre à jour</TabsTrigger>
              <TabsTrigger value="payments" disabled={!canManagePayments}>Paiements</TabsTrigger>
            </TabsList>
            <div className="flex items-center gap-2">
              {canArchive && (
                <Button variant="outline" onClick={toggleArchive} disabled={archiving}>
                  {order.archived ? (
                    <>
                      <ArchiveRestore className="h-4 w-4 mr-2" />
                      Restaurer
                    </>
                  ) : (
                    <>
                      <Archive className="h-4 w-4 mr-2" />
                      Archiver
                    </>
                  )}
                </Button>
              )}
              {canPrintDelivery && (
                <Button variant="secondary" onClick={printDelivery}>
                  Bon de livraison
                </Button>
              )}
            </div>
          </div>

          <TabsContent value="details">
            <OrderDetails order={order} />
          </TabsContent>

          <TabsContent value="update">
            {canSeeUpdateTab ? (
              <ServiceUpdateForm
                order={order}
                onSuccess={async () => {
                  const updated = await getOrderById(order.id)
                  if (updated) setOrder(updated)
                }}
              />
            ) : null}
          </TabsContent>

          <TabsContent value="payments">
            <div className="space-y-4">
              {canManagePayments && (
                <PaymentForm order={order} onDone={(o) => setOrder(o)} />
              )}

              {canEditPayments && (
                <Card>
                  <CardHeader>
                    <CardTitle>Corriger les paiements (super admin)</CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    <div className="space-y-1">
                      <span className="text-xs text-muted-foreground">Montant total</span>
                      <Input
                        type="number"
                        min="0"
                        step="0.01"
                        value={editableTotal}
                        onChange={(e) => setEditableTotal(e.target.value)}
                      />
                    </div>
                    {(editablePayments || []).map((p, idx) => (
                      <div key={idx} className="grid grid-cols-1 md:grid-cols-5 gap-2 items-end border rounded-md p-2">
                        <div className="space-y-1">
                          <span className="text-xs text-muted-foreground">Montant</span>
                          <Input
                            type="number"
                            value={p.amount ?? ""}
                            onChange={(e) => updatePaymentRow(idx, "amount", e.target.value)}
                          />
                        </div>
                        <div className="space-y-1">
                          <span className="text-xs text-muted-foreground">Date</span>
                          <Input
                            type="date"
                            value={p.date ? p.date.slice(0, 10) : ""}
                            onChange={(e) => updatePaymentRow(idx, "date", e.target.value)}
                          />
                        </div>
                        <div className="space-y-1">
                          <span className="text-xs text-muted-foreground">Méthode</span>
                          <Input
                            value={p.method ?? ""}
                            onChange={(e) => updatePaymentRow(idx, "method", e.target.value)}
                          />
                        </div>
                        <div className="space-y-1 md:col-span-2">
                          <span className="text-xs text-muted-foreground">Note</span>
                          <Input
                            value={p.note ?? ""}
                            onChange={(e) => updatePaymentRow(idx, "note", e.target.value)}
                          />
                        </div>
                        <div className="flex justify-end md:col-span-5">
                          <Button variant="ghost" size="sm" onClick={() => removePaymentRow(idx)}>
                            Supprimer
                          </Button>
                        </div>
                      </div>
                    ))}
                    <div className="flex items-center gap-2">
                      <Button type="button" variant="outline" size="sm" onClick={addPaymentRow}>
                        Ajouter une ligne
                      </Button>
                      <Button type="button" size="sm" onClick={savePayments}>
                        Enregistrer les paiements
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              )}
            </div>
          </TabsContent>
        </Tabs>
      </main>
    </div>
  )
}
