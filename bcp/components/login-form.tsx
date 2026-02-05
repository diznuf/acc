"use client"

import type React from "react"
import { useState } from "react"
import { useRouter } from "next/navigation"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Alert, AlertDescription } from "@/components/ui/alert"

import { loginUser } from "@/lib/auth"           // ⟵ removed unused registerUser
import { useAuth } from "@/components/auth-provider"

export function LoginForm() {
  const router = useRouter()
  const { login: setAuthUser } = useAuth()       // ⟵ avoid shadowing with clearer name

  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [error, setError] = useState<string>("")
  const [isLoading, setIsLoading] = useState(false)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError("")
    setIsLoading(true)

    try {
      const result = await loginUser(email, password)  // ⟵ await the async call
      if (result.success && result.user) {
        setAuthUser(result.user)                       // ⟵ use context’s login()
        router.push("/")                               // ⟵ redirect (change to your dashboard route if needed)
      } else {
        setError(result.error || "Login failed")
      }
    } catch (err: any) {
      setError(err?.message || "Login failed")
    } finally {
      setIsLoading(false)
    }
  }

  return (
    <Card className="w-full max-w-md">
      <CardHeader>
        <CardTitle>Connexion</CardTitle>
        <CardDescription>Entrez vos identifiants pour accéder au système</CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={handleSubmit} className="space-y-4">
          {error && (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}

          <div className="space-y-2">
            <Label htmlFor="email">Email</Label>
            <Input
              id="email"
              type="email"
              placeholder="admin@example.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="password">Mot de passe</Label>
            <Input
              id="password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
          </div>

          <Button type="submit" className="w-full" disabled={isLoading}>
            {isLoading ? "Connexion..." : "Se connecter"}
          </Button>

          <div className="text-sm text-muted-foreground space-y-1">
            <p>Comptes de démonstration :</p>
            <p>Primaire : admin@accessories.com / admin123</p>
            <p>Secondaire : service@accessories.com / service123</p>
          </div>
        </form>
      </CardContent>
    </Card>
  )
}
