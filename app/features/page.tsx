import { Features } from "@/components/Features";
import { PageFrame } from "@/components/PageFrame";
import { createPageMetadata } from "@/data/seo";

export const metadata = createPageMetadata(
  "قابلیت‌های دستگاه برش سنگ",
  "قابلیت‌های مهندسی دستگاه رداستون RS-2000 شامل ریل خطی، سازه مقاوم و پشتیبانی فنی.",
  "/features"
);

export default function FeaturesPage() {
  return <PageFrame><Features /></PageFrame>;
}
