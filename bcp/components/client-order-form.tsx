"use client"

import React, { useEffect, useRef, useState } from "react"
import { useAuth } from "@/components/auth-provider"
import { createOrder } from "@/lib/storage"
import type { ClientOrderInput, DeliveryStatus } from "@/lib/types"
import type { OrderedAccessoryItem } from "@/lib/types"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Alert, AlertDescription } from "@/components/ui/alert"

import { AccessoriesModal } from "@/components/accessories-modal"
import { printOrderPDF } from "@/lib/print-order"

interface ClientOrderFormProps {
  onSuccess?: () => void
  onDraftChange?: (values: any) => void
}

// helper for money if you want to format accessory totals in the summary
const money = (n: number) =>
  (Number(n) || 0).toLocaleString("fr-DZ", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " DZD"

export function ClientOrderForm({ onSuccess, onDraftChange }: ClientOrderFormProps) {
  const { user } = useAuth()

  const [isSubmitting, setIsSubmitting] = useState(false)
  const [successMessage, setSuccessMessage] = useState("")
  const [initialPaid, setInitialPaid] = useState<string>("")

  // Accessories modal state
  const [accOpen, setAccOpen] = useState(false)
  const [accItems, setAccItems] = useState<OrderedAccessoryItem[]>([])

  // Keep the last created order to allow re-print from success alert
  const createdRef = useRef<any | null>(null)

  // Main form data — extend with optional orderedAccessoryItems (JSON-friendly; backend stores whole payload)
  const [formData, setFormData] = useState<ClientOrderInput & { orderedAccessoryItems?: OrderedAccessoryItem[] }>({
    lastName: "",
    firstName: "",
    phoneNumber: "",
    chassisNumber: "",
    vehicleModel: "",
    totalAmount: 0,
    paymentDate: new Date().toISOString().split("T")[0],
    deliveryStatus: "not-delivered" as DeliveryStatus,
    orderedAccessories: [],
    appointmentDate: "",
    serviceStatus: "not-serviced",
    observations: "",
    orderedAccessoryItems: [],
  })

  const handleInputChange = (field: keyof ClientOrderInput | "orderedAccessoryItems", value: any) => {
    setFormData((prev) => ({ ...prev, [field]: value }))
  }

    // Helper to compute total from items
function accessoriesTotal(items: OrderedAccessoryItem[]) {
  return (items || []).reduce((sum, i) => {
    const qty = Number(i.qty) || 0
    const pu  = Number(i.unitPrice) || 0
    const d   = Math.min(100, Math.max(0, Number(i.discountPct) || 0))
    return sum + qty * pu * (1 - d / 100)
  }, 0)
}

const [totalTouched, setTotalTouched] = useState(false)

function onConfirmAccessories(items: OrderedAccessoryItem[]) {
  setAccItems(items)

  const names = items.map(i => i.name)
  const autoTotal = accessoriesTotal(items)

  setFormData(prev => ({
    ...prev,
    orderedAccessories: names,
    orderedAccessoryItems: items,
    totalAmount: autoTotal,              // ← autofill here
  }))

}

  useEffect(() => {
  if (!totalTouched) {
    setFormData(prev => ({
      ...prev,
      totalAmount: accessoriesTotal(accItems),
    }))
  }
}, [accItems])




  // 🔔 Emit live draft to parent (new-order page) for the Print Draft button
  useEffect(() => {
    if (!onDraftChange) return
    onDraftChange({
      // normalize common keys the PDF util expects
      customerName: `${formData.firstName ?? ""} ${formData.lastName ?? ""}`.trim(),
      customerPhone: formData.phoneNumber,
      vin: formData.chassisNumber,
      plate: undefined, // none in this form yet
      brand: undefined,
      model: formData.vehicleModel,
      year: undefined,
      color: undefined,
      notes: formData.observations,
      // pass accessories with numeric fields
      accessories: (formData.orderedAccessoryItems?.length ? formData.orderedAccessoryItems : accItems).map((i) => ({
        name: i.name ?? "",
        unitPrice: Number(i.unitPrice ?? 0),
        qty: Number(i.qty ?? 1),
        discountPct: Number(i.discountPct ?? 0),
        delivered: !!i.delivered,
      })),
      // also include raw form if needed upstream
      ...formData,
    })
  }, [formData, accItems, onDraftChange])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!user) return
    setIsSubmitting(true)
    setSuccessMessage("")

    try {
      const payload: ClientOrderInput & { orderedAccessoryItems?: OrderedAccessoryItem[] } = {
        ...formData,
        paymentAmount: Number(initialPaid) || 0,
        orderedAccessories: formData.orderedAccessories ?? [],
        orderedAccessoryItems: formData.orderedAccessoryItems ?? accItems,
      }
      payload.totalAmount = accessoriesTotal(payload.orderedAccessoryItems || [])
      const order = await createOrder(payload)
      createdRef.current = order
      setSuccessMessage(`Commande ${order.id} créée avec succès !`)

      // Immediate print (optional — you already had this)
      try {
       await printOrderPDF({
  ...order,                      // saved order from backend
  orderedAccessoryItems: order.orderedAccessoryItems?.length
    ? order.orderedAccessoryItems
    : (formData.orderedAccessoryItems || []),
}, { printedBy: user?.name || user?.email || "Utilisateur" });
      } catch {
        // silent failure for print
      }

      // Reset form
      setFormData({
        lastName: "",
        firstName: "",
        phoneNumber: "",
        chassisNumber: "",
        vehicleModel: "",
        totalAmount: 0,
        paymentDate: new Date().toISOString().split("T")[0],
        deliveryStatus: "not-delivered",
        orderedAccessories: [],
        appointmentDate: "",
        serviceStatus: "not-serviced",
        observations: "",
        orderedAccessoryItems: [],
      })
      setInitialPaid("")
      setAccItems([])

      onSuccess?.()
    } catch (error) {
      console.error("[v0] Error creating order:", error)
    } finally {
      setIsSubmitting(false)
    }
  }

  // if items do not already contain lineTotal, fallback compute on the fly
  const totalAccessories = accItems.reduce((s, i) => {
    const unit = Number(i.unitPrice || 0)
    const qty = Number(i.qty || 0)
    const d = Math.min(100, Math.max(0, Number(i.discountPct || 0)))
    const gross = unit * qty
    const net = gross * (1 - d / 100)
    const line = typeof (i as any).lineTotal === "number" ? (i as any).lineTotal : net
    return s + line
  }, 0)

  return (
    <Card>
      <CardHeader>
        <CardTitle>Nouvelle commande client</CardTitle>
        <CardDescription>
          Saisir les informations du client et du véhicule. Le N° de châssis est optionnel et peut être ajouté plus
          tard.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={handleSubmit} className="space-y-6">
          {successMessage && (
            <Alert>
              <AlertDescription className="flex items-center justify-between gap-4">
                <span>{successMessage}</span>
                <Button
                  variant="outline"
                  size="sm"
                  type="button"
                  onClick={() => {
                    if (createdRef.current) printOrderPDF(createdRef.current)
                  }}
                >
                  Imprimer le PDF
                </Button>
              </AlertDescription>
            </Alert>
          )}

          {/* Client Information */}
          <div className="space-y-4">
            <h3 className="text-lg font-semibold">Informations client</h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="lastName">Nom *</Label>
                <Input
                  id="lastName"
                  value={formData.lastName || ""}
                  onChange={(e) => handleInputChange("lastName", e.target.value)}
                  required
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="firstName">Prénom *</Label>
                <Input
                  id="firstName"
                  value={formData.firstName || ""}
                  onChange={(e) => handleInputChange("firstName", e.target.value)}
                  required
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="phoneNumber">Numéro de téléphone *</Label>
                <Input
                  id="phoneNumber"
                  type="tel"
                  value={formData.phoneNumber || ""}
                  onChange={(e) => handleInputChange("phoneNumber", e.target.value)}
                  required
                />
              </div>
            </div>
          </div>

          {/* Vehicle Information */}
          <div className="space-y-4">
            <h3 className="text-lg font-semibold">Informations véhicule</h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="chassisNumber">Numéro de châssis (optionnel)</Label>
                <Input
                  id="chassisNumber"
                  value={formData.chassisNumber || ""}
                  onChange={(e) => handleInputChange("chassisNumber", e.target.value)}
                  placeholder="Peut être ajouté plus tard"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="vehicleModel">Modèle de véhicule *</Label>
                <Input
                  id="vehicleModel"
                  value={formData.vehicleModel || ""}
                  onChange={(e) => handleInputChange("vehicleModel", e.target.value)}
                  required
                />
              </div>
            </div>
          </div>

          {/* Accessories (Modal) */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-semibold">Accessoires commandés</h3>
              <Button type="button" onClick={() => setAccOpen(true)}>
                Ajouter / Modifier
              </Button>
            </div>

            {accItems.length === 0 ? (
              <p className="text-sm text-muted-foreground">Aucun accessoire sélectionné.</p>
            ) : (
              <div className="rounded-md border">
                <table className="w-full text-sm">
                  <thead className="bg-muted">
                    <tr>
                      <th className="p-2 text-left">Accessoire</th>
                      <th className="p-2 text-right">PU</th>
                      <th className="p-2 text-right">Qté</th>
                      <th className="p-2 text-right">Remise %</th>
                      <th className="p-2 text-right">Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {accItems.map((i, idx) => {
                      const unit = Number(i.unitPrice || 0)
                      const qty = Number(i.qty || 0)
                      const d = Math.min(100, Math.max(0, Number(i.discountPct || 0)))
                      const gross = unit * qty
                      const net = gross * (1 - d / 100)
                      const line = typeof (i as any).lineTotal === "number" ? (i as any).lineTotal : net
                      return (
                        <tr key={idx} className="border-t">
                          <td className="p-2">{i.name}</td>
                          <td className="p-2 text-right">{money(unit)}</td>
                          <td className="p-2 text-right">{qty}</td>
                          <td className="p-2 text-right">{i.discountPct ?? 0}%</td>
                          <td className="p-2 text-right">{money(line)}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                  <tfoot>
                    <tr>
                      <td colSpan={4} className="p-2 text-right font-semibold">
                        Total accessoires
                      </td>
                      <td className="p-2 text-right font-semibold">{money(totalAccessories)}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}

            <AccessoriesModal
              open={accOpen}
              onClose={() => setAccOpen(false)}
              onConfirm={onConfirmAccessories}
              initialItems={accItems}
            />
          </div>

          {/* Payment Information */}
          <div className="space-y-4">
            <h3 className="text-lg font-semibold">Informations de paiement</h3>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="space-y-2">
                <Label htmlFor="totalAmount">Montant total *</Label>
<Input
  id="totalAmount"
  type="number"
  min="0"
  step="0.01"
  value={Number(formData.totalAmount || 0).toFixed(2)}
  readOnly
  aria-readonly
  className="bg-muted/40"
/>
              </div>
              <div className="space-y-2">
                <Label htmlFor="paymentAmount">Premier règlement (optionnel)</Label>
                <Input
                  id="paymentAmount"
                  type="number"
                  min="0"
                  step="0.01"
                  value={initialPaid}
                  onChange={(e) => setInitialPaid(e.target.value)}
                  placeholder="0,00"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="paymentDate">Date du premier règlement *</Label>
                <Input
                  id="paymentDate"
                  type="date"
                  value={formData.paymentDate || ""}
                  onChange={(e) => handleInputChange("paymentDate", e.target.value)}
                  required
                />
              </div>
            </div>
          </div>

          {/* Delivery & Service */}
          <div className="space-y-4">
            <h3 className="text-lg font-semibold">Livraison et service</h3>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="space-y-2">
                <Label htmlFor="deliveryStatus">Statut de livraison VN</Label>
                <Select
                  value={formData.deliveryStatus}
                  onValueChange={(v) => setFormData((s) => ({ ...s, deliveryStatus: v as any }))}
                >
                  <SelectTrigger id="deliveryStatus">
                    <SelectValue placeholder="Choisir un statut" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="not-delivered">Non livrée</SelectItem>
                    <SelectItem value="in-park">VN au Parc</SelectItem>
                    <SelectItem value="delivered">Livrée</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-2">
                <Label htmlFor="appointmentDate">Date de Livraison</Label>
                <Input
                  id="appointmentDate"
                  type="date"
                  value={formData.appointmentDate || ""}
                  onChange={(e) => handleInputChange("appointmentDate", e.target.value)}
                  placeholder="AAAA-MM-JJ"
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="serviceStatus">Statut du service *</Label>
                <Select
                  value={formData.serviceStatus}
                  onValueChange={(value) => handleInputChange("serviceStatus", value)}
                >
                  <SelectTrigger id="serviceStatus">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="not-serviced">Non servi</SelectItem>
                    <SelectItem value="partially-serviced">Partiellement servi</SelectItem>
                    <SelectItem value="serviced">Servi</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
          </div>

          {/* Observations */}
          <div className="space-y-2">
            <Label htmlFor="observations">Observations</Label>
            <Textarea
              id="observations"
              value={formData.observations || ""}
              onChange={(e) => handleInputChange("observations", e.target.value)}
              rows={4}
              placeholder="Entrer toutes observations ou notes initiales..."
            />
          </div>

          <Button type="submit" className="w-full" disabled={isSubmitting}>
            {isSubmitting ? "Création de la commande..." : "Créer la commande"}
          </Button>
        </form>
      </CardContent>
    </Card>
  )
}
