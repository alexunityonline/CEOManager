import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "CEO Manager",
    short_name: "CEO Manager",
    description: "Max's personal operating system for Unity Online",
    start_url: "/",
    display: "standalone",
    theme_color: "#050714",
    background_color: "#050714",
    icons: [
      { src: "/icons/idle/android-chrome-192x192.png", sizes: "192x192", type: "image/png" },
      { src: "/icons/idle/android-chrome-512x512.png", sizes: "512x512", type: "image/png" },
    ],
  };
}
