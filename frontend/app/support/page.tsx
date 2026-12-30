import { PageFrame } from "@/components/PageFrame";
import { Support } from "@/components/Support";
import { createPageMetadata } from "@/data/seo";

export const metadata = createPageMetadata(
  "پشتیبانی و خدمات فنی",
  "خدمات نصب، راه‌اندازی، آموزش اپراتور و نگهداری دستگاه‌های برش سنگ رداستون.",
  "/support"
);

export default function SupportPage() {
  return <PageFrame><Support /></PageFrame>;
}
