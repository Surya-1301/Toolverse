"use client";

import { BackButton } from "@/components/BackButton";

import { useState } from "react";
import {
  Check,
  Copy,
  Download,
  Eraser,
  FileSpreadsheet,
  RefreshCw,
  Table2,
  Upload,
  Wand2,
} from "lucide-react";
import { Container } from "@/components/Container";
import { HowToUse } from "@/components/HowToUse";
import { copyTextNative, isNative, saveBlobNative } from "@/lib/capacitor";

function parseCsvLine(line: string) {
  const values: string[] = [];
  let current = "";
  let insideQuotes = false;

  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    const nextChar = line[index + 1];

    if (char === '"' && nextChar === '"') {
      current += '"';
      index += 1;
      continue;
    }

    if (char === '"') {
      insideQuotes = !insideQuotes;
      continue;
    }

    if (char === "," && !insideQuotes) {
      values.push(current.trim());
      current = "";
      continue;
    }

    current += char;
  }

  values.push(current.trim());

  return values;
}

function escapeHtml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function csvToHtmlTable(csv: string) {
  const rows = csv
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map(parseCsvLine);

  if (!rows.length) {
    return "";
  }

  return `
<html>
<head>
  <meta charset="UTF-8" />
</head>
<body>
  <table border="1">
    ${rows
      .map(
        (row, rowIndex) => `
    <tr>
      ${row
        .map((cell) =>
          rowIndex === 0
            ? `<th>${escapeHtml(cell)}</th>`
            : `<td>${escapeHtml(cell)}</td>`,
        )
        .join("")}
    </tr>`,
      )
      .join("")}
  </table>
</body>
</html>`.trim();
}

function htmlTableToCsv(html: string) {
  const rows = Array.from(html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi));

  if (!rows.length) {
    throw new Error("No HTML table rows found. Paste an HTML table first.");
  }

  return rows
    .map((rowMatch) => {
      const cells = Array.from(
        rowMatch[1].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi),
      );

      return cells
        .map((cellMatch) => {
          const text = cellMatch[1]
            .replace(/<[^>]+>/g, "")
            .replace(/&amp;/g, "&")
            .replace(/&lt;/g, "<")
            .replace(/&gt;/g, ">")
            .replace(/\s+/g, " ")
            .trim();

          if (/[",\n\r]/.test(text)) {
            return `"${text.replace(/"/g, '""')}"`;
          }

          return text;
        })
        .join(",");
    })
    .join("\n");
}

const howToUseSteps = [
  {
    title: "Paste or upload",
    description: "Paste CSV data or upload a CSV file from your device.",
    icon: <Upload className="h-5 w-5" />,
  },
  {
    title: "Choose conversion",
    description: "Convert CSV to Excel-compatible format or table HTML to CSV.",
    icon: <RefreshCw className="h-5 w-5" />,
  },
  {
    title: "Generate output",
    description: "Click the conversion button to create the final output.",
    icon: <Wand2 className="h-5 w-5" />,
  },
  {
    title: "Review result",
    description: "Check the generated table markup or CSV in the output box.",
    icon: <Table2 className="h-5 w-5" />,
  },
  {
    title: "Download file",
    description: "Download the result as an XLS or CSV file.",
    icon: <Download className="h-5 w-5" />,
  },
  {
    title: "Clear editor",
    description: "Reset the input and output areas when starting again.",
    icon: <Eraser className="h-5 w-5" />,
  },
];


