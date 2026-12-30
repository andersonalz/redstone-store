import { Applications } from "@/components/Applications";
import { PageFrame } from "@/components/PageFrame";
import { createPageMetadata } from "@/data/seo";

export const metadata = createPageMetadata(
  "کاربردهای دستگاه برش سنگ",
  "بررسی کاربرد دستگاه رداستون RS-2000 برای سنگ طبیعی، مرمریت، گرانیت و تراورتن.",
  "/applications"
);

export default function ApplicationsPage() {
  return <PageFrame><Applications /></PageFrame>;
}
