"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  Download,
  Eye,
  FilePlus2,
  FileText,
  ImagePlus,
  Loader2,
  PenLine,
  Plus,
  Printer,
  Receipt,
  ShieldCheck,
  Sparkles,
  Trash2,
} from "lucide-react";
import { BackButton } from "@/components/BackButton";
import { Container } from "@/components/Container";
import { HowToUse } from "@/components/HowToUse";
import { saveBlobNative } from "@/lib/capacitor";
import {
  ACCENT_THEMES,
  CURRENCIES,
  calculateInvoiceTotals,
  formatMoney,
  generateInvoicePdf,
  type DiscountMode,
  type InvoiceData,
  type InvoiceDocType,
  type InvoiceLineItem,
  type InvoiceStatus,
} from "@/lib/invoicePdf";

const DRAFT_KEY = "toolverse_invoice_draft_v1";

function todayIso(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function addDaysIso(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function makeItemId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function createBlankData(docType: InvoiceDocType = "invoice"): InvoiceData {
  return {
    docType,
    status: docType === "receipt" ? "paid" : "unpaid",
    number: docType === "receipt" ? "RCP-2026-001" : "INV-2026-001",
    issueDate: todayIso(),
    dueDate: docType === "receipt" ? todayIso() : addDaysIso(14),
    reference: "",
    paymentMethod: docType === "receipt" ? "Bank Transfer / UPI" : "",
    currency: "USD",
    accentColor: "#0284c7",
    logoDataUrl: "",
    from: {
      name: "",
      email: "",
      phone: "",
      address: "",
      taxId: "",
    },
    to: {
      name: "",
      email: "",
      phone: "",
      address: "",
      taxId: "",
    },
    items: [
      { id: makeItemId(), description: "", quantity: 1, rate: 0 },
    ],
    taxLabel: "Tax",
    taxRate: 0,
    discountMode: "percent",
    discountValue: 0,
    shipping: 0,
    amountPaid: 0,
    notes: "Thank you for your business!",
    terms: "Payment due within 14 days via bank transfer or UPI.",
  };
}

function createSampleData(docType: InvoiceDocType = "invoice"): InvoiceData {
  return {
    docType,
    status: docType === "receipt" ? "paid" : "unpaid",
    number: docType === "receipt" ? "RCP-2026-042" : "INV-2026-042",
    issueDate: todayIso(),
    dueDate: docType === "receipt" ? todayIso() : addDaysIso(14),
    reference: "PO-8841",
    paymentMethod: docType === "receipt" ? "Credit Card (•••• 4242)" : "Bank Transfer / Wire",
    currency: "USD",
    accentColor: "#0284c7",
    logoDataUrl: "",
    from: {
      name: "Northwind Studio LLC",
      email: "billing@northwind.example",
      phone: "+1 (555) 234-5678",
      address: "420 Market Street, Suite 400\nSan Francisco, CA 94105",
      taxId: "US-94-1234567",
    },
    to: {
      name: "Acme Product Labs",
      email: "accounts@acme.example",
      phone: "+1 (555) 987-6543",
      address: "88 Congress Ave\nAustin, TX 78701",
      taxId: "US-74-7654321",
    },
    items: [
      {
        id: makeItemId(),
        description: "Brand Identity & Design System (UI Kit, Typography, Guidelines)",
        quantity: 1,
        rate: 1800,
      },
      {
        id: makeItemId(),
        description: "Next.js Landing Page Development & Responsive QA",
        quantity: 12,
        rate: 95,
      },
      {
        id: makeItemId(),
        description: "Cloudflare Hosting & Performance Setup",
        quantity: 1,
        rate: 250,
      },
    ],
    taxLabel: "Sales Tax",
    taxRate: 8.5,
    discountMode: "percent",
    discountValue: 5,
    shipping: 0,
    amountPaid: docType === "receipt" ? 3288.09 : 0,
    notes: "Thank you for working with us! Reach out if you have any questions about this bill.",
    terms: "Account Name: Northwind Studio LLC\nRouting: 021000021 · Account: 000123456789\nPlease include the invoice number as payment reference.",
  };
}

const howToUseSteps = [
  {
    title: "Choose Invoice or Receipt",
    description:
      "Toggle between Invoice and Receipt modes — labels, dates, and status badges adapt automatically.",
    icon: <Receipt className="h-5 w-5" />,
  },
  {
    title: "Add logo & branding",
    description:
      "Upload any PNG, JPG, WebP, or SVG logo and pick an accent color and currency (12 currencies supported).",
    icon: <ImagePlus className="h-5 w-5" />,
  },
  {
    title: "Enter business & client details",
    description:
      "Fill in names, addresses, emails, phones, and optional GSTIN/VAT/Tax ID numbers.",
    icon: <FileText className="h-5 w-5" />,
  },
  {
    title: "Add line items & tax",
    description:
      "Add unlimited rows with quantities and rates, plus discounts (% or flat), custom tax labels, and shipping.",
    icon: <Plus className="h-5 w-5" />,
  },
  {
    title: "Preview live",
    description:
      "Inspect the exact A4 invoice layout in real time. Your draft auto-saves locally in your browser.",
    icon: <Eye className="h-5 w-5" />,
  },
  {
    title: "Print or download PDF",
    description:
      "Generate a crisp multi-page PDF locally using pdf-lib or print directly with zero watermarks.",
    icon: <Download className="h-5 w-5" />,
  },
];

const STATUS_BADGE_UI: Record<
  InvoiceStatus,
  { label: string; className: string }
> = {
  paid: {
    label: "PAID",
    className: "border-emerald-600/40 bg-emerald-100 text-emerald-800",
  },
  partial: {
    label: "PARTIAL",
    className: "border-amber-600/40 bg-amber-100 text-amber-800",
  },
  unpaid: {
    label: "UNPAID",
    className: "border-rose-600/40 bg-rose-100 text-rose-800",
  },
  draft: {
    label: "DRAFT",
    className: "border-slate-400/50 bg-slate-100 text-slate-700",
  },
};

function rasterizeLogoToPng(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Could not read logo file."));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("Unsupported image format."));
      img.onload = () => {
        const maxW = 500;
        const maxH = 220;
        const scale = Math.min(maxW / img.width, maxH / img.height, 1);
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          reject(new Error("Canvas unavailable."));
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL("image/png"));
      };
      img.src = String(reader.result || "");
    };
    reader.readAsDataURL(file);
  });
}

