import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  partialPrefetching: true,
  serverExternalPackages: ["tesseract.js"], // OCR memuat berkas worker-nya sendiri; rusak bila dibundel
  turbopack: {
    // lib/ai/a02-image.ts merujuk folder ini lewat new URL(), yang ditolak Turbopack; saat jalan modul memakai process.cwd()/data/ocr
    resolveAlias: { "../../data/ocr": "./data/ocr/ind.traineddata.gz" },
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
