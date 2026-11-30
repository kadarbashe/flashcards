import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  async redirects() {
    return [
      // The old sign-in page. Clerk signs you in from a modal on any page now,
      // so old bookmarks land on the home screen instead of a 404.
      { source: "/login", destination: "/", permanent: true },
    ];
  },
  async headers() {
    return [
      {
        // The service worker must never be cached, or an installed app would
        // keep running an old one after a deploy.
        source: "/sw.js",
        headers: [
          { key: "Content-Type", value: "application/javascript; charset=utf-8" },
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
          { key: "Content-Security-Policy", value: "default-src 'self'; script-src 'self'" },
        ],
      },
    ];
  },
};

export default nextConfig;
