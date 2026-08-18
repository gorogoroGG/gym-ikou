import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";

export default defineConfig({
  base: "./",
  plugins: [
    react(),
    VitePWA({
      registerType: "autoUpdate",
      includeAssets: ["apple-touch-icon.png"],
      manifest: {
        name: "ジム行く？",
        short_name: "ジム行く？",
        description: "身内で予定とトレーニング記録を共有するジム連絡帳",
        start_url: "./",
        scope: "./",
        display: "standalone",
        background_color: "#f3f0e8",
        theme_color: "#f3f0e8",
        lang: "ja",
        icons: [
          { src: "pwa-192x192.png", sizes: "192x192", type: "image/png" },
          { src: "pwa-512x512.png", sizes: "512x512", type: "image/png" },
          { src: "pwa-512x512.png", sizes: "512x512", type: "image/png", purpose: "maskable" }
        ]
      },
      workbox: {
        globPatterns: ["**/*.{js,css,html,png,ico}"],
        navigateFallback: "index.html",
        // Firebase Authenticationの予約URLをPWAの画面として扱わない。
        // ここをキャッシュすると、Googleログイン時に白い画面で止まる。
        navigateFallbackDenylist: [/^\/__\//],
        cleanupOutdatedCaches: true
      }
    })
  ],
  server: {
    host: "127.0.0.1",
  },
});