export default function ExcelCsvConverterPage() {
  const [input, setInput] = useState("");
  const [output, setOutput] = useState("");
  const [outputKind, setOutputKind] = useState<"xls" | "csv">("xls");
  const [uploadedFile, setUploadedFile] = useState<File | null>(null);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);

  function updateConversion(value: string, forcedSource?: "csv" | "html") {
    setInput(value);
    if (!value.trim()) {
      setOutput("");
      setError("");
      setOutputKind("xls");
      return;
    }

    const trimmed = value.trim();
    const isHtml =
      forcedSource === "html" ||
      (forcedSource === undefined && /<\/?(table|tr|td|th|html|body)\b/i.test(trimmed));

    try {
      setError("");
      if (isHtml) {
        setOutput(htmlTableToCsv(trimmed));
        setOutputKind("csv");
      } else {
        setOutput(csvToHtmlTable(trimmed));
        setOutputKind("xls");
      }
    } catch (caughtError) {
      setOutput("");
      setError(
        caughtError instanceof Error
          ? caughtError.message
          : isHtml
            ? "Could not convert table to CSV."
            : "Could not convert CSV.",
      );
    }
  }

  async function uploadCsv(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;

    const text = await file.text();
    const lower = file.name.toLowerCase();
    const isHtml =
      file.type === "text/html" || lower.endsWith(".html") || lower.endsWith(".xls");
    setUploadedFile(file);
    setCopied(false);
    updateConversion(text, isHtml ? "html" : "csv");
  }

  async function copyOutput() {
    if (!output) return;

    if (!(await copyTextNative(output))) return;
    setCopied(true);

    setTimeout(() => {
      setCopied(false);
    }, 1500);
  }

  async function downloadExcel() {
    if (!output) return;

    const blob = new Blob([output], {
      type: "application/vnd.ms-excel",
    });
    if (isNative()) {
      await saveBlobNative(blob, "spreadsheet.xls");
      return;
    }
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");

    link.href = url;
    link.download = "spreadsheet.xls";

    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);

    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }

  async function downloadCsv() {
    if (!output) return;

    const blob = new Blob([output], {
      type: "text/csv",
    });
    if (isNative()) {
      await saveBlobNative(blob, "spreadsheet.csv");
      return;
    }
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");

    link.href = url;
    link.download = "spreadsheet.csv";

    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);

    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }

  function clearAll() {
    setInput("");
    setOutput("");
    setOutputKind("xls");
    setUploadedFile(null);
    setError("");
    setCopied(false);
  }

  return (
    <Container className="py-12 sm:py-16">
      <div className="mb-8">
        <BackButton fallbackHref="/tools/conversion-tools" />
      </div>

      <div className="mx-auto max-w-3xl text-center">
        <h1 className="text-3xl font-bold tracking-tight sm:text-5xl">
          Excel to CSV ↔ CSV to Excel
        </h1>

        <p className="mt-4 text-base leading-7 text-slate-400 light:text-slate-600">
          Convert CSV into an Excel-compatible file, or convert an HTML table
          copied from Excel into CSV.
        </p>
      </div>

      <div className="mt-10 grid gap-6 lg:grid-cols-2">
        <div className="rounded-3xl border border-white/10 bg-white/[0.03] p-4 sm:p-6 light:border-slate-900/10 light:bg-white">
          <label className="mb-3 block text-sm font-semibold text-slate-300 light:text-slate-700">
            Input
          </label>

          <label className="mb-4 flex min-h-[150px] cursor-pointer flex-col items-center justify-center rounded-2xl border border-dashed border-white/15 bg-white/[0.015] p-6 text-center transition hover:border-sky-400/60 hover:bg-white/[0.04] light:border-slate-900/15 light:bg-white light:hover:bg-slate-50">
            <Upload className="mb-3 h-8 w-8 text-sky-400" />
            <span className="font-semibold text-white light:text-slate-900">
              Click to choose file
            </span>
            <span className="mt-2 text-sm text-slate-500">
              Allowed: CSV, XLS, or HTML.
            </span>
            <input
              type="file"
              accept=".csv,.xls,.html,text/csv,text/html"
              onChange={uploadCsv}
              className="hidden"
            />
          </label>

          {uploadedFile ? (
            <div className="mb-3 rounded-2xl border border-white/10 bg-slate-950 p-3 text-xs text-slate-400 light:border-slate-900/10 light:bg-white light:text-slate-600">
              <span className="font-semibold text-slate-300 light:text-slate-700">
                Selected:
              </span>{" "}
              {uploadedFile.name} · {(uploadedFile.size / 1024).toFixed(1)} KB
            </div>
          ) : null}

          <textarea
            value={input}
            onChange={(event) => updateConversion(event.target.value)}
            placeholder="Paste CSV or an HTML table here..."
            className="min-h-[270px] w-full rounded-2xl border border-white/10 bg-slate-950 p-4 font-mono text-sm leading-6 text-slate-100 outline-none transition placeholder:text-slate-600 focus:border-sky-500 light:border-slate-900/10 light:bg-white light:text-slate-900 light:placeholder:text-slate-400"
          />
        </div>

        <div className="rounded-3xl border border-white/10 bg-white/[0.03] p-4 sm:p-6 light:border-slate-900/10 light:bg-white">
          <div className="mb-3 flex items-center justify-between gap-3">
            <label className="block text-sm font-semibold text-slate-300 light:text-slate-700">
              Output
            </label>

            <button
              type="button"
              onClick={copyOutput}
              disabled={!output}
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/[0.04] px-3 py-1.5 text-xs font-semibold text-slate-200 transition hover:bg-white/10 disabled:opacity-40 light:border-slate-900/15 light:bg-white light:text-slate-700 light:hover:bg-slate-100"
            >
              {copied ? (
                <Check className="h-4 w-4" />
              ) : (
                <Copy className="h-4 w-4" />
              )}
              {copied ? "Copied" : "Copy"}
            </button>
          </div>

          <textarea
            readOnly
            value={output}
            placeholder="Output will appear here..."
            className="min-h-[420px] w-full rounded-2xl border border-white/10 bg-slate-950 p-4 font-mono text-sm leading-6 text-slate-100 outline-none light:border-slate-900/10 light:bg-white light:text-slate-900"
          />
        </div>
      </div>

      {error ? (
        <p className="mt-4 rounded-2xl border border-red-500/20 bg-red-500/10 p-4 text-sm text-red-200">
          {error}
        </p>
      ) : null}

      <div className="mt-5 grid grid-cols-2 gap-3">
        {outputKind === "csv" ? (
          <button
            onClick={downloadCsv}
            disabled={!output}
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Download className="h-4 w-4" />
            Download CSV
          </button>
        ) : (
          <button
            onClick={downloadExcel}
            disabled={!output}
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Download className="h-4 w-4" />
            Download XLS
          </button>
        )}

        <button
          onClick={clearAll}
          className="inline-flex items-center justify-center gap-2 rounded-xl bg-red-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-red-500"
        >
          <Eraser className="h-4 w-4" />
          Clear
        </button>
      </div>
      <HowToUse
        title="How to use Excel to CSV / CSV to Excel"
        subtitle=""
        steps={howToUseSteps}
      />

    </Container>
  );
}