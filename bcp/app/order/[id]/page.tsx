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
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { ArrowLeft } from "lucide-react"

import { getOrderById } from "@/lib/storage"
import type { ClientOrder } from "@/lib/types"

export default function OrderDetailPage() {
  const { isAuthenticated, user } = useAuth()
  const router = useRouter()
  const params = useParams()
  const id = Array.isArray(params?.id) ? (params.id[0] as string) : (params?.id as string)

  const [order, setOrder] = useState<ClientOrder | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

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

  // both roles can open the update tab; form & API enforce who edits what
  const canSeeUpdateTab = user?.role === "primary" || user?.role === "secondary"
  const canManagePayments = user?.role === "primary"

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
          <TabsList>
            <TabsTrigger value="details">Voir les détails</TabsTrigger>
            <TabsTrigger value="update" disabled={!canSeeUpdateTab}>Mettre à jour</TabsTrigger>
            <TabsTrigger value="payments" disabled={!canManagePayments}>Paiements</TabsTrigger>
          </TabsList>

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
            {canManagePayments ? (
              <PaymentForm order={order} onDone={(o) => setOrder(o)} />
            ) : null}
          </TabsContent>
        </Tabs>
      </main>
    </div>
  )
}
