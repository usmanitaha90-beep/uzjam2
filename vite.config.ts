import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import fs from "node:fs";
import path from "node:path";

const WORKLET_SRC = path.resolve(__dirname, "apps/web/src/audio/limiter-worklet.js");

function uzjamLimiterWorkletPlugin(): Plugin {
  return {
    name: "uzjam-limiter-worklet",
    configureServer(server) {
      server.middlewares.use("/audio/limiter-worklet.js", (_req, res, next) => {
        if (!fs.existsSync(WORKLET_SRC)) {
          next();
          return;
        }
        res.setHeader("Content-Type", "application/javascript; charset=utf-8");
        res.end(fs.readFileSync(WORKLET_SRC, "utf8"));
      });
    },
    generateBundle() {
      if (fs.existsSync(WORKLET_SRC)) {
        this.emitFile({
          type: "asset",
          fileName: "audio/limiter-worklet.js",
          source: fs.readFileSync(WORKLET_SRC, "utf8"),
        });
      }
    },
  };
}

export default defineConfig({
  root: path.resolve(__dirname, "apps/studio"),
  base: "./",
  plugins: [react(), uzjamLimiterWorkletPlugin()],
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
      output: {
        manualChunks(id) {
          if (id.includes("node_modules/react") || id.includes("node_modules/react-dom")) {
            return "vendor-react";
          }
          if (id.includes("node_modules/lucide-react")) {
            return "vendor-icons";
          }
          if (id.includes("node_modules/music-metadata") || id.includes("node_modules/strtok3") || id.includes("node_modules/file-type")) {
            return "vendor-metadata";
          }
          if (id.includes("packages/uzjam-engine-client") || id.includes("packages/uzjam-contract")) {
            return "uzjam-engine";
          }
          return undefined;
        },
      },
    },
  },
});
