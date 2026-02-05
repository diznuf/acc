"use client"

import { createContext, useContext, useEffect, useState, type ReactNode } from "react"
import { type User, getStoredAuth, setStoredAuth, fetchMe, logoutUser as apiLogout } from "@/lib/auth"


interface AuthContextType {
  user: User | null
  isAuthenticated: boolean
  login: (user: User) => void
  logout: () => void
  isLoading: boolean
}

const AuthContext = createContext<AuthContextType | undefined>(undefined)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null)
  const [isLoading, setIsLoading] = useState(true)

  useEffect(() => {
    const local = getStoredAuth()
    if (local.user) setUser(local.user)

    ;(async () => {
      const me = await fetchMe()
      if (me) { setUser(me); setStoredAuth(me) }
      setIsLoading(false)
    })()
  }, [])

  const login = (user: User) => {
    setUser(user)
    setStoredAuth(user)
  }

  const logout = () => {
    apiLogout().catch(() => {})
    setUser(null)
    setStoredAuth(null)
  }

  return (
    <AuthContext.Provider
      value={{
        user,
        isAuthenticated: !!user,
        login,
        logout,
        isLoading,
      }}
    >
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth() {
  const context = useContext(AuthContext)
  if (context === undefined) {
    throw new Error("useAuth must be used within an AuthProvider")
  }
  return context
}
