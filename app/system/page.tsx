import { PageFrame } from "@/components/PageFrame";
import { SystemOverview } from "@/components/SystemOverview";
import { createPageMetadata } from "@/data/seo";

export const metadata = createPageMetadata(
  "ساختار و نمای مهندسی دستگاه",
  "نمای مهندسی، اجزای کلیدی و ساختار حرکتی دستگاه برش سنگ رداستون RS-2000.",
  "/system"
);

export default function SystemPage() {
  return <PageFrame><SystemOverview /></PageFrame>;
}
