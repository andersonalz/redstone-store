import { Hero } from "@/components/Hero";
import { PageFrame } from "@/components/PageFrame";
import { ProductOffer } from "@/components/ProductOffer";
import { createPageMetadata } from "@/data/seo";

export const metadata = createPageMetadata(
  "دستگاه برش سنگ RS-2000",
  "مشاهده ویژگی‌ها، کاربردها و مسیر استعلام خرید دستگاه صنعتی برش سنگ رداستون RS-2000.",
  "/products/rs-2000"
);

export default function Rs2000Page() {
  return (
    <PageFrame>
      <div className="page-stage">
        <div className="homepage-canvas">
          <Hero />
        </div>
      </div>
      <ProductOffer />
    </PageFrame>
  );
}
