import type { NextConfig } from "next";

// This folder is the project's root. (A package.json in the home folder above would otherwise make Next.js treat the
// whole home folder as the root, and hosts such as Netlify then look for the built pages in the wrong place.)
const root = import.meta.dirname;

const nextConfig: NextConfig = {
  // Hide the Next.js "N" badge during development; compile and runtime errors still show.
  devIndicators: false,
  cacheComponents: true,
  partialPrefetching: true,
  outputFileTracingRoot: root,
  // The paintings, portraits, rooms, voices and music: hosts otherwise send them with max-age=0, so the browser
  // re-asks the server for every file on every visit (each return to the gallery, each room). Keep them for a day,
  // and for a month after that show the copy at once while checking for a newer one in the background.
  async headers() {
    return ["artists", "audio", "exhibits", "foyer", "frames", "rooms"].map((dir) => ({
      source: `/${dir}/:path*`,
      headers: [{ key: "Cache-Control", value: "public, max-age=86400, stale-while-revalidate=2592000" }],
    }));
  },
  turbopack: {
    root,
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
