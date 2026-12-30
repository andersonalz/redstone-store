import { Hero } from "@/components/Hero";
import { PageFrame } from "@/components/PageFrame";
import { ProductOffer } from "@/components/ProductOffer";

export default function HomePage() {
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
