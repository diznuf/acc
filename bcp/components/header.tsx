// components/header.tsx
"use client"

import Image from "next/image"
import Link from "next/link"
import { useAuth } from "@/components/auth-provider"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { LogOut, User, LayoutDashboard, BarChart3, Boxes } from "lucide-react" // ⟵ add BarChart3

export function Header() {
  const { user, logout } = useAuth()
  if (!user) return null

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

          {(user.role === "primary" || user.role === "secondary") && (
            <Button variant="ghost" size="sm" asChild>
              <Link href="/stock">
                <Boxes className="h-4 w-4 mr-2" />
                Stock
              </Link>
            </Button>
          )}

          {/* ⟵ NEW: Accounting (primary + secondary only) */}
          {(user.role === "primary" || user.role === "secondary") && (
            <Button variant="ghost" size="sm" asChild>
              <Link href="/accounting">
                <BarChart3 className="h-4 w-4 mr-2" />
                Comptabilité
              </Link>
            </Button>
          )}

          <div className="flex items-center gap-2">
            <User className="h-4 w-4" />
            <span className="text-sm font-medium">{user.name}</span>
            <Badge variant={user.role === "secondary" ? "secondary" : "default"}>
              {user.role === "secondary" ? "secondaire" : user.role === "primary-lite" ? "Conseiller Commercial" : "primaire"}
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
