"use client";

import { BackButton } from "@/components/BackButton";

import { useState } from "react";
import {
  Braces,
  Check,
  Code2,
  Copy,
  Download,
  Eraser,
  FileJson,
  RefreshCw,
  Upload,
  Wand2,
} from "lucide-react";
import { Container } from "@/components/Container";
import { HowToUse } from "@/components/HowToUse";
import { copyTextNative, isNative, saveBlobNative } from "@/lib/capacitor";

type JsonValue =
  | string
  | number
  | boolean
  | null
  | JsonValue[]
  | { [key: string]: JsonValue };

function parseScalar(value: string): JsonValue {
  const trimmed = value.trim();

  if (trimmed === "") return "";
  if (trimmed === "null" || trimmed === "~") return null;
  if (trimmed === "true") return true;
  if (trimmed === "false") return false;

  if (!Number.isNaN(Number(trimmed)) && trimmed !== "") {
    return Number(trimmed);
  }

  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1);
  }

  return trimmed;
}

function yamlToObject(yaml: string) {
  const result: Record<string, JsonValue> = {};

  for (const rawLine of yaml.split(/\r?\n/)) {
    const line = rawLine.trim();

    if (!line || line.startsWith("#")) continue;

    const separatorIndex = line.indexOf(":");

    if (separatorIndex === -1) {
      throw new Error(`Invalid YAML line: ${rawLine}`);
    }

    const key = line.slice(0, separatorIndex).trim();
    const value = line.slice(separatorIndex + 1).trim();

    if (!key) {
      throw new Error(`Invalid YAML key in line: ${rawLine}`);
    }

    result[key] = parseScalar(value);
  }

  return result;
}

function objectToYaml(value: JsonValue, indent = ""): string {
  if (Array.isArray(value)) {
    return value
      .map((item) => {
        if (item && typeof item === "object") {
          return `${indent}-\n${objectToYaml(item, `${indent}  `)}`;
        }

        return `${indent}- ${String(item)}`;
      })
      .join("\n");
  }

  if (value && typeof value === "object") {
    return Object.entries(value)
      .map(([key, item]) => {
        if (item && typeof item === "object") {
          return `${indent}${key}:\n${objectToYaml(item, `${indent}  `)}`;
        }

        return `${indent}${key}: ${String(item)}`;
      })
      .join("\n");
  }

  return `${indent}${String(value)}`;
}

const howToUseSteps = [
  {
    title: "Paste input",
    description: "Add YAML or JSON content into the input editor.",
    icon: <FileJson className="h-5 w-5" />,
  },
  {
    title: "Choose direction",
    description: "Select YAML to JSON or JSON to YAML based on your input.",
    icon: <RefreshCw className="h-5 w-5" />,
  },
  {
    title: "Convert data",
    description: "Click the convert button to generate the output.",
    icon: <Wand2 className="h-5 w-5" />,
  },
  {
    title: "Review output",
    description: "Check the converted YAML or JSON in the output editor.",
    icon: <Code2 className="h-5 w-5" />,
  },
  {
    title: "Copy/download",
    description: "Copy the converted result or download it as a text file.",
    icon: <Download className="h-5 w-5" />,
  },
  {
    title: "Clear editor",
    description: "Reset the input and output areas when starting again.",
    icon: <Eraser className="h-5 w-5" />,
  },
];


export default function YamlJsonConverterPage() {
  const [input, setInput] = useState("");
  const [output, setOutput] = useState("");
  const [outputKind, setOutputKind] = useState<"json" | "yaml">("json");
  const [uploadedFile, setUploadedFile] = useState<File | null>(null);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);

  function updateConversion(value: string, forcedSource?: "yaml" | "json") {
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
        (trimmed.startsWith("{") || trimmed.startsWith("[")));

    try {
      setError("");
      if (isJson) {
        const parsed = JSON.parse(trimmed) as JsonValue;
        setOutput(objectToYaml(parsed));
        setOutputKind("yaml");
      } else {
        const converted = yamlToObject(trimmed);
        setOutput(JSON.stringify(converted, null, 2));
        setOutputKind("json");
      }
    } catch (caughtError) {
      setOutput("");
      setError(
        caughtError instanceof Error
          ? caughtError.message
          : isJson
            ? "Invalid JSON. Please check your syntax."
            : "Invalid YAML input.",
      );
    }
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
    const base = (uploadedFile?.name || "converted").replace(/\.(ya?ml|json)$/i, "");
    const filename = `${base}.${isJson ? "json" : "yaml"}`;
    const blob = new Blob([output], {
      type: isJson ? "application/json" : "text/yaml",
    });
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

  async function handleFileUpload(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    const text = await file.text();
    const isJsonFile =
      file.type === "application/json" || file.name.toLowerCase().endsWith(".json");
    setUploadedFile(file);
    updateConversion(text, isJsonFile ? "json" : "yaml");
  }

  return (
    <Container className="py-12 sm:py-16">
      <div className="mb-8">
        <BackButton fallbackHref="/tools/conversion-tools" />
      </div>

      <div className="mx-auto max-w-3xl text-center">
        <h1 className="text-3xl font-bold tracking-tight sm:text-5xl">
          YAML ↔ JSON Converter
        </h1>

        <p className="mt-4 text-base leading-7 text-slate-400 light:text-slate-600">
          Convert YAML to JSON or JSON to YAML with validation errors, copy, and
          download support.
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
              Allowed: YAML or JSON.
            </span>
            <input
              type="file"
              accept=".yaml,.yml,.json,application/json,text/yaml,text/plain"
              onChange={handleFileUpload}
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
            placeholder="Paste YAML or JSON here..."
            className="min-h-[310px] w-full rounded-2xl border border-white/10 bg-slate-950 p-4 font-mono text-sm leading-6 text-slate-100 outline-none transition placeholder:text-slate-600 focus:border-sky-500 light:border-slate-900/10 light:bg-white light:text-slate-900 light:placeholder:text-slate-400"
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
            className="min-h-[460px] w-full rounded-2xl border border-white/10 bg-slate-950 p-4 font-mono text-sm leading-6 text-slate-100 outline-none light:border-slate-900/10 light:bg-white light:text-slate-900"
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
          {outputKind === "yaml" ? "Download YAML" : "Download JSON"}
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
        title="How to use YAML ↔ JSON Converter"
        subtitle=""
        steps={howToUseSteps}
      />

    </Container>
  );
}