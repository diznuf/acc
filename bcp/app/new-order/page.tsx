"use client";

import { useAuth } from "@/components/auth-provider";
import { Header } from "@/components/header";
import { ClientOrderForm } from "@/components/client-order-form";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { ArrowLeft, Printer } from "lucide-react";
import { printOrderPDF } from "@/lib/print-order";
import Link from "next/link";
import { useState, useMemo } from "react";

type Draft = Record<string, any>; // form’s current values (we’ll map them below)

export default function NewOrderPage() {
  const { isAuthenticated, user } = useAuth();
  const router = useRouter();

  if (!isAuthenticated) {
    router.push("/");
    return null;
  }

  // role helpers
  const role = user?.role;
  const isPrimaryLike = role === "primary" || role === "primary-lite";

  // --- draft state coming from the form ---
  const [draft, setDraft] = useState<Draft | null>(null);

  // normalize draft -> printOrderPDF Order shape
  const printableOrder = useMemo(() => {
    if (!draft) return null;

    // try to read commonly-used keys from your form; adjust if your names differ
    const accessories =
      draft.accessories ||
      draft.orderedAccessories ||
      draft.items ||
      [];

    return {
      id: "NOUVELLE",                        // not saved yet
      createdAt: new Date().toISOString(),
      customerName:
        draft.customerName ||
        draft.fullName ||
        `${draft.firstName ?? ""} ${draft.lastName ?? ""}`.trim(),
      customerPhone: draft.customerPhone || draft.phone || draft.tel,
      vin: draft.vin,
      plate: draft.plate || draft.immatriculation,
      brand: draft.brand || draft.marque,
      model: draft.model || draft.modele,
      year: draft.year || draft.annee,
      color: draft.color || draft.couleur,
      notes: draft.notes || draft.remark || "",
      accessories: accessories.map((i: any) => ({
        name: i.name ?? i.designation ?? "",
        unitPrice: Number(i.unitPrice ?? i.price ?? 0),
        qty: Number(i.qty ?? i.quantity ?? 1),
        discountPct: Number(i.discountPct ?? i.discount ?? 0),
        delivered: !!i.delivered,
      })),
    };
  }, [draft]);

  const handlePrint = () => {
    if (!printableOrder) return;
    printOrderPDF(printableOrder, {
      locale: "fr-DZ",
      currency: "DZD",
      printedBy: user?.name || user?.email || "Utilisateur",
      titleOverride: "Bon de commande (brouillon)",
    });
  };

  // Only primary-like can create/print a new order
  if (!isPrimaryLike) {
    return (
      <div className="min-h-screen bg-background">
        <Header />
        <main className="container mx-auto px-4 py-8">
          <div className="text-center space-y-4">
            <h2 className="text-2xl font-bold">Accès refusé</h2>
            <p className="text-muted-foreground">
              Seuls les utilisateurs primaires peuvent créer ou imprimer une nouvelle commande.
            </p>
            <Button asChild>
              <Link href="/dashboard">Aller au tableau de bord</Link>
            </Button>
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background">
      <Header />
      <main className="container mx-auto px-4 py-8">
        <div className="mb-6 flex items-center justify-between gap-3">
          <Button variant="ghost" asChild>
            <Link href="/dashboard">
              <ArrowLeft className="h-4 w-4 mr-2" />
              Retour au tableau de bord
            </Link>
          </Button>

          <Button
            type="button"
            variant="outline"
            onClick={handlePrint}
            disabled={!printableOrder}
            title={!printableOrder ? "Complétez d'abord le formulaire" : "Imprimer en PDF"}
          >
            <Printer className="h-4 w-4 mr-2" />
            Imprimer (PDF)
          </Button>
        </div>

        {/* The form reports its current values via onDraftChange */}
        <ClientOrderForm
          onDraftChange={setDraft}
          onSuccess={() => router.push("/dashboard")}
        />
      </main>
    </div>
  );
}
