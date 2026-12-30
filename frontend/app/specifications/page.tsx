import { PageFrame } from "@/components/PageFrame";
import { Specifications } from "@/components/Specifications";
import { createPageMetadata } from "@/data/seo";

export const metadata = createPageMetadata(
  "مشخصات فنی RS-2000",
  "جدول مشخصات فنی دستگاه برش سنگ رداستون شامل طول برش، توان موتور، قطر تیغه و جریان آب.",
  "/specifications"
);

export default function SpecificationsPage() {
  return <PageFrame><Specifications /></PageFrame>;
}
