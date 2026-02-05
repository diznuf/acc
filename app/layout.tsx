import type React from "react"
import type { Metadata } from "next"
import { Inter } from "next/font/google"
import "./globals.css"
import { AuthProvider } from "@/components/auth-provider"

const interf = Inter({
  variable: "--font-geist-sans",
  subsets: ["latin"],
})

const interf2 = Inter({
  variable: "--font-geist-mono",
  subsets: ["latin"],
})

export const metadata = {
  title: "Autofis Car Services",
  description: "Gestion des commandes accessoires",
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="fr">
      <body className="min-h-screen bg-background text-foreground antialiased">
        <AuthProvider>{children}</AuthProvider>
      </body>
    </html>
  )
}
