import type { MetadataRoute } from "next";
import { siteConfig } from "@/data/site";

export default function robots(): MetadataRoute.Robots {
  const siteUrl = siteConfig.url.replace(/\/+$/, "");

  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: ["/admin", "/account", "/cart", "/checkout", "/payment", "/api", "/login", "/register", "/reset-password", "/forgot-password"]
    },
    sitemap: `${siteUrl}/sitemap.xml`
  };
}
