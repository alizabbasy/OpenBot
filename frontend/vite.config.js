import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Relative /api calls; nginx in the container handles the proxy to the backend.
export default defineConfig({
  plugins: [react()],
  build: { outDir: "dist" },
});