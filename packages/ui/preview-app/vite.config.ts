import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [tailwindcss()],
  build: {
    outDir: "../../../.grain/ui-preview",
    emptyOutDir: true,
    rolldownOptions: {
      onwarn(warning, warn) {
        // This browser-only preview has no server component boundary.
        if (warning.code === "MODULE_LEVEL_DIRECTIVE" && warning.message.includes("use client")) return;
        warn(warning);
      },
    },
  },
});
