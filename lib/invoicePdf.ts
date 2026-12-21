import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";

export type InvoiceDocType = "invoice" | "receipt";
export type InvoiceStatus = "draft" | "unpaid" | "paid" | "partial";
export type DiscountMode = "percent" | "fixed";

export type CurrencyOption = {
  code: string;
  label: string;
  symbol: string;
  pdfPrefix: string; // WinAnsi-safe prefix for pdf-lib StandardFonts
  decimals: number;
};

export const CURRENCIES: CurrencyOption[] = [
  { code: "USD", label: "USD ($)", symbol: "$", pdfPrefix: "$", decimals: 2 },
  { code: "INR", label: "INR (₹)", symbol: "₹", pdfPrefix: "Rs. ", decimals: 2 },
  { code: "EUR", label: "EUR (€)", symbol: "€", pdfPrefix: "EUR ", decimals: 2 },
  { code: "GBP", label: "GBP (£)", symbol: "£", pdfPrefix: "£", decimals: 2 },
  { code: "CAD", label: "CAD (C$)", symbol: "C$", pdfPrefix: "C$", decimals: 2 },
  { code: "AUD", label: "AUD (A$)", symbol: "A$", pdfPrefix: "A$", decimals: 2 },
  { code: "JPY", label: "JPY (¥)", symbol: "¥", pdfPrefix: "JPY ", decimals: 0 },
  { code: "SGD", label: "SGD (S$)", symbol: "S$", pdfPrefix: "S$", decimals: 2 },
  { code: "AED", label: "AED", symbol: "AED ", pdfPrefix: "AED ", decimals: 2 },
  { code: "CHF", label: "CHF", symbol: "CHF ", pdfPrefix: "CHF ", decimals: 2 },
  { code: "BRL", label: "BRL (R$)", symbol: "R$", pdfPrefix: "R$", decimals: 2 },
  { code: "MXN", label: "MXN (MX$)", symbol: "MX$", pdfPrefix: "MX$", decimals: 2 },
];

export type AccentTheme = {
  id: string;
  label: string;
  hex: string;
};

export const ACCENT_THEMES: AccentTheme[] = [
  { id: "sky", label: "Sky", hex: "#0284c7" },
  { id: "indigo", label: "Indigo", hex: "#4f46e5" },
  { id: "emerald", label: "Emerald", hex: "#059669" },
  { id: "slate", label: "Slate", hex: "#0f172a" },
  { id: "rose", label: "Rose", hex: "#e11d48" },
  { id: "amber", label: "Amber", hex: "#d97706" },
];

export type InvoiceLineItem = {
  id: string;
  description: string;
  quantity: number;
  rate: number;
};

export type InvoiceParty = {
  name: string;
  email: string;
  phone: string;
  address: string;
  taxId: string;
};

export type InvoiceData = {
  docType: InvoiceDocType;
  status: InvoiceStatus;
  number: string;
  issueDate: string;
  dueDate: string;
  reference: string;
  paymentMethod: string;
  currency: string;
  accentColor: string;
  logoDataUrl: string;
  from: InvoiceParty;
  to: InvoiceParty;
  items: InvoiceLineItem[];
  taxLabel: string;
  taxRate: number;
  discountMode: DiscountMode;
  discountValue: number;
  shipping: number;
  amountPaid: number;
  notes: string;
  terms: string;
};

export type InvoiceTotals = {
  subtotal: number;
  discountAmount: number;
  taxable: number;
  taxAmount: number;
  shipping: number;
  total: number;
  amountPaid: number;
  balanceDue: number;
};

export function getCurrency(code: string): CurrencyOption {
  return CURRENCIES.find((c) => c.code === code) || CURRENCIES[0];
}

export function formatMoney(amount: number, currencyCode: string): string {
  const cur = getCurrency(currencyCode);
  const safe = Number.isFinite(amount) ? amount : 0;
  const formatted = safe.toLocaleString("en-US", {
    minimumFractionDigits: cur.decimals,
    maximumFractionDigits: cur.decimals,
  });
  return `${cur.symbol}${formatted}`;
}

