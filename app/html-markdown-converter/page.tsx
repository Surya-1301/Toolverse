"use client";

import { BackButton } from "@/components/BackButton";
import { Container } from "@/components/Container";
import { HowToUse } from "@/components/HowToUse";
import { copyTextNative, saveBlobNative } from "@/lib/capacitor";
import {
  Check,
  Copy,
  Download,
  Eraser,
  Eye,
  FileCode2,
  Keyboard,
  Upload,
  Wand2,
} from "lucide-react";
import { useState } from "react";

function escapeHtml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function inlineMarkdown(value: string) {
  return escapeHtml(value)
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/\*([^*]+)\*/g, "<em>$1</em>")
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g, '<a href="$2">$1</a>');
}

function markdownToHtml(markdown: string) {
  const lines = markdown.split(/\r?\n/);
  let html = "";
  let inList = false;

  for (const line of lines) {
    const trimmed = line.trim();

    if (!trimmed) {
      if (inList) {
        html += "</ul>\n";
        inList = false;
      }

      continue;
    }

    const heading = trimmed.match(/^(#{1,6})\s+(.*)$/);

    if (heading) {
      if (inList) {
        html += "</ul>\n";
        inList = false;
      }

      const level = heading[1].length;
      html += `<h${level}>${inlineMarkdown(heading[2])}</h${level}>\n`;
      continue;
    }

    if (/^[-*]\s+/.test(trimmed)) {
      if (!inList) {
        html += "<ul>\n";
        inList = true;
      }

      html += `<li>${inlineMarkdown(trimmed.replace(/^[-*]\s+/, ""))}</li>\n`;
      continue;
    }

    if (inList) {
      html += "</ul>\n";
      inList = false;
    }

    html += `<p>${inlineMarkdown(trimmed)}</p>\n`;
  }

  if (inList) {
    html += "</ul>\n";
  }

  return html.trim();
}

function nodeToMarkdown(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) {
    return (node.textContent || "").replace(/\s+/g, " ");
  }
  if (node.nodeType !== Node.ELEMENT_NODE) {
    return "";
  }

  const el = node as HTMLElement;
  const tag = el.tagName.toLowerCase();
  const childrenMd = () => Array.from(el.childNodes).map(nodeToMarkdown).join("");

  switch (tag) {
    case "script":
    case "style":
      return "";
    case "br":
      return "\n";
    case "hr":
      return "\n\n---\n\n";
    case "h1":
    case "h2":
    case "h3":
    case "h4":
    case "h5":
    case "h6": {
      const level = Number(tag[1]);
      return `\n\n${"#".repeat(level)} ${childrenMd().trim()}\n\n`;
    }
    case "p": {
      const content = childrenMd().trim();
      return content ? `\n\n${content}\n\n` : "";
    }
    case "strong":
    case "b": {
      const content = childrenMd().trim();
      return content ? `**${content}**` : "";
    }
    case "em":
    case "i": {
      const content = childrenMd().trim();
      return content ? `*${content}*` : "";
    }
    case "code": {
      if (el.parentElement?.tagName.toLowerCase() === "pre") {
        return el.textContent || "";
      }
      return `\`${el.textContent || ""}\``;
    }
    case "pre": {
      const text = (el.textContent || "").replace(/\n$/, "");
      return `\n\n\`\`\`\n${text}\n\`\`\`\n\n`;
    }
    case "a": {
      const href = el.getAttribute("href") || "";
      const label = childrenMd().trim() || href;
      return href ? `[${label}](${href})` : label;
    }
    case "img": {
      const alt = el.getAttribute("alt") || "";
      const src = el.getAttribute("src") || "";
      return src ? `![${alt}](${src})` : "";
    }
    case "blockquote": {
      const content = childrenMd()
        .trim()
        .split(/\r?\n/)
        .map((line) => `> ${line}`)
        .join("\n");
      return content ? `\n\n${content}\n\n` : "";
    }
    case "ul": {
      const items = Array.from(el.children)
        .filter((child) => child.tagName.toLowerCase() === "li")
        .map((li) => `- ${Array.from(li.childNodes).map(nodeToMarkdown).join("").trim()}`)
        .join("\n");
      return items ? `\n\n${items}\n\n` : "";
    }
    case "ol": {
      const items = Array.from(el.children)
        .filter((child) => child.tagName.toLowerCase() === "li")
        .map(
          (li, idx) =>
            `${idx + 1}. ${Array.from(li.childNodes).map(nodeToMarkdown).join("").trim()}`,
        )
        .join("\n");
      return items ? `\n\n${items}\n\n` : "";
    }
    case "li":
      return childrenMd().trim();
    default:
      return childrenMd();
  }
}

function htmlToMarkdown(html: string) {
  if (!html.trim() || typeof DOMParser === "undefined") return "";
  const doc = new DOMParser().parseFromString(html, "text/html");
  return nodeToMarkdown(doc.body)
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

const howToUseSteps = [
  {
    title: "Paste input",
    description: "Add Markdown or HTML content into the input editor.",
    icon: <Keyboard className="h-5 w-5" />,
  },
  {
    title: "Choose direction",
    description: "Click Markdown to HTML or HTML to Markdown.",
    icon: <Wand2 className="h-5 w-5" />,
  },
  {
    title: "Review output",
    description: "Check the converted HTML or Markdown in the output editor.",
    icon: <Eye className="h-5 w-5" />,
  },
  {
    title: "Copy result",
    description: "Copy the converted output to your clipboard instantly.",
    icon: <Copy className="h-5 w-5" />,
  },
  {
    title: "Download file",
    description: "Save the result as an .html or .md file.",
    icon: <Download className="h-5 w-5" />,
  },
  {
    title: "Clear editor",
    description: "Reset the input and output areas when starting again.",
    icon: <Eraser className="h-5 w-5" />,
  },
];

function looksLikeHtml(value: string) {
  return /<\/?[a-z][\w:-]*(\s+[^>]*)?>/i.test(value.trim());
}

export default function MarkdownToHtmlPage() {
  const [input, setInput] = useState("");
  const [output, setOutput] = useState("");
  const [outputKind, setOutputKind] = useState<"html" | "md">("html");
  const [uploadedFile, setUploadedFile] = useState<File | null>(null);
  const [copied, setCopied] = useState(false);

  function updateConversion(value: string, forcedSource?: "html" | "md") {
    setInput(value);
    if (!value.trim()) {
      setOutput("");
      setOutputKind("html");
      return;
    }

    const sourceIsHtml =
      forcedSource === "html" ||
      (forcedSource === undefined && looksLikeHtml(value));

    if (sourceIsHtml) {
      setOutput(htmlToMarkdown(value));
      setOutputKind("md");
    } else {
      setOutput(markdownToHtml(value));
      setOutputKind("html");
    }
  }

  async function copyOutput() {
    if (!output) return;
    if (!(await copyTextNative(output))) return;
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  function downloadOutput() {
    if (!output) return;
    const isHtml = outputKind === "html";
    const base = (uploadedFile?.name || (isHtml ? "markdown" : "converted")).replace(
      /\.(md|markdown|html|htm)$/i,
      "",
    );
    const blob = new Blob([output], {
      type: isHtml ? "text/html" : "text/markdown",
    });
    void saveBlobNative(blob, `${base}.${isHtml ? "html" : "md"}`);
  }

  function clearAll() {
    setInput("");
    setOutput("");
    setOutputKind("html");
    setUploadedFile(null);
    setCopied(false);
  }

  async function handleFileUpload(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    const text = await file.text();
    const lower = file.name.toLowerCase();
    const isHtmlFile =
      file.type === "text/html" || lower.endsWith(".html") || lower.endsWith(".htm");
    setUploadedFile(file);
    updateConversion(text, isHtmlFile ? "html" : "md");
  }

  return (
    <Container className="py-12 sm:py-16">
      <div className="mb-8">
        <BackButton fallbackHref="/tools/conversion-tools" />
      </div>

      <div className="mx-auto max-w-3xl text-center">
        <h1 className="text-3xl font-bold tracking-tight sm:text-5xl">
          Markdown ↔ HTML
        </h1>

        <p className="mt-4 text-base leading-7 text-slate-400 light:text-slate-600">
          Convert Markdown to HTML or HTML to Markdown with copy and download
          support.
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
              Allowed: Markdown or HTML.
            </span>
            <input
              type="file"
              accept=".md,.markdown,.html,.htm,text/markdown,text/html,text/plain"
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
            className="min-h-[290px] w-full rounded-2xl border border-white/10 bg-slate-950 p-4 font-mono text-sm leading-6 text-slate-100 outline-none transition placeholder:text-slate-600 focus:border-sky-500 light:border-slate-900/10 light:bg-white light:text-slate-900 light:placeholder:text-slate-400"
            placeholder="Paste Markdown or HTML here..."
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
            className="min-h-[460px] w-full rounded-2xl border border-white/10 bg-slate-950 p-4 font-mono text-sm leading-6 text-slate-100 outline-none transition placeholder:text-slate-600 focus:border-sky-500 light:border-slate-900/10 light:bg-white light:text-slate-900 light:placeholder:text-slate-400"
            placeholder="Output will appear here..."
          />
        </div>
      </div>

      <div className="mt-5 grid grid-cols-2 gap-3">
        <button
          type="button"
          onClick={downloadOutput}
          disabled={!output}
          className="inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Download className="h-4 w-4 shrink-0" />
          {outputKind === "md" ? "Download .md" : "Download HTML"}
        </button>

        <button
          type="button"
          onClick={clearAll}
          className="inline-flex items-center justify-center gap-2 rounded-xl bg-red-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-red-500"
        >
          <Eraser className="h-4 w-4 shrink-0" />
          Clear
        </button>
      </div>
      <HowToUse
        title="How to use Markdown ↔ HTML"
        subtitle=""
        steps={howToUseSteps}
      />
    </Container>
  );
}
