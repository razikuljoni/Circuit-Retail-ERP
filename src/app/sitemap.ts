import type { MetadataRoute } from "next";

// The app is a single-route hash SPA — only `/` is ever indexable (hash views
// like #/pos are not crawled). So the sitemap lists just the root.
export default function sitemap(): MetadataRoute.Sitemap {
  const base = process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000";
  return [
    {
      url: base,
      lastModified: new Date(),
      changeFrequency: "daily",
      priority: 1,
    },
  ];
}
