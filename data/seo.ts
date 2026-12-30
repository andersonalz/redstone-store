import type { Metadata } from "next";

export function createPageMetadata(title: string, description: string, path: string): Metadata {
  const fullTitle = `${title} | رداستون`;

  return {
    title: fullTitle,
    description,
    alternates: { canonical: path },
    openGraph: {
      title: fullTitle,
      description,
      type: "website",
      locale: "fa_IR",
      url: path
    }
  };
}
