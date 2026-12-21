export type LocalBgBackend = "webgpu" | "wasm";

export type LocalBgProgress = {
  phase: "loading-runtime" | "downloading" | "initializing" | "processing";
  backend: LocalBgBackend;
  progress: number | null;
  message: string;
};

export type LocalBgResult = {
  blob: Blob;
  backend: LocalBgBackend;
};

const MODEL_ID = "onnx-community/ormbg-ONNX";

type ProgressPayload = {
  status?: string;
  file?: string;
  progress?: number;
  loaded?: number;
  total?: number;
};

type BgPipeline = (input: unknown) => Promise<{
  toCanvas: () => OffscreenCanvas | HTMLCanvasElement;
}>;

const pipelineCache: Partial<Record<LocalBgBackend, Promise<BgPipeline>>> = {};

let webGpuSupportCache: Promise<boolean> | null = null;

/**
 * Check whether the browser exposes a usable WebGPU adapter.
 * Result is cached for the lifetime of the tab.
 */
export async function detectWebGpuSupport(): Promise<boolean> {
  if (typeof navigator === "undefined" || !("gpu" in navigator)) {
    return false;
  }

  if (!webGpuSupportCache) {
    webGpuSupportCache = (async () => {
      try {
        const gpu = (
          navigator as Navigator & {
            gpu?: { requestAdapter?: () => Promise<unknown | null> };
          }
        ).gpu;
        if (!gpu?.requestAdapter) return false;
        const adapter = await gpu.requestAdapter();
        return Boolean(adapter);
      } catch {
        return false;
      }
    })();
  }

  return webGpuSupportCache;
}

async function rawImageToPngBlob(rawImage: {
  toCanvas: () => OffscreenCanvas | HTMLCanvasElement;
}): Promise<Blob> {
  const canvas = rawImage.toCanvas();

  if ("convertToBlob" in canvas && typeof canvas.convertToBlob === "function") {
    return await canvas.convertToBlob({ type: "image/png", quality: 1 });
  }

  return await new Promise<Blob>((resolve, reject) => {
    (canvas as HTMLCanvasElement).toBlob(
      (blob) => {
        if (blob) {
          resolve(blob);
        } else {
          reject(new Error("Could not encode output image as PNG."));
        }
      },
      "image/png",
      1,
    );
  });
}

async function loadPipeline(
  backend: LocalBgBackend,
  onProgress?: (info: LocalBgProgress) => void,
): Promise<BgPipeline> {
  const existing = pipelineCache[backend];
  if (existing) {
    return await existing;
  }

  const label = backend === "webgpu" ? "WebGPU" : "WASM";
  const dtype = backend === "webgpu" ? "fp16" : "q8";
  const fileProgress = new Map<string, { loaded: number; total: number }>();

  const promise = (async (): Promise<BgPipeline> => {
    onProgress?.({
      phase: "loading-runtime",
      backend,
      progress: null,
      message: `Loading local AI runtime (${label})…`,
    });

    const transformers = await import("@huggingface/transformers");
    transformers.env.allowLocalModels = false;
    transformers.env.useBrowserCache = true;

    const segmenter = await transformers.pipeline(
      "background-removal",
      MODEL_ID,
      {
        device: backend,
        dtype,
        progress_callback: (raw: ProgressPayload) => {
          const status = raw?.status || "";
          const fileKey = raw?.file || "model";

          if (
            typeof raw?.loaded === "number" &&
            typeof raw?.total === "number" &&
            raw.total > 0
          ) {
            fileProgress.set(fileKey, {
              loaded: raw.loaded,
              total: raw.total,
            });
          }

          if (status === "progress" || status === "download") {
            let loadedSum = 0;
            let totalSum = 0;
            fileProgress.forEach((entry) => {
              loadedSum += entry.loaded;
              totalSum += entry.total;
            });

            const pct =
              totalSum > 0
                ? Math.min(99, Math.round((loadedSum / totalSum) * 100))
                : typeof raw?.progress === "number"
                  ? Math.min(99, Math.round(raw.progress))
                  : null;

            const sizeHint = backend === "webgpu" ? "~88 MB" : "~44 MB";
            onProgress?.({
              phase: "downloading",
              backend,
              progress: pct,
              message:
                pct !== null
                  ? `Downloading ${label} model (${sizeHint}, cached locally)… ${pct}%`
                  : `Downloading ${label} model (${sizeHint}, cached locally)…`,
            });
          } else if (status === "done" || status === "ready") {
            onProgress?.({
              phase: "initializing",
              backend,
              progress: 100,
              message: `Initializing ${label} model…`,
            });
          }
        },
      },
    );

    return segmenter as unknown as BgPipeline;
  })();

  pipelineCache[backend] = promise;

  try {
    return await promise;
  } catch (err) {
    // Clear failed entry so future attempts can retry cleanly
    delete pipelineCache[backend];
    throw err;
  }
}

async function runWithBackend(
  file: File,
  backend: LocalBgBackend,
  onProgress?: (info: LocalBgProgress) => void,
): Promise<Blob> {
  const segmenter = await loadPipeline(backend, onProgress);

  onProgress?.({
    phase: "processing",
    backend,
    progress: null,
    message:
      backend === "webgpu"
        ? "Removing background on-device with WebGPU…"
        : "Removing background on-device with WASM…",
  });

  const transformers = await import("@huggingface/transformers");
  const rawInput = await transformers.RawImage.fromBlob(file);
  const output = await segmenter(rawInput);

  if (!output) {
    throw new Error("Local background removal returned an empty result.");
  }

  return await rawImageToPngBlob(output);
}

/**
 * Remove the background from an image entirely on-device using Transformers.js
 * and the Apache-2.0 `onnx-community/ormbg-ONNX` model.
 *
 * Uses WebGPU (fp16) when available and automatically falls back to WASM (q8)
 * if WebGPU is unsupported or fails during model loading or inference.
 */
export async function removeBackgroundLocally(
  file: File,
  onProgress?: (info: LocalBgProgress) => void,
): Promise<LocalBgResult> {
  const hasWebGpu = await detectWebGpuSupport();

  if (hasWebGpu) {
    try {
      const blob = await runWithBackend(file, "webgpu", onProgress);
      return { blob, backend: "webgpu" };
    } catch (webGpuError) {
      console.warn(
        "[LocalBgRemoval] WebGPU failed, falling back to WASM:",
        webGpuError,
      );
      onProgress?.({
        phase: "loading-runtime",
        backend: "wasm",
        progress: null,
        message: "WebGPU unavailable — switching to WASM CPU mode…",
      });
    }
  }

  const blob = await runWithBackend(file, "wasm", onProgress);
  return { blob, backend: "wasm" };
}
