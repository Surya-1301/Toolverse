"use client";

import { BackButton } from "@/components/BackButton";

import { useState } from "react";
import {
  Check,
  Copy,
  Download,
  Eraser,
  FileJson,
  RefreshCw,
  Table2,
  Upload,
  Wand2,
} from "lucide-react";
import { Container } from "@/components/Container";
import { HowToUse } from "@/components/HowToUse";
import { copyTextNative, isNative, saveBlobNative } from "@/lib/capacitor";

type CsvRow = Record<string, string>;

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

function csvToJsonValue(csv: string) {
  const lines = csv
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  if (!lines.length) {
    return [];
  }

  const headers = parseCsvLine(lines[0]);

  return lines.slice(1).map((line) => {
    const values = parseCsvLine(line);

    return headers.reduce<CsvRow>((row, header, index) => {
      row[header] = values[index] ?? "";
      return row;
    }, {});
  });
}

function escapeCsvCell(value: unknown) {
  const text = String(value ?? "");

  if (/[",\n\r]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }

  return text;
}

function jsonToCsvValue(json: string) {
  const parsed = JSON.parse(json) as unknown;
  const rows = Array.isArray(parsed) ? parsed : [parsed];

  if (!rows.length) {
    return "";
  }

  if (
    !rows.every(
      (row) => row && typeof row === "object" && !Array.isArray(row),
    )
  ) {
    throw new Error("JSON must be an object or an array of objects.");
  }

  const objectRows = rows as Array<Record<string, unknown>>;
  const headers = Array.from(
    new Set(objectRows.flatMap((row) => Object.keys(row))),
  );

  return [
    headers.map(escapeCsvCell).join(","),
    ...objectRows.map((row) =>
      headers.map((header) => escapeCsvCell(row[header])).join(","),
    ),
  ].join("\n");
}

const howToUseSteps = [
  {
    title: "Paste or upload",
    description: "Paste CSV/JSON text or upload a CSV file from your device.",
    icon: <Upload className="h-5 w-5" />,
  },
  {
    title: "Choose direction",
    description: "Select CSV to JSON or JSON to CSV based on your input.",
    icon: <RefreshCw className="h-5 w-5" />,
  },
  {
    title: "Convert data",
    description: "Generate structured JSON or clean CSV output instantly.",
    icon: <Wand2 className="h-5 w-5" />,
  },
  {
    title: "Review output",
    description: "Check the converted data inside the output editor.",
    icon: <FileJson className="h-5 w-5" />,
  },
  {
    title: "Copy/download",
    description: "Copy the output or download it as JSON or CSV.",
    icon: <Download className="h-5 w-5" />,
  },
  {
    title: "Clear editor",
    description: "Reset the tool when you want to convert another file.",
    icon: <Eraser className="h-5 w-5" />,
  },
];


export default function CsvJsonConverterPage() {
  const [input, setInput] = useState("");
  const [output, setOutput] = useState("");
  const [outputKind, setOutputKind] = useState<"json" | "csv">("json");
  const [uploadedFile, setUploadedFile] = useState<File | null>(null);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);

  function updateConversion(value: string, forcedSource?: "csv" | "json") {
    setInput(value);
    if (!value.trim()) {
      setOutput("");
      setError("");
      setOutputKind("json");
      return;
    }

    const trimmed = value.trim();
    const isJson =
      forcedSource === "json" ||
      (forcedSource === undefined &&
        (trimmed.startsWith("[") || trimmed.startsWith("{")));

    try {
      setError("");
      if (isJson) {
        setOutput(jsonToCsvValue(trimmed));
        setOutputKind("csv");
      } else {
        const converted = csvToJsonValue(trimmed);
        setOutput(JSON.stringify(converted, null, 2));
        setOutputKind("json");
      }
    } catch (caughtError) {
      setOutput("");
      setError(
        caughtError instanceof Error
          ? caughtError.message
          : isJson
            ? "Invalid JSON input."
            : "Invalid CSV input.",
      );
    }
  }

  async function uploadCsv(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;

    const text = await file.text();
    const isJsonFile =
      file.type === "application/json" || file.name.toLowerCase().endsWith(".json");
    setUploadedFile(file);
    setCopied(false);
    updateConversion(text, isJsonFile ? "json" : "csv");
  }

  async function copyOutput() {
    if (!output) return;

    if (!(await copyTextNative(output))) return;
    setCopied(true);

    setTimeout(() => {
      setCopied(false);
    }, 1500);
  }

  async function downloadOutput() {
    if (!output) return;

    const isJson = outputKind === "json";
    const base = (uploadedFile?.name || "converted").replace(/\.(csv|json)$/i, "");
    const blob = new Blob([output], {
      type: isJson ? "application/json" : "text/csv",
    });
    const filename = `${base}.${isJson ? "json" : "csv"}`;
    if (isNative()) {
      await saveBlobNative(blob, filename);
      return;
    }
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");

    link.href = url;
    link.download = filename;

    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);

    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }

  function clearAll() {
    setInput("");
    setOutput("");
    setOutputKind("json");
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
          CSV ↔ JSON Converter
        </h1>

        <p className="mt-4 text-base leading-7 text-slate-400 light:text-slate-600">
          Convert CSV to JSON or JSON to CSV, upload CSV files, copy results,
          and download the converted output.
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
              Allowed: CSV or JSON.
            </span>
            <input
              type="file"
              accept=".csv,.json,text/csv,application/json"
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
            placeholder="Paste CSV or JSON here..."
            className="min-h-[290px] w-full rounded-2xl border border-white/10 bg-slate-950 p-4 font-mono text-sm leading-6 text-slate-100 outline-none transition placeholder:text-slate-600 focus:border-sky-500 light:border-slate-900/10 light:bg-white light:text-slate-900 light:placeholder:text-slate-400"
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
            className="min-h-[440px] w-full rounded-2xl border border-white/10 bg-slate-950 p-4 font-mono text-sm leading-6 text-slate-100 outline-none light:border-slate-900/10 light:bg-white light:text-slate-900"
          />
        </div>
      </div>

      {error ? (
        <p className="mt-4 rounded-2xl border border-red-500/20 bg-red-500/10 p-4 text-sm text-red-200">
          {error}
        </p>
      ) : null}

      <div className="mt-5 grid grid-cols-2 gap-3">
        <button
          onClick={downloadOutput}
          disabled={!output}
          className="inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Download className="h-4 w-4" />
          {outputKind === "csv" ? "Download CSV" : "Download JSON"}
        </button>

        <button
          onClick={clearAll}
          className="inline-flex items-center justify-center gap-2 rounded-xl bg-red-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-red-500"
        >
          <Eraser className="h-4 w-4" />
          Clear
        </button>
      </div>
      <HowToUse
        title="How to use CSV ↔ JSON Converter"
        subtitle=""
        steps={howToUseSteps}
      />

    </Container>
  );
}