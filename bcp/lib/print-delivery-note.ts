// lib/print-delivery-note.ts
import jsPDF from "jspdf";
import "jspdf-autotable";

/** Types adapted to your current app */
export type Accessory = {
  name?: string;            // designation
  reference?: string;       // optional SKU
  qty?: number;
  unitPrice?: number;       // sale_price
  discountPct?: number;     // ignored in this template (can add if you want)
  delivered?: boolean;      // to fill "Qté livrée" if needed
};

export type DeliveryNoteOrder = {
  id: string | number;
  order_date?: string;      // ISO or plain date string
  client_name?: string;
  client_phone?: string;
  numero_d_or?: string;     // optional extra field you used before
  seller?: string;
  companionName?: string;

  // Current project fields we might have (we'll map them):
  firstName?: string;
  lastName?: string;
  phoneNumber?: string;

  // The items we print:
  items?: Array<{
    reference?: string;
    designation?: string;
    quantity?: number;      // Qté commandée
    sale_price?: number;
    deliveredQty?: number;  // Qté livrée
  }>;

  // From our accessories-based flow:
  orderedAccessoryItems?: Accessory[];
  accessories?: Accessory[];
};

/** Format number like your Vue code did */
function formatNumber(val: number | undefined) {
  const n = Number(val || 0);
  return n
    .toLocaleString("fr-FR", { minimumFractionDigits: 2 })
    .replace(/\u202F|\u00A0/g, " ");
}

/** Load an image to dataURL (works for /public/ paths) */
async function loadImageAsDataURL(path: string): Promise<string | null> {
  try {
    const resp = await fetch(path);
    const blob = await resp.blob();
    return await new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as string);
      reader.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}

/** Map our various order shapes to the table rows your template expects */
function mapRows(order: DeliveryNoteOrder) {
  const rows: any[][] = [];
  let sumTotal = 0;

  const directItems = Array.isArray(order.items) ? order.items : [];

  // If we don't have `items`, try to map accessories to items
  const acc =
    Array.isArray(order.orderedAccessoryItems) && order.orderedAccessoryItems.length
      ? order.orderedAccessoryItems
      : Array.isArray(order.accessories)
      ? order.accessories
      : [];

  const mappedFromAccessories = acc.map((a) => ({
    reference: a.reference || "", // often empty in accessories
    designation: a.name || "",
    quantity: Number(a.qty || 0),
    deliveredQty: typeof a.delivered === "boolean" ? Number(a.delivered ? a.qty || 0 : 0) : Number(a.qty || 0),
    sale_price: Number(a.unitPrice || 0),
  }));

  const list = directItems.length ? directItems : mappedFromAccessories;

  list.forEach((item) => {
    const q = Number(item.quantity || 0);
    const p = Number(item.sale_price || 0);
    const lineTotal = q * p;
    sumTotal += lineTotal;

    rows.push([
      item.reference || "N/A",
      item.designation || "N/A",
      String(q),                                 // Qté commandée
      String(item.deliveredQty ?? q),            // Qté livrée
      `${formatNumber(p)} DZD`,                  // Prix unitaire
      `${formatNumber(lineTotal)} DZD`,          // Total
      "",                                        // Observations
    ]);
  });

  return { rows, sumTotal };
}