const inputClass =
  "w-full rounded-xl border border-white/10 bg-slate-950/75 px-3 py-2 text-xs text-slate-100 outline-none transition placeholder:text-slate-500 focus:border-sky-500 light:border-slate-300 light:bg-white light:text-slate-900 light:placeholder:text-slate-400";

const labelClass =
  "mb-1 block text-[11px] font-medium text-slate-400 light:text-slate-600";

export default function InvoiceGeneratorPage() {
  const [data, setData] = useState<InvoiceData>(() => createSampleData("invoice"));
  const [hydrated, setHydrated] = useState(false);
  const [mobilePane, setMobilePane] = useState<"edit" | "preview">("edit");
  const [isExporting, setIsExporting] = useState(false);
  const [error, setError] = useState("");
  const logoInputRef = useRef<HTMLInputElement>(null);

  // Restore saved draft after hydration (prevents SSR mismatch)
  useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      try {
        const raw = localStorage.getItem(DRAFT_KEY);
        if (raw) {
          const parsed = JSON.parse(raw) as Partial<InvoiceData>;
          if (parsed && Array.isArray(parsed.items)) {
            setData((prev) => ({
              ...prev,
              ...parsed,
              from: { ...prev.from, ...(parsed.from || {}) },
              to: { ...prev.to, ...(parsed.to || {}) },
            }));
          }
        }
      } catch {
        // ignore corrupt draft
      }
      setHydrated(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Auto-save draft locally
  useEffect(() => {
    if (!hydrated) return;
    try {
      const payload = JSON.stringify(data);
      if (payload.length < 1_500_000) {
        localStorage.setItem(DRAFT_KEY, payload);
      }
    } catch {
      // ignore storage quota errors
    }
  }, [data, hydrated]);

  const totals = useMemo(() => calculateInvoiceTotals(data), [data]);

  function updateField<K extends keyof InvoiceData>(key: K, value: InvoiceData[K]) {
    setData((prev) => ({ ...prev, [key]: value }));
  }

  function updateParty(
    side: "from" | "to",
    field: keyof InvoiceData["from"],
    value: string,
  ) {
    setData((prev) => ({
      ...prev,
      [side]: { ...prev[side], [field]: value },
    }));
  }

  function updateItem(
    id: string,
    patch: Partial<Omit<InvoiceLineItem, "id">>,
  ) {
    setData((prev) => ({
      ...prev,
      items: prev.items.map((item) =>
        item.id === id ? { ...item, ...patch } : item,
      ),
    }));
  }

  function addItem() {
    setData((prev) => ({
      ...prev,
      items: [
        ...prev.items,
        { id: makeItemId(), description: "", quantity: 1, rate: 0 },
      ],
    }));
  }

  function removeItem(id: string) {
    setData((prev) => {
      if (prev.items.length <= 1) {
        return {
          ...prev,
          items: [{ id: makeItemId(), description: "", quantity: 1, rate: 0 }],
        };
      }
      return {
        ...prev,
        items: prev.items.filter((item) => item.id !== id),
      };
    });
  }

  function switchDocType(nextType: InvoiceDocType) {
    setData((prev) => {
      const prefix = nextType === "receipt" ? "RCP" : "INV";
      const nextNum = prev.number.replace(/^(INV|RCP)/i, prefix);
      return {
        ...prev,
        docType: nextType,
        number: nextNum === prev.number ? `${prefix}-2026-001` : nextNum,
        status: nextType === "receipt" ? "paid" : prev.status === "paid" ? "unpaid" : prev.status,
      };
    });
  }

  async function handleLogoUpload(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      setError("Please select an image file (PNG, JPG, WebP, or SVG) for your logo.");
      return;
    }
    try {
      setError("");
      const pngDataUrl = await rasterizeLogoToPng(file);
      updateField("logoDataUrl", pngDataUrl);
    } catch {
      setError("Could not process that logo image. Try a PNG or JPG file.");
    }
  }

  async function handleDownloadPdf() {
    setError("");
    setIsExporting(true);
    try {
      const blob = await generateInvoicePdf(data);
      const safeNum = (data.number || data.docType)
        .replace(/[^a-zA-Z0-9_-]+/g, "-")
        .replace(/^-|-$/g, "");
      await saveBlobNative(blob, `${safeNum || data.docType}.pdf`);
    } catch (err) {
      console.error("Invoice PDF generation failed:", err);
      setError(
        err instanceof Error
          ? err.message
          : "Could not generate PDF. Please check your inputs and try again.",
      );
    } finally {
      setIsExporting(false);
    }
  }

  function handlePrint() {
    if (typeof window === "undefined") return;
    setMobilePane("preview");
    requestAnimationFrame(() => {
      window.print();
    });
  }

  const badge = STATUS_BADGE_UI[data.status];
  const docTitle = data.docType === "receipt" ? "RECEIPT" : "INVOICE";
  const numberLabel = data.docType === "receipt" ? "Receipt #" : "Invoice #";
  const dueLabel = data.docType === "receipt" ? "Payment Date" : "Due Date";
  const showPaidRow = data.docType === "receipt" || data.amountPaid > 0;

  return (
    <Container className="py-12 sm:py-16">
      {/* Print-only stylesheet so ONLY the A4 paper preview prints */}
      <style jsx global>{`
        @media print {
          @page {
            size: A4;
            margin: 10mm;
          }
          body * {
            visibility: hidden !important;
          }
          #invoice-printable-paper,
          #invoice-printable-paper * {
            visibility: visible !important;
          }
          #invoice-printable-paper {
            position: fixed !important;
            left: 0 !important;
            top: 0 !important;
            width: 100% !important;
            max-width: none !important;
            box-shadow: none !important;
            border: none !important;
            border-radius: 0 !important;
            margin: 0 !important;
            background: #ffffff !important;
          }
        }
      `}</style>

      <div className="mb-8 flex flex-wrap items-center justify-between gap-3">
        <BackButton fallbackHref="/tools/developer-tools" />

      </div>

      {/* Header */}
      <div className="mx-auto max-w-3xl text-center">
        <h1 className="text-3xl font-bold tracking-tight text-white sm:text-5xl light:text-slate-900">
          Invoice &amp; Receipt Generator
        </h1>
        <p className="mt-4 text-base leading-7 text-slate-400 light:text-slate-600">
        Printable PDF invoices & receipts with logo, tax, discounts, 12 currencies — no signup, no watermark.
        </p>
      </div>

      {/* Top Action Bar */}
      <div className="mt-8 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/10 bg-white/[0.03] p-3 light:border-slate-200 light:bg-white">
        <div className="inline-flex rounded-xl border border-white/10 bg-slate-950/70 p-0.5 light:border-slate-200 light:bg-slate-100">
          <button
            type="button"
            onClick={() => switchDocType("invoice")}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${
              data.docType === "invoice"
                ? "bg-sky-600 text-white shadow-sm"
                : "text-slate-400 hover:text-white light:text-slate-600"
            }`}
          >
            <FileText className="h-3.5 w-3.5" />
            Invoice
          </button>
          <button
            type="button"
            onClick={() => switchDocType("receipt")}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${
              data.docType === "receipt"
                ? "bg-sky-600 text-white shadow-sm"
                : "text-slate-400 hover:text-white light:text-slate-600"
            }`}
          >
            <Receipt className="h-3.5 w-3.5" />
            Receipt
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setData(createSampleData(data.docType))}
            className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/[0.04] px-3 py-2 text-xs font-semibold text-slate-200 transition hover:bg-white/10 light:border-slate-300 light:bg-slate-50 light:text-slate-700"
          >
            <Sparkles className="h-3.5 w-3.5" />
            Sample
          </button>
          <button
            type="button"
            onClick={() => setData(createBlankData(data.docType))}
            className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/[0.04] px-3 py-2 text-xs font-semibold text-slate-200 transition hover:bg-white/10 light:border-slate-300 light:bg-slate-50 light:text-slate-700"
          >
            <FilePlus2 className="h-3.5 w-3.5" />
            Blank
          </button>
          <button
            type="button"
            onClick={handlePrint}
            className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/[0.04] px-3.5 py-2 text-xs font-semibold text-slate-200 transition hover:bg-white/10 light:border-slate-300 light:bg-slate-50 light:text-slate-700"
          >
            <Printer className="h-3.5 w-3.5" />
            Print
          </button>
          <button
            type="button"
            onClick={() => void handleDownloadPdf()}
            disabled={isExporting}
            className="inline-flex items-center gap-1.5 rounded-xl bg-sky-600 px-4 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-sky-500 disabled:opacity-50"
          >
            {isExporting ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Download className="h-3.5 w-3.5" />
            )}
            {isExporting ? "Generating..." : "Download PDF"}
          </button>
        </div>
      </div>

      {error ? (
        <p className="mt-4 rounded-2xl border border-red-500/25 bg-red-500/10 p-3.5 text-xs text-red-200 light:text-red-700">
          {error}
        </p>
      ) : null}

      {/* Mobile Edit / Preview Switcher */}
      <div className="mt-5 grid grid-cols-2 gap-1.5 rounded-xl border border-white/10 bg-slate-950/60 p-1 lg:hidden light:border-slate-200 light:bg-slate-100">
        <button
          type="button"
          onClick={() => setMobilePane("edit")}
          className={`inline-flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold transition ${
            mobilePane === "edit"
              ? "bg-white text-slate-950 light:bg-slate-900 light:text-white"
              : "text-slate-400 light:text-slate-600"
          }`}
        >
          <PenLine className="h-3.5 w-3.5" />
          Edit Details
        </button>
        <button
          type="button"
          onClick={() => setMobilePane("preview")}
          className={`inline-flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold transition ${
            mobilePane === "preview"
              ? "bg-white text-slate-950 light:bg-slate-900 light:text-white"
              : "text-slate-400 light:text-slate-600"
          }`}
        >
          <Eye className="h-3.5 w-3.5" />
          Live Preview
        </button>
      </div>

      {/* Main Split Workspace */}
      <div className="mt-6 grid gap-6 lg:grid-cols-12 lg:items-start">
        {/* ======================== EDITOR COLUMN ======================== */}
        <div
          className={`space-y-5 lg:col-span-6 ${
            mobilePane === "preview" ? "hidden lg:block" : ""
          }`}
        >
          {/* Branding & Style */}
          <section className="rounded-2xl border border-white/10 bg-white/[0.03] p-4 sm:p-5 light:border-slate-200 light:bg-white">
            <h2 className="mb-3.5 text-sm font-semibold text-white light:text-slate-900">
              Branding &amp; Style
            </h2>

            <div className="flex flex-wrap items-center gap-4">
              <input
                ref={logoInputRef}
                type="file"
                accept="image/*"
                className="sr-only"
                onChange={(e) => void handleLogoUpload(e)}
              />

              {data.logoDataUrl ? (
                <div className="flex items-center gap-2.5">
                  <div className="flex h-12 w-24 items-center justify-center overflow-hidden rounded-xl border border-white/15 bg-white p-1.5">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={data.logoDataUrl}
                      alt="Business logo"
                      className="max-h-full max-w-full object-contain"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => logoInputRef.current?.click()}
                    className="text-xs font-medium text-sky-400 hover:underline light:text-sky-600"
                  >
                    Change
                  </button>
                  <button
                    type="button"
                    onClick={() => updateField("logoDataUrl", "")}
                    className="text-xs font-medium text-red-400 hover:underline light:text-red-600"
                  >
                    Remove
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => logoInputRef.current?.click()}
                  className="inline-flex items-center gap-2 rounded-xl border border-dashed border-white/20 bg-white/[0.02] px-4 py-2.5 text-xs font-semibold text-slate-300 transition hover:border-sky-400/50 hover:text-white light:border-slate-300 light:bg-slate-50 light:text-slate-700"
                >
                  <ImagePlus className="h-4 w-4 text-sky-400" />
                  Upload logo
                </button>
              )}

              <div className="flex items-center gap-1.5">
                {ACCENT_THEMES.map((theme) => (
                  <button
                    key={theme.id}
                    type="button"
                    title={theme.label}
                    aria-label={`Accent color ${theme.label}`}
                    onClick={() => updateField("accentColor", theme.hex)}
                    className={`h-6 w-6 rounded-full border-2 transition ${
                      data.accentColor === theme.hex
                        ? "scale-110 border-white shadow-md light:border-slate-900"
                        : "border-transparent opacity-80 hover:opacity-100"
                    }`}
                    style={{ backgroundColor: theme.hex }}
                  />
                ))}
              </div>
            </div>

            <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
              <div>
                <label className={labelClass}>Currency</label>
                <select
                  value={data.currency}
                  onChange={(e) => updateField("currency", e.target.value)}
                  className={inputClass}
                >
                  {CURRENCIES.map((cur) => (
                    <option key={cur.code} value={cur.code}>
                      {cur.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className={labelClass}>Status badge</label>
                <select
                  value={data.status}
                  onChange={(e) =>
                    updateField("status", e.target.value as InvoiceStatus)
                  }
                  className={inputClass}
                >
                  <option value="draft">Draft</option>
                  <option value="unpaid">Unpaid</option>
                  <option value="partial">Partial</option>
                  <option value="paid">Paid</option>
                </select>
              </div>
              <div className="col-span-2 sm:col-span-1">
                <label className={labelClass}>Tax label</label>
                <input
                  type="text"
                  value={data.taxLabel}
                  onChange={(e) => updateField("taxLabel", e.target.value)}
                  placeholder="Tax / GST / VAT"
                  className={inputClass}
                />
              </div>
            </div>
          </section>

          {/* Document Details */}
          <section className="rounded-2xl border border-white/10 bg-white/[0.03] p-4 sm:p-5 light:border-slate-200 light:bg-white">
            <h2 className="mb-3.5 text-sm font-semibold text-white light:text-slate-900">
              Document Details
            </h2>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              <div className="col-span-2 sm:col-span-1">
                <label className={labelClass}>{numberLabel}</label>
                <input
                  type="text"
                  value={data.number}
                  onChange={(e) => updateField("number", e.target.value)}
                  placeholder="INV-2026-001"
                  className={inputClass}
                />
              </div>
              <div>
                <label className={labelClass}>Issue Date</label>
                <input
                  type="date"
                  value={data.issueDate}
                  onChange={(e) => updateField("issueDate", e.target.value)}
                  className={inputClass}
                />
              </div>
              <div>
                <label className={labelClass}>{dueLabel}</label>
                <input
                  type="date"
                  value={data.dueDate}
                  onChange={(e) => updateField("dueDate", e.target.value)}
                  className={inputClass}
                />
              </div>
              <div>
                <label className={labelClass}>PO / Reference</label>
                <input
                  type="text"
                  value={data.reference}
                  onChange={(e) => updateField("reference", e.target.value)}
                  placeholder="Optional"
                  className={inputClass}
                />
              </div>
              <div className="col-span-1 sm:col-span-2">
                <label className={labelClass}>Payment Method</label>
                <input
                  type="text"
                  value={data.paymentMethod}
                  onChange={(e) => updateField("paymentMethod", e.target.value)}
                  placeholder="Bank transfer, UPI, Card, Cash..."
                  className={inputClass}
                />
              </div>
            </div>
          </section>

          {/* From / Bill To */}
          <section className="grid gap-4 sm:grid-cols-2">
            {(["from", "to"] as const).map((side) => (
              <div
                key={side}
                className="rounded-2xl border border-white/10 bg-white/[0.03] p-4 light:border-slate-200 light:bg-white"
              >
                <h2 className="mb-3 text-sm font-semibold text-white light:text-slate-900">
                  {side === "from" ? "From (Your Business)" : "Bill To (Client)"}
                </h2>
                <div className="space-y-2.5">
                  <div>
                    <label className={labelClass}>Name / Company</label>
                    <input
                      type="text"
                      value={data[side].name}
                      onChange={(e) => updateParty(side, "name", e.target.value)}
                      placeholder={side === "from" ? "Your Studio LLC" : "Client Name"}
                      className={inputClass}
                    />
                  </div>
                  <div>
                    <label className={labelClass}>Email</label>
                    <input
                      type="email"
                      value={data[side].email}
                      onChange={(e) => updateParty(side, "email", e.target.value)}
                      placeholder="name@company.com"
                      className={inputClass}
                    />
                  </div>
                  <div>
                    <label className={labelClass}>Phone</label>
                    <input
                      type="text"
                      value={data[side].phone}
                      onChange={(e) => updateParty(side, "phone", e.target.value)}
                      placeholder="+1 (555) 000-0000"
                      className={inputClass}
                    />
                  </div>
                  <div>
                    <label className={labelClass}>Address</label>
                    <textarea
                      rows={2}
                      value={data[side].address}
                      onChange={(e) => updateParty(side, "address", e.target.value)}
                      placeholder="Street, City, State, ZIP"
                      className={inputClass}
                    />
                  </div>
                  <div>
                    <label className={labelClass}>Tax ID / GSTIN / VAT</label>
                    <input
                      type="text"
                      value={data[side].taxId}
                      onChange={(e) => updateParty(side, "taxId", e.target.value)}
                      placeholder="Optional"
                      className={inputClass}
                    />
                  </div>
                </div>
              </div>
            ))}
          </section>

          {/* Line Items */}
          <section className="rounded-2xl border border-white/10 bg-white/[0.03] p-4 sm:p-5 light:border-slate-200 light:bg-white">
            <div className="mb-3.5 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-white light:text-slate-900">
                Line Items
              </h2>
              <button
                type="button"
                onClick={addItem}
                className="inline-flex items-center gap-1 rounded-lg bg-sky-600/20 px-2.5 py-1.5 text-xs font-semibold text-sky-300 transition hover:bg-sky-600/30 light:bg-sky-50 light:text-sky-700"
              >
                <Plus className="h-3.5 w-3.5" />
                Add item
              </button>
            </div>

            <div className="space-y-3">
              {data.items.map((item, idx) => (
                <div
                  key={item.id}
                  className="grid grid-cols-12 items-end gap-2 rounded-xl border border-white/[0.08] bg-slate-950/40 p-3 light:border-slate-200 light:bg-slate-50"
                >
                  <div className="col-span-12 sm:col-span-6">
                    <label className={labelClass}>Description #{idx + 1}</label>
                    <input
                      type="text"
                      value={item.description}
                      onChange={(e) =>
                        updateItem(item.id, { description: e.target.value })
                      }
                      placeholder="Service or product description"
                      className={inputClass}
                    />
                  </div>
                  <div className="col-span-4 sm:col-span-2">
                    <label className={labelClass}>Qty</label>
                    <input
                      type="number"
                      min="0"
                      step="any"
                      value={item.quantity}
                      onChange={(e) =>
                        updateItem(item.id, {
                          quantity: Number.parseFloat(e.target.value) || 0,
                        })
                      }
                      className={inputClass}
                    />
                  </div>
                  <div className="col-span-6 sm:col-span-3">
                    <label className={labelClass}>Rate</label>
                    <input
                      type="number"
                      min="0"
                      step="any"
                      value={item.rate}
                      onChange={(e) =>
                        updateItem(item.id, {
                          rate: Number.parseFloat(e.target.value) || 0,
                        })
                      }
                      className={inputClass}
                    />
                  </div>
                  <div className="col-span-2 flex justify-end sm:col-span-1">
                    <button
                      type="button"
                      onClick={() => removeItem(item.id)}
                      aria-label="Delete item"
                      title="Delete item"
                      className="inline-flex h-[34px] w-[34px] items-center justify-center rounded-lg border border-red-500/25 bg-red-500/10 text-red-400 transition hover:bg-red-500/20 light:bg-red-50 light:text-red-600"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* Totals & Adjustments */}
          <section className="rounded-2xl border border-white/10 bg-white/[0.03] p-4 sm:p-5 light:border-slate-200 light:bg-white">
            <h2 className="mb-3.5 text-sm font-semibold text-white light:text-slate-900">
              Tax, Discount &amp; Totals
            </h2>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div>
                <label className={labelClass}>Discount</label>
                <div className="flex gap-1">
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={data.discountValue}
                    onChange={(e) =>
                      updateField(
                        "discountValue",
                        Number.parseFloat(e.target.value) || 0,
                      )
                    }
                    className={inputClass}
                  />
                  <select
                    aria-label="Discount type"
                    value={data.discountMode}
                    onChange={(e) =>
                      updateField("discountMode", e.target.value as DiscountMode)
                    }
                    className="rounded-xl border border-white/10 bg-slate-950/75 px-2 text-xs text-slate-200 outline-none light:border-slate-300 light:bg-white light:text-slate-900"
                  >
                    <option value="percent">%</option>
                    <option value="fixed">Flat</option>
                  </select>
                </div>
              </div>
              <div>
                <label className={labelClass}>
                  {data.taxLabel || "Tax"} (%)
                </label>
                <input
                  type="number"
                  min="0"
                  step="any"
                  value={data.taxRate}
                  onChange={(e) =>
                    updateField("taxRate", Number.parseFloat(e.target.value) || 0)
                  }
                  className={inputClass}
                />
              </div>
              <div>
                <label className={labelClass}>Shipping</label>
                <input
                  type="number"
                  min="0"
                  step="any"
                  value={data.shipping}
                  onChange={(e) =>
                    updateField("shipping", Number.parseFloat(e.target.value) || 0)
                  }
                  className={inputClass}
                />
              </div>
              <div>
                <label className={labelClass}>Amount Paid</label>
                <input
                  type="number"
                  min="0"
                  step="any"
                  value={data.amountPaid}
                  onChange={(e) =>
                    updateField(
                      "amountPaid",
                      Number.parseFloat(e.target.value) || 0,
                    )
                  }
                  className={inputClass}
                />
              </div>
            </div>
          </section>

          {/* Notes & Payment Terms */}
          <section className="rounded-2xl border border-white/10 bg-white/[0.03] p-4 sm:p-5 light:border-slate-200 light:bg-white">
            <h2 className="mb-3.5 text-sm font-semibold text-white light:text-slate-900">
              Notes &amp; Payment Terms
            </h2>
            <div className="space-y-3">
              <div>
                <label className={labelClass}>Notes</label>
                <textarea
                  rows={2}
                  value={data.notes}
                  onChange={(e) => updateField("notes", e.target.value)}
                  placeholder="Thank you note or delivery details..."
                  className={inputClass}
                />
              </div>
              <div>
                <label className={labelClass}>
                  Payment Terms / Bank or UPI Details
                </label>
                <textarea
                  rows={3}
                  value={data.terms}
                  onChange={(e) => updateField("terms", e.target.value)}
                  placeholder="Bank account, routing/IFSC, UPI ID, or payment deadline..."
                  className={inputClass}
                />
              </div>
            </div>
          </section>
        </div>

        {/* ======================== LIVE PAPER PREVIEW ======================== */}
        <div
          className={`lg:sticky lg:top-24 lg:col-span-6 ${
            mobilePane === "edit" ? "hidden lg:block" : ""
          }`}
        >
          <div
            id="invoice-printable-paper"
            className="overflow-hidden rounded-2xl border border-slate-200 bg-white text-slate-900 shadow-2xl shadow-black/40"
          >
            {/* Top accent bar */}
            <div
              className="h-2 w-full"
              style={{ backgroundColor: data.accentColor }}
            />

            <div className="p-6 sm:p-8">
              {/* Header */}
              <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
                <div className="space-y-2">
                  {data.logoDataUrl ? (
                    /* eslint-disable-next-line @next/next/no-img-element */
                    <img
                      src={data.logoDataUrl}
                      alt="Business logo preview"
                      className="max-h-14 max-w-[160px] object-contain"
                    />
                  ) : null}
                  <p className="text-lg font-bold text-slate-900">
                    {data.from.name || "Your Business"}
                  </p>
                </div>

                <div className="sm:text-right">
                  <p
                    className="text-3xl font-extrabold tracking-tight"
                    style={{ color: data.accentColor }}
                  >
                    {docTitle}
                  </p>
                  <span
                    className={`mt-1.5 inline-block rounded-md border px-2.5 py-0.5 text-[10px] font-bold tracking-wider ${badge.className}`}
                  >
                    {badge.label}
                  </span>

                  <div className="mt-3 space-y-1 text-xs text-slate-600">
                    <p>
                      <span className="text-slate-400">{numberLabel}:</span>{" "}
                      <span className="font-semibold text-slate-900">
                        {data.number || "-"}
                      </span>
                    </p>
                    <p>
                      <span className="text-slate-400">Issue Date:</span>{" "}
                      <span className="font-semibold text-slate-900">
                        {data.issueDate || "-"}
                      </span>
                    </p>
                    {data.dueDate ? (
                      <p>
                        <span className="text-slate-400">{dueLabel}:</span>{" "}
                        <span className="font-semibold text-slate-900">
                          {data.dueDate}
                        </span>
                      </p>
                    ) : null}
                    {data.reference.trim() ? (
                      <p>
                        <span className="text-slate-400">Reference:</span>{" "}
                        <span className="font-semibold text-slate-900">
                          {data.reference}
                        </span>
                      </p>
                    ) : null}
                    {data.paymentMethod.trim() ? (
                      <p>
                        <span className="text-slate-400">Payment:</span>{" "}
                        <span className="font-semibold text-slate-900">
                          {data.paymentMethod}
                        </span>
                      </p>
                    ) : null}
                  </div>
                </div>
              </div>

              {/* From / Bill To */}
              <div className="mt-6 grid grid-cols-2 gap-6 border-t border-slate-200 pt-5 text-xs">
                <div>
                  <p
                    className="mb-1.5 text-[10px] font-bold tracking-wider uppercase"
                    style={{ color: data.accentColor }}
                  >
                    From
                  </p>
                  <p className="font-semibold text-slate-900">
                    {data.from.name || "—"}
                  </p>
                  {data.from.address ? (
                    <p className="mt-0.5 whitespace-pre-line text-slate-500">
                      {data.from.address}
                    </p>
                  ) : null}
                  {data.from.email ? (
                    <p className="mt-0.5 text-slate-500">{data.from.email}</p>
                  ) : null}
                  {data.from.phone ? (
                    <p className="mt-0.5 text-slate-500">{data.from.phone}</p>
                  ) : null}
                  {data.from.taxId ? (
                    <p className="mt-0.5 text-slate-500">
                      Tax ID: {data.from.taxId}
                    </p>
                  ) : null}
                </div>

                <div>
                  <p
                    className="mb-1.5 text-[10px] font-bold tracking-wider uppercase"
                    style={{ color: data.accentColor }}
                  >
                    Bill To
                  </p>
                  <p className="font-semibold text-slate-900">
                    {data.to.name || "—"}
                  </p>
                  {data.to.address ? (
                    <p className="mt-0.5 whitespace-pre-line text-slate-500">
                      {data.to.address}
                    </p>
                  ) : null}
                  {data.to.email ? (
                    <p className="mt-0.5 text-slate-500">{data.to.email}</p>
                  ) : null}
                  {data.to.phone ? (
                    <p className="mt-0.5 text-slate-500">{data.to.phone}</p>
                  ) : null}
                  {data.to.taxId ? (
                    <p className="mt-0.5 text-slate-500">
                      Tax ID: {data.to.taxId}
                    </p>
                  ) : null}
                </div>
              </div>

              {/* Table */}
              <div className="mt-6 overflow-x-auto">
                <table className="w-full border-collapse text-xs">
                  <thead>
                    <tr
                      className="text-left text-[10px] font-bold tracking-wider text-white uppercase"
                      style={{ backgroundColor: data.accentColor }}
                    >
                      <th className="px-3 py-2">Description</th>
                      <th className="px-2 py-2 text-right">Qty</th>
                      <th className="px-2 py-2 text-right">Rate</th>
                      <th className="px-3 py-2 text-right">Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.items.map((item, idx) => {
                      const amt =
                        Math.max(0, item.quantity || 0) *
                        Math.max(0, item.rate || 0);
                      return (
                        <tr
                          key={item.id}
                          className={`border-b border-slate-200 ${
                            idx % 2 === 1 ? "bg-slate-50/70" : ""
                          }`}
                        >
                          <td className="px-3 py-2.5 text-slate-800">
                            {item.description || "—"}
                          </td>
                          <td className="px-2 py-2.5 text-right tabular-nums text-slate-700">
                            {item.quantity || 0}
                          </td>
                          <td className="px-2 py-2.5 text-right tabular-nums text-slate-700">
                            {formatMoney(item.rate || 0, data.currency)}
                          </td>
                          <td className="px-3 py-2.5 text-right font-semibold tabular-nums text-slate-900">
                            {formatMoney(amt, data.currency)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Totals */}
              <div className="mt-5 flex justify-end">
                <div className="w-full max-w-[240px] space-y-1.5 text-xs">
                  <div className="flex justify-between px-2 text-slate-600">
                    <span>Subtotal</span>
                    <span className="tabular-nums">
                      {formatMoney(totals.subtotal, data.currency)}
                    </span>
                  </div>
                  {totals.discountAmount > 0 ? (
                    <div className="flex justify-between px-2 text-slate-600">
                      <span>
                        Discount
                        {data.discountMode === "percent"
                          ? ` (${data.discountValue}%)`
                          : ""}
                      </span>
                      <span className="tabular-nums">
                        -{formatMoney(totals.discountAmount, data.currency)}
                      </span>
                    </div>
                  ) : null}
                  {totals.taxAmount > 0 ? (
                    <div className="flex justify-between px-2 text-slate-600">
                      <span>
                        {data.taxLabel || "Tax"} ({data.taxRate}%)
                      </span>
                      <span className="tabular-nums">
                        {formatMoney(totals.taxAmount, data.currency)}
                      </span>
                    </div>
                  ) : null}
                  {totals.shipping > 0 ? (
                    <div className="flex justify-between px-2 text-slate-600">
                      <span>Shipping</span>
                      <span className="tabular-nums">
                        {formatMoney(totals.shipping, data.currency)}
                      </span>
                    </div>
                  ) : null}

                  <div
                    className="mt-2 flex items-center justify-between rounded-lg px-3 py-2.5 text-sm font-bold text-white"
                    style={{ backgroundColor: data.accentColor }}
                  >
                    <span>TOTAL</span>
                    <span className="tabular-nums">
                      {formatMoney(totals.total, data.currency)}
                    </span>
                  </div>

                  {showPaidRow ? (
                    <>
                      <div className="flex justify-between px-2 pt-1 text-slate-600">
                        <span>Amount Paid</span>
                        <span className="tabular-nums">
                          {formatMoney(totals.amountPaid, data.currency)}
                        </span>
                      </div>
                      <div className="flex justify-between px-2 font-bold text-slate-900">
                        <span>Balance Due</span>
                        <span
                          className={`tabular-nums ${
                            totals.balanceDue === 0 ? "text-emerald-700" : ""
                          }`}
                        >
                          {formatMoney(totals.balanceDue, data.currency)}
                        </span>
                      </div>
                    </>
                  ) : null}
                </div>
              </div>

              {/* Notes & Terms */}
              {data.notes.trim() || data.terms.trim() ? (
                <div className="mt-7 space-y-4 border-t border-slate-200 pt-4 text-xs">
                  {data.notes.trim() ? (
                    <div>
                      <p
                        className="mb-1 text-[10px] font-bold tracking-wider uppercase"
                        style={{ color: data.accentColor }}
                      >
                        Notes
                      </p>
                      <p className="whitespace-pre-line text-slate-600">
                        {data.notes}
                      </p>
                    </div>
                  ) : null}
                  {data.terms.trim() ? (
                    <div>
                      <p
                        className="mb-1 text-[10px] font-bold tracking-wider uppercase"
                        style={{ color: data.accentColor }}
                      >
                        Payment Terms &amp; Details
                      </p>
                      <p className="whitespace-pre-line text-slate-600">
                        {data.terms}
                      </p>
                    </div>
                  ) : null}
                </div>
              ) : null}
            </div>
          </div>

          <p className="mt-2.5 text-center text-[11px] text-slate-500">
            Tip: INR, KRW, and other symbols outside standard PDF Latin fonts are rendered as <span className="font-mono">Rs.</span> / ISO codes in exported PDFs so text stays crisp everywhere.
          </p>
        </div>
      </div>

      <HowToUse
        title="How to use Invoice & Receipt Generator"
        subtitle=""
        steps={howToUseSteps}
      />
    </Container>
  );
}
