"use client"

import { useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { addPayment } from "@/lib/storage"
import type { ClientOrder } from "@/lib/types"

export default function PaymentForm({ order, onDone }: { order: ClientOrder; onDone?: (o: ClientOrder) => void }) {
  const [amount, setAmount] = useState<string>("")
  const [date, setDate] = useState<string>(new Date().toISOString().slice(0,10))
  const [note, setNote] = useState<string>("")
  const [isLoading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const remaining = Math.max(0, (order.totalAmount || 0) - (order.paidAmount || 0))

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)
    setLoading(true)
    try {
      const updated = await addPayment(order.id, { amount: Number(amount), date, note })
      onDone?.(updated)
      setAmount("")
      setNote("")
    } catch (err: any) {
      setError(err?.message || "Échec du règlement")
    } finally {
      setLoading(false)
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Ajouter un règlement</CardTitle>
        <CardDescription>Reste à payer : {remaining.toLocaleString("fr-FR", { style: "currency", currency: "EUR" })}</CardDescription>
      </CardHeader>
      <CardContent>
        {error && (
          <Alert variant="destructive" className="mb-4">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        <form onSubmit={submit} className="grid grid-cols-1 md:grid-cols-3 gap-4 items-end">
          <div className="space-y-2">
            <Label>Montant</Label>
            <Input type="number" step="0.01" min="0" value={amount} onChange={(e)=>setAmount(e.target.value)} placeholder="0,00" required />
          </div>
          <div className="space-y-2">
            <Label>Date</Label>
            <Input type="date" value={date} onChange={(e)=>setDate(e.target.value)} required />
          </div>
          <div className="space-y-2 md:col-span-3">
            <Label>Note</Label>
            <Input value={note} onChange={(e)=>setNote(e.target.value)} placeholder="Ex: acompte, espèce, etc." />
          </div>
          <Button type="submit" disabled={isLoading || !amount}>Enregistrer</Button>
        </form>
      </CardContent>
    </Card>
  )
}