export function formatPdfMoney(amount: number, currencyCode: string): string {
  const cur = getCurrency(currencyCode);
  const safe = Number.isFinite(amount) ? amount : 0;
  const formatted = safe.toLocaleString("en-US", {
    minimumFractionDigits: cur.decimals,
    maximumFractionDigits: cur.decimals,
  });
  return `${cur.pdfPrefix}${formatted}`;
}

export function calculateInvoiceTotals(data: InvoiceData): InvoiceTotals {
  const subtotal = data.items.reduce((sum, item) => {
    const qty = Number.isFinite(item.quantity) ? Math.max(0, item.quantity) : 0;
    const rate = Number.isFinite(item.rate) ? Math.max(0, item.rate) : 0;
    return sum + qty * rate;
  }, 0);

  const rawDiscount = Number.isFinite(data.discountValue)
    ? Math.max(0, data.discountValue)
    : 0;
  const discountAmount =
    data.discountMode === "percent"
      ? Math.min(subtotal, subtotal * (Math.min(100, rawDiscount) / 100))
      : Math.min(subtotal, rawDiscount);

  const taxable = Math.max(0, subtotal - discountAmount);
  const taxRate = Number.isFinite(data.taxRate) ? Math.max(0, data.taxRate) : 0;
  const taxAmount = taxable * (taxRate / 100);
  const shipping = Number.isFinite(data.shipping) ? Math.max(0, data.shipping) : 0;
  const total = taxable + taxAmount + shipping;

  const rawPaid = Number.isFinite(data.amountPaid) ? Math.max(0, data.amountPaid) : 0;
  const amountPaid = data.docType === "receipt" && rawPaid === 0 ? total : rawPaid;
  const balanceDue = Math.max(0, total - amountPaid);

  return {
    subtotal,
    discountAmount,
    taxable,
    taxAmount,
    shipping,
    total,
    amountPaid,
    balanceDue,
  };
}

/**
 * Normalize text so pdf-lib's StandardFonts (WinAnsi encoding) never throw
 * on curly quotes, em-dashes, rupee symbols, or unsupported Unicode characters.
 */
function sanitizePdfText(input: string): string {
  if (!input) return "";
  return input
    .replaceAll("\u20B9", "Rs. ")
    .replaceAll("\u20A9", "KRW ")
    .replaceAll("\u20BA", "TRY ")
    .replaceAll("\u20BD", "RUB ")
    .replaceAll("\u20AA", "ILS ")
    .replaceAll("\u20AB", "VND ")
    .replaceAll("\u2013", "-")
    .replaceAll("\u2014", "--")
    .replaceAll("\u2018", "'")
    .replaceAll("\u2019", "'")
    .replaceAll("\u201C", '"')
    .replaceAll("\u201D", '"')
    .replaceAll("\u2022", "*")
    .replaceAll("\u2026", "...")
    .replaceAll("\u00A0", " ")
    // Replace any remaining chars outside basic ASCII + Latin-1 supplement + Euro
    .replace(/[^\x09\x0A\x0D\x20-\x7E\xA0-\xFF\u20AC]/g, "");
}

function hexToRgb(hex: string) {
  const clean = hex.replace("#", "");
  const full =
    clean.length === 3
      ? clean
          .split("")
          .map((c) => c + c)
          .join("")
      : clean.padEnd(6, "0").slice(0, 6);
  const num = Number.parseInt(full, 16);
  if (Number.isNaN(num)) return rgb(0.01, 0.52, 0.78);
  return rgb(((num >> 16) & 255) / 255, ((num >> 8) & 255) / 255, (num & 255) / 255);
}

