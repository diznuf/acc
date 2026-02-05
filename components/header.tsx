// components/header.tsx
"use client"

import Image from "next/image"
import Link from "next/link"
import { useAuth } from "@/components/auth-provider"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { LogOut, User, LayoutDashboard, BarChart3, Boxes, Shield, LineChart } from "lucide-react"

export function Header() {
  const { user, logout } = useAuth()
  if (!user) return null

  const role = user.role
  const isSuperAdmin = role === "super-admin"
  const hasCap = (cap: string) => (user.capabilities || []).includes(cap) || isSuperAdmin
  const canStock = hasCap("stock:read")
  const canAccounting = hasCap("accounting:read")
  const canKpi = hasCap("kpi:view") || hasCap("kpi:financials") || hasCap("kpi:profit")

  return (
    <header className="border-b bg-background">
      <div className="container mx-auto px-4 py-4 flex items-center justify-between">
        {/* Brand (logo + title) */}
        <Link href="/dashboard" className="group flex items-center gap-3">
          <span className="relative inline-block h-8 w-8">
            <Image src="/logo.png" alt="Autofis logo" fill sizes="100px" className="object-contain" priority />
          </span>
          <span className="text-2xl font-bold transition-opacity group-hover:opacity-80">
            Autofis Car Services
          </span>
        </Link>

        {/* Right side: nav + user */}
        <div className="flex items-center gap-4">
          <Button variant="ghost" size="sm" asChild>
            <Link href="/dashboard">
              <LayoutDashboard className="h-4 w-4 mr-2" />
              Tableau de bord
            </Link>
          </Button>

          {canStock && (
            <Button variant="ghost" size="sm" asChild>
              <Link href="/stock">
                <Boxes className="h-4 w-4 mr-2" />
                Stock
              </Link>
            </Button>
          )}

          {canAccounting && (
            <Button variant="ghost" size="sm" asChild>
              <Link href="/accounting">
                <BarChart3 className="h-4 w-4 mr-2" />
                Comptabilité
              </Link>
            </Button>
          )}

          {canKpi && (
            <Button variant="ghost" size="sm" asChild>
              <Link href="/kpi">
                <LineChart className="h-4 w-4 mr-2" />
                KPIs
              </Link>
            </Button>
          )}

          {hasCap("users:manage") && (
            <Button variant="ghost" size="sm" asChild>
              <Link href="/users">
                <Shield className="h-4 w-4 mr-2" />
                Utilisateurs
              </Link>
            </Button>
          )}

          <div className="flex items-center gap-2">
            <User className="h-4 w-4" />
            <span className="text-sm font-medium">{user.name}</span>
            <Badge variant={role === "secondary" ? "secondary" : isSuperAdmin ? "destructive" : "default"}>
              {role === "super-admin"
                ? "Super admin"
                : role === "secondary"
                  ? "secondaire"
                  : role === "primary-lite"
                    ? "Conseiller Commercial"
                    : "primaire"}
            </Badge>
          </div>

          <Button variant="outline" size="sm" onClick={logout}>
            <LogOut className="h-4 w-4 mr-2" />
            Déconnexion
          </Button>
        </div>
      </div>
    </header>
  )
}
