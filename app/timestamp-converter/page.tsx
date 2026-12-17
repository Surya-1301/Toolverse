"use client";

import { BackButton } from "@/components/BackButton";

import { useState } from "react";
import {
  CalendarClock,
  Check,
  Clock,
  Copy,
  Eraser,
  Globe2,
  RefreshCw,
  Timer,
  Wand2,
} from "lucide-react";
import { Container } from "@/components/Container";
import { HowToUse } from "@/components/HowToUse";
import { copyTextNative } from "@/lib/capacitor";

function toDatetimeLocalValue(date: Date) {
  const offsetMs = date.getTimezoneOffset() * 60 * 1000;
  const localDate = new Date(date.getTime() - offsetMs);

  return localDate.toISOString().slice(0, 16);
}

function formatDate(date: Date, timeZone?: string) {
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "full",
    timeStyle: "long",
    timeZone,
  }).format(date);
}

function getTimezoneOffsetLabel(date: Date) {
  const offsetMinutes = -date.getTimezoneOffset();
  const sign = offsetMinutes >= 0 ? "+" : "-";
  const absoluteMinutes = Math.abs(offsetMinutes);

  const hours = String(
    Math.floor(absoluteMinutes / 60),
  ).padStart(2, "0");

  const minutes = String(absoluteMinutes % 60).padStart(2, "0");

  return `UTC${sign}${hours}:${minutes}`;
}

function parseUnixTimestamp(value: string) {
  const trimmed = value.trim();

  if (!trimmed) {
    throw new Error("Enter a Unix timestamp first.");
  }

  const numericValue = Number(trimmed);

  if (!Number.isFinite(numericValue)) {
    throw new Error("Unix timestamp must be a number.");
  }

  const milliseconds =
    trimmed.length >= 13 || Math.abs(numericValue) > 9999999999
      ? numericValue
      : numericValue * 1000;

  const date = new Date(milliseconds);

  if (Number.isNaN(date.getTime())) {
    throw new Error("Invalid Unix timestamp.");
  }

  return date;
}

const commonTimezones = [
  "UTC",
  "Asia/Kolkata",
  "America/New_York",
  "America/Los_Angeles",
  "Europe/London",
  "Europe/Berlin",
  "Asia/Dubai",
  "Asia/Singapore",
  "Asia/Tokyo",
  "Australia/Sydney",
];

const howToUseSteps = [
  {
    title: "Enter timestamp",
    description:
      "Paste a Unix timestamp in seconds or milliseconds.",
    icon: <Timer className="h-5 w-5" />,
  },
  {
    title: "Convert to date",
    description:
      "Turn the Unix timestamp into readable local and UTC dates.",
    icon: <CalendarClock className="h-5 w-5" />,
  },
  {
    title: "Pick date",
    description:
      "Choose a date and time to convert back into Unix format.",
    icon: <Clock className="h-5 w-5" />,
  },
  {
    title: "View timezone",
    description:
      "Check the output in local time, UTC, and a selected timezone.",
    icon: <Globe2 className="h-5 w-5" />,
  },
  {
    title: "Copy result",
    description:
      "Copy the formatted conversion result to your clipboard.",
    icon: <Copy className="h-5 w-5" />,
  },
  {
    title: "Clear fields",
    description:
      "Reset the converter when you want to start again.",
    icon: <Eraser className="h-5 w-5" />,
  },
];