function wrapText(
  text: string,
  font: PDFFont,
  fontSize: number,
  maxWidth: number,
): string[] {
  const clean = sanitizePdfText(text).replace(/\r\n/g, "\n");
  const paragraphs = clean.split("\n");
  const lines: string[] = [];

  for (const para of paragraphs) {
    const trimmed = para.trim();
    if (!trimmed) {
      lines.push("");
      continue;
    }
    const words = trimmed.split(/\s+/);
    let current = "";

    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (font.widthOfTextAtSize(candidate, fontSize) <= maxWidth) {
        current = candidate;
      } else {
        if (current) lines.push(current);
        // Break overly long unbroken tokens (URLs, IBANs, etc.)
        if (font.widthOfTextAtSize(word, fontSize) > maxWidth) {
          let chunk = "";
          for (const ch of word) {
            if (font.widthOfTextAtSize(chunk + ch, fontSize) > maxWidth) {
              if (chunk) lines.push(chunk);
              chunk = ch;
            } else {
              chunk += ch;
            }
          }
          current = chunk;
        } else {
          current = word;
        }
      }
    }
    if (current) lines.push(current);
  }

  return lines;
}

function drawRightText(
  page: PDFPage,
  text: string,
  rightX: number,
  y: number,
  font: PDFFont,
  size: number,
  color: ReturnType<typeof rgb>,
) {
  const safe = sanitizePdfText(text);
  const w = font.widthOfTextAtSize(safe, size);
  page.drawText(safe, { x: rightX - w, y, font, size, color });
}

function dataUrlToBytes(dataUrl: string): { mime: string; bytes: Uint8Array } | null {
  const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/);
  if (!match) return null;
  const mime = match[1].toLowerCase();
  const binary = atob(match[2]);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return { mime, bytes };
}

function getStatusBadgeColors(status: InvoiceStatus) {
  switch (status) {
    case "paid":
      return { bg: rgb(0.86, 0.99, 0.91), text: rgb(0.02, 0.47, 0.34), label: "PAID" };
    case "partial":
      return { bg: rgb(1, 0.95, 0.78), text: rgb(0.71, 0.33, 0.04), label: "PARTIAL" };
    case "unpaid":
      return { bg: rgb(1, 0.89, 0.89), text: rgb(0.75, 0.07, 0.2), label: "UNPAID" };
    default:
      return { bg: rgb(0.95, 0.96, 0.98), text: rgb(0.28, 0.33, 0.41), label: "DRAFT" };
  }
}

