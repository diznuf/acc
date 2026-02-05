// app/accounting/layout.tsx
import type { ReactNode } from "react"
import { Header } from "@/components/header"

export default function AccountingLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <Header />
      {children}
    </>
  )
}
