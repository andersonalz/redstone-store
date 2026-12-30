import type { Metadata } from "next";
import "./globals.css";
import { siteConfig } from "@/data/site";

export const metadata: Metadata = {
  metadataBase: new URL(siteConfig.url),
  title: "دستگاه برش سنگ RS-2000 | رداستون",
  description: "معرفی دستگاه صنعتی برش سنگ رداستون مدل RS-2000 با طراحی مقاوم، سیستم ریل پایدار و امکان دریافت مشاوره و مشخصات فنی.",
  alternates: { canonical: "/" },
  openGraph: {
    title: "دستگاه برش سنگ RS-2000 | رداستون",
    description: "راهکار صنعتی برش سنگ با تمرکز بر دقت، پایداری و خدمات فنی.",
    type: "website",
    locale: "fa_IR",
    images: [{ url: "/images/product/rs-2000-wide.webp", width: 1672, height: 941, alt: "دستگاه برش سنگ رداستون" }]
  },
  robots: { index: true, follow: true }
};

const structuredData = {
  "@context": "https://schema.org",
  "@type": "Organization",
  name: "رداستون",
  url: siteConfig.url,
  logo: new URL("/images/brand/redstone-mark.svg", siteConfig.url).toString()
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="fa" dir="rtl"><body><script type="application/ld+json">{JSON.stringify(structuredData)}</script>{children}</body></html>;
}
