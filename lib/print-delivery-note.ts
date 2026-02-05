"use client"

import jsPDF from "jspdf"
import autoTable from "jspdf-autotable"
import type { ClientOrder, OrderedAccessoryItem } from "@/lib/types"

type DeliveryPrintOptions = { printedBy?: string }

const fmtMoney = (n: number) =>
  Number(n || 0)
    .toLocaleString("fr-FR", { minimumFractionDigits: 2 })
    .replace(/\u202F|\u00A0/g, " ") + " DA"

const safe = (s?: any) => (s ?? "").toString() || "—"

const normalizeItems = (order: any): OrderedAccessoryItem[] => {
  if (Array.isArray(order?.orderedAccessoryItems) && order.orderedAccessoryItems.length) {
    return order.orderedAccessoryItems as OrderedAccessoryItem[]
  }
  const names = Array.isArray(order?.orderedAccessories) ? order.orderedAccessories : []
  return names.map((name: string) => ({
    id: 0,
    name,
    unitPrice: 0,
    qty: 1,
    discountPct: 0,
    lineTotal: 0,
    delivered: false,
  }))
}

export async function printDeliveryNote(order: ClientOrder, opts: DeliveryPrintOptions = {}) {
  const doc = new jsPDF("p", "pt", "a4")
  const W = doc.internal.pageSize.getWidth()
  const M = 40
  const CONTENT = W - 2 * M
  let y = 40

  const items = normalizeItems(order)
  const delivered = items.filter((i) => i.delivered)
  const pending = items.filter((i) => !i.delivered)

  const total = Number((order as any).totalAmount) || items.reduce((s, i) => s + (Number(i.lineTotal) || 0), 0)
  const paid =
    Number((order as any).paidAmount) ||
    (Array.isArray((order as any).payments)
      ? (order as any).payments.reduce((s: number, p: any) => s + Number(p?.amount || 0), 0)
      : 0)
  const remaining = Math.max(0, total - paid)

  doc.setFont("helvetica", "bold")
  doc.setFontSize(18)
  doc.text("Bon de livraison accessoires", M, y)

  doc.setFontSize(10)
  doc.setFont("helvetica", "normal")
  const rightLines = [
    `N°: ${safe(order.id)}`,
    `Imprimé le: ${new Date().toLocaleString("fr-FR")}`,
    opts.printedBy ? `Imprimé par: ${opts.printedBy}` : "",
  ].filter(Boolean)
  rightLines.forEach((line, i) => doc.text(line, W - M, y + i * 14, { align: "right" }))

  y += 30

  // Client + véhicule info
  const infoLines = [
    `Client: ${(order.firstName || "") + " " + (order.lastName || "")}`.trim(),
    order.phoneNumber ? `Téléphone: ${order.phoneNumber}` : "",
    order.vehicleModel ? `Véhicule: ${order.vehicleModel}` : "",
    order.chassisNumber ? `VIN: ${order.chassisNumber}` : "",
    order.appointmentDate ? `Date de livraison VN: ${order.appointmentDate}` : "",
    (order as any).rdvDateTime ? `RDV: ${(order as any).rdvDateTime}` : "",
    (order as any).restitutionDateTime ? `Restitution: ${(order as any).restitutionDateTime}` : "",
  ].filter(Boolean)

  doc.setFont("helvetica", "bold")
  doc.text("Infos commande", M, y + 15)
  doc.setFont("helvetica", "normal")
  infoLines.forEach((line, i) => doc.text(line, M + 12, y + 32 + i * 14))

  let currentY = y + 32 + infoLines.length * 14 + 10

  const sectionTitle = (title: string) => {
    doc.setFont("helvetica", "bold")
    doc.setFontSize(12)
    doc.text(title, M, currentY)
    doc.setFontSize(10)
    doc.setFont("helvetica", "normal")
    currentY += 6
  }

  const renderTable = (rows: any[]) => {
    autoTable(doc, {
      startY: currentY + 10,
      head: [["Accessoire", "Qté", "PU", "Total", "Livré le", "Livré par"]],
      body: rows,
      theme: "grid",
      styles: { fontSize: 9, cellPadding: 5, textColor: [0, 0, 0] },
      headStyles: { fillColor: [240, 240, 240], textColor: [0, 0, 0] },
      margin: { left: M, right: M },
    })
    currentY = (doc as any).lastAutoTable.finalY + 10
  }

  // Delivered
  currentY += 6
  sectionTitle("Accessoires livrés")
  if (delivered.length === 0) {
    doc.text("Aucun accessoire livré.", M, currentY + 16)
    currentY += 24
  } else {
    const rows = delivered.map((i) => [
      safe(i.name),
      String(i.deliveredQty ?? i.qty ?? 0),
      fmtMoney(Number(i.unitPrice) || 0),
      fmtMoney(Number(i.lineTotal) || 0),
      i.deliveredAt ? new Date(i.deliveredAt).toLocaleString("fr-FR") : "—",
      i.deliveredBy || opts.printedBy || "—",
    ])
    renderTable(rows)
  }

  // Pending
  currentY += 6
  sectionTitle("À livrer")
  if (pending.length === 0) {
    doc.text("Aucun accessoire en attente.", M, currentY + 16)
    currentY += 24
  } else {
    const rows = pending.map((i) => [
      safe(i.name),
      String(i.qty || 0),
      fmtMoney(Number(i.unitPrice) || 0),
      fmtMoney(Number(i.lineTotal) || 0),
      "—",
      "—",
    ])
    renderTable(rows)
  }

  
  currentY += 10
  doc.setFont("helvetica", "bold")
  doc.text("Paiement", M, currentY)
  doc.setFont("helvetica", "normal")
  currentY += 16
  const recap = [
    ["Total accessoires", fmtMoney(total)],
    ["Payé", fmtMoney(paid)],
    ["Restant dû", fmtMoney(remaining)],
  ]
  recap.forEach(([label, val], idx) => {
    doc.text(label, M + 10, currentY + idx * 14)
    doc.text(val, M + CONTENT / 2, currentY + idx * 14, { align: "right" })
  })
  currentY += recap.length * 14 + 24


  doc.text("Livré par:", M, currentY)
  doc.text("Reçu par:", W / 2, currentY)
  doc.line(M, currentY + 12, M + 180, currentY + 12)
  doc.line(W / 2, currentY + 12, W / 2 + 180, currentY + 12)

  doc.save(`Bon_de_livraison_${safe(order.id)}.pdf`)
}