/** Main: print the BL with the exact style of your Vue template */
export async function printDeliveryNotePDF(inputOrder: DeliveryNoteOrder) {
  // normalize some fields from current form if needed
  const order: DeliveryNoteOrder = {
    ...inputOrder,
    client_name:
      inputOrder.client_name ||
      `${inputOrder.firstName ?? ""} ${inputOrder.lastName ?? ""}`.trim() ||
      "N/A",
    client_phone: inputOrder.client_phone || inputOrder.phoneNumber || "N/A",
    order_date: inputOrder.order_date || new Date().toISOString().split("T")[0],
  };

  const doc = new jsPDF("p", "pt", "a4");
  const pageWidth = doc.internal.pageSize.getWidth();
  const marginLeft = 40;
  let currentY = 40;

  // Title
  doc.setFont("helvetica", "bold");
  doc.setFontSize(14);
  doc.text(`BON DE LIVRAISON N°${order.id}`, pageWidth - 200, currentY);

  // Date (like your template)
  currentY += 20;
  const todayStr = new Date().toLocaleDateString("fr-FR");
  doc.setFont("helvetica", "normal");
  doc.setFontSize(10);
  doc.text(`Date : ${todayStr}`, pageWidth - 200, currentY);

  // Logo – load from /public/acs.png
  // (Place your logo at: project-root/public/acs.png)
  const dataUrl = await loadImageAsDataURL("/acs.png");
  if (dataUrl) {
    doc.addImage(dataUrl, "PNG", marginLeft, 20, 100, 100);
  }

  // Company info box
  const boxY = 100;
  const boxWidth = 220;
  const boxHeight = 100;

  doc.rect(marginLeft, boxY, boxWidth, boxHeight);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9);
  doc.text("EURL AUTOFIS CAR SERVICE", marginLeft + 10, boxY + 15);
  doc.setFont("helvetica", "normal");
  doc.text("Agent Agréé Stellantis El Djazair", marginLeft + 10, boxY + 30);
  doc.text("Bazer sakhra, Laaouazga, Rte n77, El Eulma", marginLeft + 10, boxY + 45);
  doc.text("Téléphone : 0660 63 17 16", marginLeft + 10, boxY + 60);
  doc.text("Email : magasin@autofis-eleulma.com", marginLeft + 10, boxY + 75);

  // Client info box (right)
  const rightBoxX = marginLeft + boxWidth + 20;
  doc.rect(rightBoxX, boxY, boxWidth, boxHeight);
  let textY = boxY + 15;
  doc.setFont("helvetica", "bold");
  doc.text(`Bon de livraison n° : ${order.id}`, rightBoxX + 10, textY);
  textY += 15;
  doc.text(`Client : ${order.client_name || "N/A"}`, rightBoxX + 10, textY);
  textY += 15;
  doc.text(`Téléphone : ${order.client_phone || "N/A"}`, rightBoxX + 10, textY);
  textY += 15;
  doc.text(`Numéro d'Or : ${order.numero_d_or || "N/A"}`, rightBoxX + 10, textY);

  // Next section
  const headingY = boxY + boxHeight + 40;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10);
  doc.text(`Votre commande du : ${order.order_date || "N/A"}`, marginLeft, headingY);

  // Seller/Companion small table
  const sellerTableStartY = headingY + 15;
  (doc as any).autoTable({
    startY: sellerTableStartY,
    head: [["Champ", "Détail"]],
    body: [
      ["Vendeur", order.seller || "N/A"],
      ["Compagnon", order.companionName || "N/A"],
    ],
    theme: "grid",
    headStyles: { fillColor: [200, 200, 200], textColor: 0, fontStyle: "bold", fontSize: 10 },
    bodyStyles: { fontSize: 9 },
    styles: { cellPadding: 5 },
  });

  const afterSellerTableY = (doc as any).lastAutoTable.finalY + 15;

  // Build rows from items / accessories
  const { rows, sumTotal } = mapRows(order);

  // Foot (final row with sum)
  const foot = [
    [
      { content: "", colSpan: 5, styles: { fillColor: [255, 255, 255] } },
      { content: "Montant total du BL:", styles: { fontStyle: "bold", halign: "right" } },
      { content: `${formatNumber(sumTotal)} DZD`, styles: { halign: "right" } },
    ],
  ];

  (doc as any).autoTable({
    startY: afterSellerTableY,
    head: [[
      "Référence",
      "Description",
      "Qté commandée",
      "Qté livrée",
      "Prix unitaire",
      "Total",
      "Observations",
    ]],
    body: rows,
    foot,
    theme: "grid",
    headStyles: {
      fillColor: [200, 200, 200],
      textColor: 0,
      fontStyle: "bold",
      fontSize: 10,
    },
    bodyStyles: {
      fontSize: 9,
    },
    footStyles: {
      fillColor: [255, 255, 255],
      textColor: 0,
      fontStyle: "bold",
      fontSize: 10,
    },
    styles: { cellPadding: 5 },
  });

  // Save
  doc.save(`Bon_De_Livraison_${order.id}.pdf`);
}
