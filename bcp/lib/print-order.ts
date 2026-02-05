// lib/print-order.ts
"use client";

import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";

export type OrderedAccessoryItem = {
  name?: string;
  reference?: string;
  qty?: number;
  unitPrice?: number;
  discountPct?: number;
  delivered?: boolean;
};

export type OrderLike = {
  id: string | number;
  createdAt?: string;

  // client
  customerName?: string;
  customerPhone?: string;
  firstName?: string;
  lastName?: string;
  phoneNumber?: string;

  // vehicle
  model?: string;
  vehicleModel?: string;

  // items
  accessories?: OrderedAccessoryItem[];
  orderedAccessoryItems?: OrderedAccessoryItem[];

  notes?: string;

  // optional payments/total we try to read
  paymentAmount?: number;
  paidAmount?: number;
  firstPayment?: number;
  totalAmount?: number;
  payments?: Array<{ amount?: number }>;

  // --- NEW: flexible creator fields we might receive ---
  createdByName?: string;
  createdByEmail?: string;
  createdBy?: string | { name?: string; email?: string };
  createdUser?: { name?: string; email?: string };
  user?: { name?: string; email?: string };
  created_by?: string;
  created_user_name?: string;
};

type PrintOpts = {
  // printedBy is ignored for display now; we keep it for backwards compat
  printedBy?: string;
  currency?: "DZD" | "TND" | "EUR";
};

/* ---------- helpers ---------- */

const fmtDA = (n: number) =>
  Number(n || 0)
    .toLocaleString("fr-FR", { minimumFractionDigits: 2 })
    .replace(/\u202F|\u00A0/g, " ") + " DA";

const safe = (s: any) => (s ?? "").toString();

const nameFromEmail = (e?: string) =>
  (e || "").includes("@") ? (e || "").split("@")[0] : e || "";

const pickCreatedBy = (o: any, fallback?: string) => {
  // Try common shapes first
  let v =
    o?.createdByName ||
    (typeof o?.createdBy === "string" ? o.createdBy : o?.createdBy?.name) ||
    o?.createdUser?.name ||
    o?.user?.name ||
    o?.created_user_name ||
    o?.created_by ||
    // emails → username
    nameFromEmail(
      o?.createdByEmail || o?.createdBy?.email || o?.createdUser?.email || o?.user?.email
    ) ||
    fallback;

  // If it still looks like an email, strip domain
  if (v && String(v).includes("@")) v = nameFromEmail(String(v));
  return v || undefined;
};

/* ---------- MAIN ---------- */