export async function generateInvoicePdf(data: InvoiceData): Promise<Blob> {
  const pdfDoc = await PDFDocument.create();
  const regular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const bold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  const PAGE_W = 595.28; // A4 width
  const PAGE_H = 841.89; // A4 height
  const M = 44; // margin
  const CONTENT_W = PAGE_W - M * 2;
  const BOTTOM_LIMIT = 56;

  const accent = hexToRgb(data.accentColor || "#0284c7");
  const ink = rgb(0.06, 0.09, 0.16);
  const muted = rgb(0.39, 0.45, 0.55);
  const border = rgb(0.89, 0.91, 0.94);
  const zebra = rgb(0.97, 0.98, 0.99);
  const white = rgb(1, 1, 1);

  const totals = calculateInvoiceTotals(data);
  const docTitle = data.docType === "receipt" ? "RECEIPT" : "INVOICE";
  const numberLabel = data.docType === "receipt" ? "Receipt #" : "Invoice #";
  const dueLabel = data.docType === "receipt" ? "Payment Date" : "Due Date";

  const pages: PDFPage[] = [];
  const addPage = () => {
    const p = pdfDoc.addPage([PAGE_W, PAGE_H]);
    // Top accent stripe
    p.drawRectangle({
      x: 0,
      y: PAGE_H - 8,
      width: PAGE_W,
      height: 8,
      color: accent,
    });
    pages.push(p);
    return p;
  };

  let page = addPage();
  let y = PAGE_H - 46;

  // ---- Header: Logo & Business Name on Left, Title & Status on Right ----
  let leftY = y;
  if (data.logoDataUrl) {
    try {
      const parsed = dataUrlToBytes(data.logoDataUrl);
      if (parsed) {
        const embedded = parsed.mime.includes("png")
          ? await pdfDoc.embedPng(parsed.bytes)
          : await pdfDoc.embedJpg(parsed.bytes);
        const maxLogoW = 140;
        const maxLogoH = 52;
        const scale = Math.min(maxLogoW / embedded.width, maxLogoH / embedded.height, 1);
        const drawW = embedded.width * scale;
        const drawH = embedded.height * scale;
        page.drawImage(embedded, {
          x: M,
          y: leftY - drawH,
          width: drawW,
          height: drawH,
        });
        leftY -= drawH + 10;
      }
    } catch {
      // Skip logo cleanly if decoding fails
    }
  }

  const brandName = sanitizePdfText(data.from.name || "Your Business");
  page.drawText(brandName, {
    x: M,
    y: leftY - 14,
    font: bold,
    size: 16,
    color: ink,
  });
  leftY -= 26;

  // Right title
  drawRightText(page, docTitle, PAGE_W - M, y - 22, bold, 28, accent);

  // Status badge
  const badge = getStatusBadgeColors(data.status);
  const badgeTextW = bold.widthOfTextAtSize(badge.label, 8.5);
  const badgeW = badgeTextW + 18;
  const badgeH = 18;
  page.drawRectangle({
    x: PAGE_W - M - badgeW,
    y: y - 48,
    width: badgeW,
    height: badgeH,
    color: badge.bg,
    borderColor: badge.text,
    borderWidth: 0.5,
  });
  page.drawText(badge.label, {
    x: PAGE_W - M - badgeW + 9,
    y: y - 42.5,
    font: bold,
    size: 8.5,
    color: badge.text,
  });

  // Meta rows under title
  let rightY = y - 68;
  const metaRows: [string, string][] = [
    [numberLabel, data.number || "-"],
    ["Issue Date", data.issueDate || "-"],
  ];
  if (data.dueDate) metaRows.push([dueLabel, data.dueDate]);
  if (data.reference.trim()) metaRows.push(["Reference", data.reference.trim()]);
  if (data.paymentMethod.trim()) metaRows.push(["Payment", data.paymentMethod.trim()]);

  for (const [label, value] of metaRows) {
    drawRightText(page, `${label}:  `, PAGE_W - M - 102, rightY, regular, 9, muted);
    drawRightText(page, value, PAGE_W - M, rightY, bold, 9, ink);
    rightY -= 14;
  }

  // ---- From / Bill To Columns ----
  const partyStartY = Math.min(leftY, rightY) - 18;
  page.drawLine({
    start: { x: M, y: partyStartY + 10 },
    end: { x: PAGE_W - M, y: partyStartY + 10 },
    thickness: 0.75,
    color: border,
  });

  const drawParty = (
    title: string,
    party: InvoiceParty,
    x: number,
    startY: number,
    maxW: number,
  ): number => {
    let curY = startY;
    page.drawText(title, { x, y: curY, font: bold, size: 8, color: accent });
    curY -= 14;

    if (party.name.trim()) {
      for (const ln of wrapText(party.name, bold, 10.5, maxW)) {
        page.drawText(ln, { x, y: curY, font: bold, size: 10.5, color: ink });
        curY -= 14;
      }
    }
    const details = [
      party.address,
      party.email,
      party.phone,
      party.taxId ? `Tax ID: ${party.taxId}` : "",
    ].filter((v) => v && v.trim());

    for (const block of details) {
      for (const ln of wrapText(block, regular, 9, maxW)) {
        page.drawText(ln, { x, y: curY, font: regular, size: 9, color: muted });
        curY -= 12.5;
      }
    }
    return curY;
  };

  const colW = CONTENT_W / 2 - 14;
  const fromEndY = drawParty("FROM", data.from, M, partyStartY - 8, colW);
  const toEndY = drawParty("BILL TO", data.to, M + CONTENT_W / 2 + 14, partyStartY - 8, colW);

  y = Math.min(fromEndY, toEndY) - 24;

  // ---- Table Columns ----
  const colDescX = M + 10;
  const colDescW = CONTENT_W * 0.52;
  const colQtyRight = M + CONTENT_W * 0.65;
  const colRateRight = M + CONTENT_W * 0.82;
  const colAmtRight = PAGE_W - M - 10;

  const drawTableHeader = (p: PDFPage, headerY: number) => {
    p.drawRectangle({
      x: M,
      y: headerY - 22,
      width: CONTENT_W,
      height: 24,
      color: accent,
    });
    p.drawText("DESCRIPTION", {
      x: colDescX,
      y: headerY - 14,
      font: bold,
      size: 8.5,
      color: white,
    });
    drawRightText(p, "QTY", colQtyRight, headerY - 14, bold, 8.5, white);
    drawRightText(p, "RATE", colRateRight, headerY - 14, bold, 8.5, white);
    drawRightText(p, "AMOUNT", colAmtRight, headerY - 14, bold, 8.5, white);
    return headerY - 24;
  };

  y = drawTableHeader(page, y);

  // ---- Line Items ----
  const lineItems = data.items.length
    ? data.items
    : [{ id: "empty", description: "Item", quantity: 1, rate: 0 }];

  lineItems.forEach((item, idx) => {
    const descLines = wrapText(item.description || "-", regular, 9.5, colDescW);
    const rowH = Math.max(28, descLines.length * 13 + 14);

    if (y - rowH < BOTTOM_LIMIT + 14) {
      page = addPage();
      y = PAGE_H - 46;
      y = drawTableHeader(page, y);
    }

    if (idx % 2 === 1) {
      page.drawRectangle({
        x: M,
        y: y - rowH,
        width: CONTENT_W,
        height: rowH,
        color: zebra,
      });
    }

    let textY = y - 16;
    for (const ln of descLines) {
      page.drawText(ln, { x: colDescX, y: textY, font: regular, size: 9.5, color: ink });
      textY -= 13;
    }

    const qty = Number.isFinite(item.quantity) ? Math.max(0, item.quantity) : 0;
    const rate = Number.isFinite(item.rate) ? Math.max(0, item.rate) : 0;
    const amt = qty * rate;

    const numY = y - 16;
    drawRightText(page, String(qty), colQtyRight, numY, regular, 9.5, ink);
    drawRightText(page, formatPdfMoney(rate, data.currency), colRateRight, numY, regular, 9.5, ink);
    drawRightText(page, formatPdfMoney(amt, data.currency), colAmtRight, numY, bold, 9.5, ink);

    page.drawLine({
      start: { x: M, y: y - rowH },
      end: { x: PAGE_W - M, y: y - rowH },
      thickness: 0.5,
      color: border,
    });

    y -= rowH;
  });

  // ---- Totals Block ----
  const summaryRows: [string, string, boolean?][] = [
    ["Subtotal", formatPdfMoney(totals.subtotal, data.currency)],
  ];
  if (totals.discountAmount > 0) {
    const label =
      data.discountMode === "percent"
        ? `Discount (${data.discountValue}%)`
        : "Discount";
    summaryRows.push([label, `-${formatPdfMoney(totals.discountAmount, data.currency)}`]);
  }
  if (totals.taxAmount > 0) {
    const tLabel = sanitizePdfText(data.taxLabel || "Tax");
    summaryRows.push([
      `${tLabel} (${data.taxRate}%)`,
      formatPdfMoney(totals.taxAmount, data.currency),
    ]);
  }
  if (totals.shipping > 0) {
    summaryRows.push(["Shipping", formatPdfMoney(totals.shipping, data.currency)]);
  }

  const showPaidRow = data.docType === "receipt" || data.amountPaid > 0;
  const totalsHeight = summaryRows.length * 18 + 38 + (showPaidRow ? 42 : 0);

  if (y - totalsHeight - 24 < BOTTOM_LIMIT) {
    page = addPage();
    y = PAGE_H - 46;
  }

  y -= 18;
  const boxX = PAGE_W - M - 220;
  const boxW = 220;

  for (const [label, value] of summaryRows) {
    page.drawText(sanitizePdfText(label), {
      x: boxX + 8,
      y,
      font: regular,
      size: 9.5,
      color: muted,
    });
    drawRightText(page, value, PAGE_W - M - 10, y, regular, 9.5, ink);
    y -= 18;
  }

  // Grand total bar
  y -= 6;
  page.drawRectangle({
    x: boxX,
    y: y - 10,
    width: boxW,
    height: 28,
    color: accent,
  });
  page.drawText("TOTAL", {
    x: boxX + 10,
    y: y - 1,
    font: bold,
    size: 11,
    color: white,
  });
  drawRightText(
    page,
    formatPdfMoney(totals.total, data.currency),
    PAGE_W - M - 10,
    y - 1,
    bold,
    12,
    white,
  );
  y -= 28;

  if (showPaidRow) {
    page.drawText("Amount Paid", {
      x: boxX + 8,
      y,
      font: regular,
      size: 9.5,
      color: muted,
    });
    drawRightText(
      page,
      formatPdfMoney(totals.amountPaid, data.currency),
      PAGE_W - M - 10,
      y,
      regular,
      9.5,
      ink,
    );
    y -= 16;

    page.drawText("Balance Due", {
      x: boxX + 8,
      y,
      font: bold,
      size: 10,
      color: ink,
    });
    drawRightText(
      page,
      formatPdfMoney(totals.balanceDue, data.currency),
      PAGE_W - M - 10,
      y,
      bold,
      10,
      totals.balanceDue === 0 ? rgb(0.02, 0.47, 0.34) : ink,
    );
    y -= 22;
  }

  // ---- Notes & Payment Terms ----
  const footerBlocks: [string, string][] = [];
  if (data.notes.trim()) footerBlocks.push(["NOTES", data.notes.trim()]);
  if (data.terms.trim()) footerBlocks.push(["PAYMENT TERMS & DETAILS", data.terms.trim()]);

  if (footerBlocks.length > 0) {
    y -= 14;
    for (const [heading, body] of footerBlocks) {
      const wrapped = wrapText(body, regular, 9, CONTENT_W);
      const needed = 18 + wrapped.length * 13;
      if (y - needed < BOTTOM_LIMIT) {
        page = addPage();
        y = PAGE_H - 46;
      }
      page.drawText(heading, { x: M, y, font: bold, size: 8, color: accent });
      y -= 14;
      for (const ln of wrapped) {
        page.drawText(ln, { x: M, y, font: regular, size: 9, color: muted });
        y -= 13;
      }
      y -= 10;
    }
  }

  // ---- Page Footer ----
  const totalPages = pages.length;
  pages.forEach((p, idx) => {
    p.drawLine({
      start: { x: M, y: 38 },
      end: { x: PAGE_W - M, y: 38 },
      thickness: 0.5,
      color: border,
    });
    p.drawText(sanitizePdfText(data.from.name || "Toolverse Invoice Generator"), {
      x: M,
      y: 24,
      font: regular,
      size: 7.5,
      color: muted,
    });
    drawRightText(
      p,
      `Page ${idx + 1} of ${totalPages}`,
      PAGE_W - M,
      24,
      regular,
      7.5,
      muted,
    );
  });

  const pdfBytes = await pdfDoc.save();
  const copy = new Uint8Array(pdfBytes.byteLength);
  copy.set(pdfBytes);
  return new Blob([copy], { type: "application/pdf" });
}
