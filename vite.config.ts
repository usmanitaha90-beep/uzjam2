import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "node:path";

export default defineConfig({
  root: path.resolve(__dirname, "apps/studio"),
  base: "./",
  plugins: [react()],
  resolve: {
    alias: {
      "@studio": path.resolve(__dirname, "apps/studio/src"),
      "@uzjam/contract": path.resolve(__dirname, "packages/uzjam-contract/src/index.ts"),
      "@uzjam/engine-client": path.resolve(__dirname, "packages/uzjam-engine-client/src/index.ts"),
    },
  },
  server: {
    port: 5173,
    strictPort: true,
  },
  build: {
    outDir: path.resolve(__dirname, "dist"),
    emptyOutDir: true,
    sourcemap: false,
    target: "es2022",
    rollupOptions: {
      input: path.resolve(__dirname, "apps/studio/index.html"),
    },
  },
});
