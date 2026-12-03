import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "CEO Manager",
    short_name: "CEO Manager",
    description: "Alex Pattenden's operating system for Unity Online",
    start_url: "/",
    display: "standalone",
    theme_color: "#13002E",
    background_color: "#13002E",
    icons: [
      { src: "/icons/idle/android-chrome-192x192.png", sizes: "192x192", type: "image/png" },
      { src: "/icons/idle/android-chrome-512x512.png", sizes: "512x512", type: "image/png" },
    ],
  };
}
