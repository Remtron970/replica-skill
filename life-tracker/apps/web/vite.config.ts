/// <reference types="vitest/config" />
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { VitePWA } from "vite-plugin-pwa";

import pkg from "./package.json" with { type: "json" };

export default defineConfig(({ mode }) => ({
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  // Relative base so the build works from any folder or static host.
  base: "./",
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      // The shareable preview runs in a frame where service workers aren't allowed.
      disable: mode === "preview",
      registerType: "prompt",
      // Icons/fonts are picked up by globPatterns below; nothing extra to include.
      manifest: {
        id: "./",
        name: "Life Tracker",
        short_name: "Life Tracker",
        description: "One app. Everything happening in my life.",
        start_url: "./",
        scope: "./",
        display: "standalone",
        orientation: "portrait",
        background_color: "#FFF8F0",
        theme_color: "#FF7A1A",
        categories: ["productivity", "education", "lifestyle"],
        icons: [
          { src: "icons/icon-192.png", sizes: "192x192", type: "image/png" },
          { src: "icons/icon-512.png", sizes: "512x512", type: "image/png" },
          { src: "icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
      },
      workbox: {
        // Precache the app shell (JS, CSS, fonts, icons) so it opens offline.
        globPatterns: ["**/*.{js,css,html,svg,png,woff2}"],
        // Non-Latin Inter subsets still load on demand; they just aren't pre-downloaded.
        globIgnores: ["**/inter-{cyrillic,cyrillic-ext,greek,greek-ext,vietnamese}-*", "**/icon-1024.png"],
        navigateFallback: "index.html",
        // Phone notifications (push + tap to open).
        importScripts: ["push-sw.js"],
        cleanupOutdatedCaches: true,
      },
      devOptions: { enabled: false },
    }),
  ],
  server: { host: true, port: 5173 },
  build: {
    rolldownOptions: {
      output: {
        // Libraries in their own files: they change rarely, so browsers keep them cached across app updates.
        codeSplitting: {
          groups: [
            { name: "react", test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/, priority: 3 },
            { name: "router", test: /node_modules[\\/](react-router|react-router-dom|@remix-run)[\\/]/, priority: 2 },
            { name: "motion", test: /node_modules[\\/](motion|motion-dom|motion-utils|framer-motion)[\\/]/, priority: 2 },
            { name: "supabase", test: /node_modules[\\/]@supabase[\\/]/, priority: 2 },
          ],
        },
      },
    },
  },
  test: {
    environment: "jsdom",
    include: ["src/**/*.test.{ts,tsx}"],
    // Server-function code under supabase/functions imports packages by bare name (Deno import map).
    alias: [
      { find: "zod/v4", replacement: new URL("./node_modules/zod/v4/index.js", import.meta.url).pathname },
      { find: "@anthropic-ai/sdk/helpers/zod", replacement: new URL("./node_modules/@anthropic-ai/sdk/helpers/zod.mjs", import.meta.url).pathname },
      { find: /^@anthropic-ai\/sdk$/, replacement: new URL("./node_modules/@anthropic-ai/sdk/index.mjs", import.meta.url).pathname },
    ],
  },
}));