export async function printOrderPDF(orderIn: OrderLike, opts: PrintOpts = {}) {
  // Normalize client & vehicle
  const clientName =
    orderIn.customerName ||
    `${orderIn.firstName ?? ""} ${orderIn.lastName ?? ""}`.trim();
  const clientPhone = orderIn.customerPhone || orderIn.phoneNumber || "";
  const model = orderIn.model || orderIn.vehicleModel || "";

  // Items
  const items: OrderedAccessoryItem[] =
    (orderIn.accessories && orderIn.accessories.length
      ? orderIn.accessories
      : orderIn.orderedAccessoryItems) || [];

  // --- doc & page metrics ---
  const doc = new jsPDF("p", "pt", "a4");
  const W = doc.internal.pageSize.getWidth(); // ~595pt
  const M = 40; // page outer margin
  let y = 40;

  // Content box (page minus margins)
  const CONTENT_WIDTH = W - 2 * M;

  // TABLE takes the whole content width (so it's visually balanced)
  const TABLE_WIDTH = CONTENT_WIDTH;
  const TABLE_LEFT = M; // flush with content area

  // Column widths (we’ll scale within TABLE_WIDTH)
  let COL_QTY = 60;
  let COL_UNIT = 110;
  let COL_DISC = 70;
  let COL_TOTAL = 130;
  let COL_NAME = 300;

  const sumColsDesired = COL_QTY + COL_UNIT + COL_DISC + COL_TOTAL + COL_NAME;
  const scale = Math.min(1, (TABLE_WIDTH - 2) / sumColsDesired);

  COL_QTY *= scale;
  COL_UNIT *= scale;
  COL_DISC *= scale;
  COL_TOTAL *= scale;
  COL_NAME = Math.max(200, COL_NAME * scale);

  // Typography
  const CELL_PADDING = 6;
  const HEAD_FONT = 11;
  const BODY_FONT = 10;

  // --- Header ---
  doc.setFont("helvetica", "bold");
  doc.setFontSize(18);
  doc.text("Bon de vente Accessoires", M, y);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(10);

  // Use the order CREATOR for the "Imprimé par" field
  const createdBy = pickCreatedBy(orderIn, opts.printedBy);

  const rightLines = [
    `N°: ${safe(orderIn.id)}`,
    `Date: ${new Date().toLocaleString("fr-FR")}`,
    createdBy ? `Imprimé par: ${createdBy}` : "",
  ].filter(Boolean);

  rightLines.forEach((line, i) => {
    doc.text(line, W - M, y + i * 14, { align: "right" });
  });

  // --- Company & Client boxes (fit inside content width) ---
  const boxY = 100;
  const GAP = 20;
  const boxW = (CONTENT_WIDTH - GAP) / 2; // fits exactly
  const boxH = 90;

  // Company box (left)
  doc.rect(M, boxY, boxW, boxH);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9);
  doc.text("EURL AUTOFIS CAR SERVICE", M + 10, boxY + 15);
  doc.setFont("helvetica", "normal");
  doc.text("Zone Industrielle, RN 05, El Eulma, Sétif", M + 10, boxY + 30);
  doc.text("Commercial: 0660 63 17 20", M + 10, boxY + 45);
  doc.text("Piéce de Rechange : 0660 63 17 16", M + 10, boxY + 60);
  doc.text("Email : magasin@autofis-eleulma.com", M + 10, boxY + 75);

  // Client box (right)
  const rightX = M + boxW + GAP;
  doc.rect(rightX, boxY, boxW, boxH);
  let tY = boxY + 15;
  doc.setFont("helvetica", "bold");
  doc.text(`Client`, rightX + 10, tY);
  doc.setFont("helvetica", "normal");
  tY += 15;
  doc.text(`Client: ${safe(clientName)}`, rightX + 10, tY);
  tY += 15;
  if (clientPhone) {
    doc.text(`Téléphone: ${safe(clientPhone)}`, rightX + 10, tY);
    tY += 15;
  }
  if (model) {
    doc.setFont("helvetica", "bold");
    doc.text(`Véhicule`, rightX + 10, tY);
    doc.setFont("helvetica", "normal");
    tY += 15;
    doc.text(`Modèle: ${safe(model)}`, rightX + 10, tY);
  }

  // --- Section title (aligned with table left edge) ---
  const headingY = boxY + boxH + 40;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(12);
  doc.text("Accessoires / Service", TABLE_LEFT, headingY);

  // --- Rows ---
  const rows: any[] = [];
  let sum = 0;
  items.forEach((it) => {
    const qty = Number(it.qty || 0);
    const pu = Number(it.unitPrice || 0);
    const total = qty * pu;
    sum += total;
    rows.push([
      it.name || "—",
      String(qty),
      fmtDA(pu),
      String(Math.round(Number(it.discountPct || 0))),
      fmtDA(total),
    ]);
  });

  // --- Table (center via margins; do NOT use startX) ---
  const startTableY = headingY + 12;
  const HEADERS = [["Désignation", "Qté", "PU", "Remise\u00A0%", "Total"]];

  autoTable(doc, {
    startY: startTableY,
    tableWidth: TABLE_WIDTH,
    margin: { left: TABLE_LEFT, right: W - TABLE_LEFT - TABLE_WIDTH, top: 0, bottom: 0 },
    head: HEADERS,
    body: rows.length ? rows : [["—", "0", fmtDA(0), "0", fmtDA(0)]],
    theme: "grid",
    styles: {
      cellPadding: CELL_PADDING,
      fontSize: BODY_FONT,
      lineColor: [205, 205, 205],
      lineWidth: 0.3,
      overflow: "linebreak",
      valign: "middle",
    },
    headStyles: { fillColor: [235, 235, 235], textColor: 0, fontStyle: "bold", fontSize: HEAD_FONT },
    alternateRowStyles: { fillColor: [250, 250, 250] },
    columnStyles: {
      0: { cellWidth: COL_NAME },
      1: { cellWidth: COL_QTY, halign: "right" },
      2: { cellWidth: COL_UNIT, halign: "right" },
      3: { cellWidth: COL_DISC, halign: "right" },
      4: { cellWidth: COL_TOTAL, halign: "right" },
    },
  });

  // --- Payments (Versement / Reste) ---
  let versement = 0;
  if (Array.isArray(orderIn.payments)) {
    versement = orderIn.payments.reduce((s, p) => s + Number(p?.amount || 0), 0);
  }
  if (!versement) {
    versement = Number(orderIn.paymentAmount ?? orderIn.paidAmount ?? orderIn.firstPayment ?? 0) || 0;
  }

  // prefer computed sum; fallback to declared totalAmount
  const grandTotal = sum || Number(orderIn.totalAmount || 0);
  const reste = Math.max(0, grandTotal - versement);

  // --- Recap box aligned with table right edge ---
  const afterTable = (doc as any).lastAutoTable.finalY + 12;
  const tBoxW = 300;
  const tBoxX = TABLE_LEFT + TABLE_WIDTH - tBoxW; // right-align to table

  doc.setFillColor(240, 240, 240);
  doc.rect(tBoxX, afterTable, tBoxW, 22, "F");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(11);
  doc.text("Récapitulatif", tBoxX + 10, afterTable + 15);

  let ry = afterTable + 40;
  doc.setFont("helvetica", "normal");
  doc.setFontSize(10);

  const lines: Array<[string, string]> = [
    ["Sous-total", fmtDA(grandTotal)],
    ["Remises", fmtDA(0)],
    ["Versement", fmtDA(versement)],
    ["Reste à payer", fmtDA(reste)],
    ["Total", fmtDA(grandTotal)],
  ];

  lines.forEach(([label, val]) => {
    doc.text(label, tBoxX + 10, ry);
    doc.text(val, tBoxX + tBoxW - 10, ry, { align: "right" });
    ry += 18;
  });

  doc.save(`Bon_De_Commande_${safe(orderIn.id)}.pdf`);
}