export default function TimestampConverterPage() {
  // No predefined timestamp
  const [timestampInput, setTimestampInput] = useState("");

  // No predefined date/time
  const [dateInput, setDateInput] = useState("");

  // No predefined timezone
  const [timezone, setTimezone] = useState("");

  const [output, setOutput] = useState("");
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);

  function unixToDate() {
    try {
      setError("");

      const date = parseUnixTimestamp(timestampInput);

      const seconds = Math.floor(date.getTime() / 1000);
      const milliseconds = date.getTime();

      setDateInput(toDatetimeLocalValue(date));

      const timezoneOutput = timezone
        ? `${timezone}: ${formatDate(date, timezone)}`
        : "Selected timezone: Not selected";

      setOutput(
        [
          `Unix seconds: ${seconds}`,
          `Unix milliseconds: ${milliseconds}`,
          `Local time: ${formatDate(date)}`,
          `UTC time: ${date.toUTCString()}`,
          timezoneOutput,
          `Local timezone: ${
            Intl.DateTimeFormat().resolvedOptions().timeZone
          } (${getTimezoneOffsetLabel(date)})`,
          `ISO: ${date.toISOString()}`,
        ].join("\n"),
      );
    } catch (caughtError) {
      setOutput("");

      setError(
        caughtError instanceof Error
          ? caughtError.message
          : "Could not convert timestamp.",
      );
    }
  }

  function dateToUnix() {
    try {
      setError("");

      if (!dateInput) {
        setOutput("");
        setError("Choose a date first.");
        return;
      }

      const date = new Date(dateInput);

      if (Number.isNaN(date.getTime())) {
        setOutput("");
        setError("Invalid date.");
        return;
      }

      const seconds = Math.floor(date.getTime() / 1000);
      const milliseconds = date.getTime();

      setTimestampInput(String(seconds));

      const timezoneOutput = timezone
        ? `${timezone}: ${formatDate(date, timezone)}`
        : "Selected timezone: Not selected";

      setOutput(
        [
          `Unix seconds: ${seconds}`,
          `Unix milliseconds: ${milliseconds}`,
          `Local time: ${formatDate(date)}`,
          `UTC time: ${date.toUTCString()}`,
          timezoneOutput,
          `Local timezone: ${
            Intl.DateTimeFormat().resolvedOptions().timeZone
          } (${getTimezoneOffsetLabel(date)})`,
          `ISO: ${date.toISOString()}`,
        ].join("\n"),
      );
    } catch {
      setOutput("");
      setError("Could not convert date.");
    }
  }

  function useCurrentTime() {
    const currentDate = new Date();

    setTimestampInput(
      String(Math.floor(currentDate.getTime() / 1000)),
    );

    setDateInput(toDatetimeLocalValue(currentDate));

    setError("");

    const timezoneOutput = timezone
      ? `${timezone}: ${formatDate(currentDate, timezone)}`
      : "Selected timezone: Not selected";

    setOutput(
      [
        `Unix seconds: ${Math.floor(
          currentDate.getTime() / 1000,
        )}`,
        `Unix milliseconds: ${currentDate.getTime()}`,
        `Local time: ${formatDate(currentDate)}`,
        `UTC time: ${currentDate.toUTCString()}`,
        timezoneOutput,
        `Local timezone: ${
          Intl.DateTimeFormat().resolvedOptions().timeZone
        } (${getTimezoneOffsetLabel(currentDate)})`,
        `ISO: ${currentDate.toISOString()}`,
      ].join("\n"),
    );
  }

  async function copyOutput() {
    if (!output) return;

    if (!(await copyTextNative(output))) return;

    setCopied(true);

    setTimeout(() => {
      setCopied(false);
    }, 1500);
  }

  function clearAll() {
    setTimestampInput("");
    setDateInput("");
    setTimezone("");
    setOutput("");
    setError("");
    setCopied(false);
  }

  return (
    <Container className="py-12 sm:py-16">
      <div className="mb-8">
        <BackButton fallbackHref="/tools/developer-tools" />
      </div>

      <div className="mx-auto max-w-3xl text-center">
        <h1 className="text-3xl font-bold tracking-tight sm:text-5xl">
          Timestamp Converter
        </h1>

        <p className="mt-4 text-base leading-7 text-slate-400 light:text-slate-600">
          Convert Unix timestamps to dates, dates to Unix timestamps,
          and view timezone-aware output instantly.
        </p>
      </div>

      <div className="mt-10 grid gap-6 lg:grid-cols-2">
        {/* Left Panel */}
        <div className="rounded-3xl border border-white/10 bg-white/[0.03] p-4 sm:p-6 light:border-slate-900/10 light:bg-white">
          {/* Unix Timestamp */}
          <div>
            <label className="mb-3 block text-sm font-semibold text-slate-300 light:text-slate-700">
              Unix timestamp
            </label>

            <input
              value={timestampInput}
              onChange={(event) =>
                setTimestampInput(event.target.value)
              }
              placeholder="Seconds or milliseconds..."
              className="w-full rounded-2xl border border-white/10 bg-slate-950 px-4 py-3 font-mono text-sm text-slate-100 outline-none transition placeholder:text-slate-600 focus:border-sky-500 light:border-slate-900/10 light:bg-white light:text-slate-900 light:placeholder:text-slate-400"
            />
          </div>

          {/* Date and Time */}
          <div className="mt-5">
            <label className="mb-3 block text-sm font-semibold text-slate-300 light:text-slate-700">
              Date and time
            </label>

            <input
              type="datetime-local"
              value={dateInput}
              onChange={(event) =>
                setDateInput(event.target.value)
              }
              className="w-full rounded-2xl border border-white/10 bg-slate-950 px-4 py-3 font-mono text-sm text-slate-100 outline-none transition focus:border-sky-500 light:border-slate-900/10 light:bg-white light:text-slate-900"
            />
          </div>

          {/* Timezone */}
          <div className="mt-5">
            <label className="mb-3 block text-sm font-semibold text-slate-300 light:text-slate-700">
              Timezone display
            </label>

            <select
              value={timezone}
              onChange={(event) =>
                setTimezone(event.target.value)
              }
              className="w-full rounded-2xl border border-white/10 bg-slate-950 px-4 py-3 text-sm text-white outline-none transition focus:border-sky-500 light:border-slate-900/10 light:bg-white light:text-slate-900"
            >
              <option value="">
                Select timezone
              </option>

              {commonTimezones.map((zone) => (
                <option key={zone} value={zone}>
                  {zone}
                </option>
              ))}
            </select>
          </div>

          {/* Error */}
          {error ? (
            <p className="mt-4 rounded-2xl border border-red-500/20 bg-red-500/10 p-4 text-sm text-red-200">
              {error}
            </p>
          ) : null}

          {/* Buttons */}
          <div className="mt-5 flex flex-col gap-2.5">
            <div className="flex flex-wrap gap-2 sm:gap-2.5">
              <button
                onClick={unixToDate}
                className="inline-flex min-w-0 flex-1 items-center justify-center gap-1.5 sm:gap-2 whitespace-nowrap rounded-xl bg-sky-500 px-3 sm:px-4 py-2.5 text-xs sm:text-sm font-semibold text-white shadow-sm shadow-sky-500/20 transition hover:bg-sky-400"
              >
                <Wand2 className="h-3.5 w-3.5 sm:h-4 sm:w-4 shrink-0" />
                Timestamp to date
              </button>

              <button
                onClick={dateToUnix}
                className="inline-flex min-w-0 flex-1 items-center justify-center gap-1.5 sm:gap-2 whitespace-nowrap rounded-xl bg-sky-600 px-3 sm:px-4 py-2.5 text-xs sm:text-sm font-semibold text-white shadow-sm transition hover:bg-sky-500"
              >
                <RefreshCw className="h-3.5 w-3.5 sm:h-4 sm:w-4 shrink-0" />
                Date to timestamp
              </button>
            </div>

            <div className="flex flex-wrap gap-2 sm:gap-2.5">
              <button
                onClick={useCurrentTime}
                className="inline-flex min-w-0 flex-1 items-center justify-center gap-1.5 sm:gap-2 whitespace-nowrap rounded-xl bg-indigo-600 px-3 sm:px-4 py-2.5 text-xs sm:text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-500"
              >
                <Clock className="h-3.5 w-3.5 sm:h-4 sm:w-4 shrink-0" />
                Use now
              </button>

              <button
                onClick={clearAll}
                className="inline-flex min-w-0 flex-1 items-center justify-center gap-1.5 sm:gap-2 whitespace-nowrap rounded-xl bg-red-600 px-3 sm:px-4 py-2.5 text-xs sm:text-sm font-semibold text-white shadow-sm transition hover:bg-red-500"
              >
                <Eraser className="h-3.5 w-3.5 sm:h-4 sm:w-4 shrink-0" />
                Clear
              </button>
            </div>
          </div>
        </div>

        {/* Right Panel */}
        <div className="rounded-3xl border border-white/10 bg-white/[0.03] p-4 sm:p-6 light:border-slate-900/10 light:bg-white">
          <div className="mb-3 flex items-center justify-between gap-3">
            <label className="block text-sm font-semibold text-slate-300 light:text-slate-700">
              Output
            </label>

            <button
              onClick={copyOutput}
              disabled={!output}
              className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 text-white font-semibold shadow-sm hover:bg-emerald-500 px-3 py-2 text-xs transition disabled:cursor-not-allowed disabled:bg-slate-800 disabled:text-slate-500 light:disabled:bg-slate-200 light:disabled:text-slate-400"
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
            placeholder="Converted timestamp details will appear here..."
            className="min-h-[420px] w-full rounded-2xl border border-white/10 bg-slate-950 p-4 font-mono text-sm leading-6 text-slate-100 outline-none light:border-slate-900/10 light:bg-white light:text-slate-900"
          />
        </div>
      </div>
      <HowToUse
        title="How to use Timestamp Converter"
        subtitle=""
        steps={howToUseSteps}
      />

    </Container>
  );
}