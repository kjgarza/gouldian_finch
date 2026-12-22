import path from "path"
import { defineConfig, type Plugin } from 'vite'
import tailwindcss from "@tailwindcss/vite";
import { APP } from "./src/config/app";

const escapeHtml = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");

/** Fills the %APP_*% placeholders in index.html, in dev and in build. */
const appMetadata = (): Plugin => ({
  name: "app-metadata",
  transformIndexHtml: {
    order: "pre",
    handler: (html) =>
      html
        .replaceAll("%APP_NAME%", () => escapeHtml(APP.name))
        .replaceAll("%APP_DESCRIPTION%", () => escapeHtml(APP.description)),
  },
});

export default defineConfig({
  base: "/gouldian_finch/", // GitHub Pages deployment path
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  plugins: [tailwindcss(), appMetadata()],
  build: {
    outDir: "dist",
    assetsDir: "assets",
  },
});
