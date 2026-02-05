"use client"

import { useAuth } from "@/components/auth-provider"
import { Header } from "@/components/header"
import { ServiceUpdateForm } from "@/components/service-update-form"
import { OrderDetails } from "@/components/order-details"
import { Button } from "@/components/ui/button"
import { ArrowLeft } from "lucide-react"
import Link from "next/link"
import { useRouter, useParams } from "next/navigation"
import { getOrderById } from "@/lib/storage"
import { useEffect, useState } from "react"
import type { ClientOrder } from "@/lib/types"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"

export default function UpdateOrderPage() {
  const { isAuthenticated, user } = useAuth()
  const router = useRouter()
  const params = useParams()
  const [order, setOrder] = useState<ClientOrder | null>(null)

  useEffect(() => {
  if (!params.id) return
  ;(async () => {
    setOrder(await getOrderById(params.id as string))
  })()
}, [params.id])

  if (!isAuthenticated) {
    router.push("/")
    return null
  }

  // Only secondary users can update service status
  if (user?.role !== "secondary") {
    return (
      <div className="min-h-screen bg-background">
        <Header />
        <main className="container mx-auto px-4 py-8">
          <div className="text-center space-y-4">
            <h2 className="text-2xl font-bold">Accès refusé</h2>
            <p className="text-muted-foreground">
              Seuls les utilisateurs secondaires peuvent mettre à jour le statut du service.
            </p>
            <Button asChild>
              <Link href="/dashboard">Aller au tableau de bord</Link>
            </Button>
          </div>
        </main>
      </div>
    )
  }

  if (!order) {
    return (
      <div className="min-h-screen bg-background">
        <Header />
        <main className="container mx-auto px-4 py-8">
          <div className="text-center space-y-4">
            <h2 className="text-2xl font-bold">Commande introuvable</h2>
            <p className="text-muted-foreground">La commande que vous recherchez n'existe pas.</p>
            <Button asChild>
              <Link href="/dashboard">Aller au tableau de bord</Link>
            </Button>
          </div>
        </main>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-background">
      <Header />
      <main className="container mx-auto px-4 py-8">
        <div className="mb-6">
          <Button variant="ghost" asChild>
            <Link href={`/order/${order.id}`}>
              <ArrowLeft className="h-4 w-4 mr-2" />
              Retour aux détails de la commande
            </Link>
          </Button>
        </div>

        <Tabs defaultValue="update" className="space-y-6">
          <TabsList>
            <TabsTrigger value="update">Mettre à jour le statut</TabsTrigger>
            <TabsTrigger value="details">Voir les détails</TabsTrigger>
          </TabsList>

          <TabsContent value="update">
            <ServiceUpdateForm
              order={order}
              onSuccess={async () => {
                // Refresh order data
                const updatedOrder = await getOrderById(order.id)
                if (updatedOrder) {
                  setOrder(updatedOrder)
                }
                router.push(`/order/${order.id}`)
              }}
            />
          </TabsContent>

          <TabsContent value="details">
            <OrderDetails order={order} />
          </TabsContent>
        </Tabs>
      </main>
    </div>
  )
}
