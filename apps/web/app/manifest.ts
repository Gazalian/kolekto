import type { MetadataRoute } from "next";

/** Web app manifest: lets a contributor add Kolekto to their home screen. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Kolekto",
    short_name: "Kolekto",
    description: "Collect money as a group. Everyone sees the record.",
    start_url: "/",
    display: "standalone",
    background_color: "#FAF7F2",
    theme_color: "#047857",
    icons: [
      { src: "/icon.svg", sizes: "any", type: "image/svg+xml" },
      { src: "/brand/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/brand/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/brand/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
