"use client"

import { useAuth } from "@/components/auth-provider"
import { Header } from "@/components/header"
import { OrdersTable } from "@/components/orders-table"
import { Button } from "@/components/ui/button"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Plus } from "lucide-react"
import Link from "next/link"
import { useRouter } from "next/navigation"


export default function DashboardPage() {
  const { isAuthenticated, user } = useAuth()
  const router = useRouter()

  if (!isAuthenticated) {
    router.push("/")
    return null
  }


  return (
    <div className="min-h-screen bg-background">
      <Header />
      <main className="container mx-auto px-4 py-8">
        <div className="flex items-center justify-between mb-8">
          <div>
            <h1 className="text-3xl font-bold">Tableau de bord des commandes</h1>
            <p className="text-muted-foreground mt-1">Gérer les commandes d'accessoires clients et les services</p>
          </div>
          {(user?.capabilities || []).includes("orders:create") && (
            <Button asChild>
              <Link href="/new-order">
                <Plus className="h-4 w-4 mr-2" />
                Nouvelle commande
              </Link>
            </Button>
          )}
        </div>

        <Tabs defaultValue="active" className="space-y-6">
          <TabsList>
            <TabsTrigger value="active">Commandes actives</TabsTrigger>
            <TabsTrigger value="archived">Archives</TabsTrigger>
          </TabsList>

          <TabsContent value="active">
            <OrdersTable archivedFilter="active" />
          </TabsContent>
          <TabsContent value="archived">
            <OrdersTable archivedFilter="archived" />
          </TabsContent>
        </Tabs>
      </main>
    </div>
  )
}
