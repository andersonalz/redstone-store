import { Contact } from "@/components/Contact";
import { PageFrame } from "@/components/PageFrame";
import { createPageMetadata } from "@/data/seo";

export const metadata = createPageMetadata(
  "تماس و استعلام خرید",
  "برای خرید دستگاه برش سنگ، استعلام قیمت قطعات یدکی و دریافت مشاوره با رداستون تماس بگیرید.",
  "/contact"
);

export default function ContactPage() {
  return <PageFrame><Contact /></PageFrame>;
}
