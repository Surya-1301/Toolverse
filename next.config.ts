import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "export",
  trailingSlash: true,
  images: {
    unoptimized: true,
  },
  webpack: (config) => {
    // Ignore Node-only native bindings pulled in optionally by @huggingface/transformers
    config.resolve.alias = {
      ...config.resolve.alias,
      sharp$: false,
      "onnxruntime-node$": false,
    };

    // Prevent Webpack from emitting >25 MiB onnxruntime-web .wasm files into
    // out/_next/static/media/ (Cloudflare Pages rejects assets over 25 MiB).
    // @huggingface/transformers automatically loads them from jsDelivr CDN at runtime.
    config.module.rules.push({
      test: /ort-wasm.*\.wasm$/i,
      type: "asset/resource",
      generator: {
        emit: false,
      },
    });

    return config;
  },
};

export default nextConfig;