import Image from "next/image";
import { Icon } from "@/components/Icon";
import { PageFrame } from "@/components/PageFrame";
import { ProductOffer } from "@/components/ProductOffer";
import { product } from "@/data/product";
import { createPageMetadata } from "@/data/seo";

export const metadata = createPageMetadata(
  "محصولات دستگاه برش سنگ",
  "معرفی دستگاه‌ها و تجهیزات صنعتی رداستون برای برش دقیق و پایدار سنگ.",
  "/products"
);

export default function ProductsPage() {
  return (
    <PageFrame>
      <section className="catalog-hero section-shell">
        <div className="container">
          <div className="section-heading centered">
            <div className="eyebrow"><span/>محصولات رداستون</div>
            <h1>دستگاه‌ها و تجهیزات برش سنگ</h1>
            <p>راهکارهای صنعتی رداستون برای کارگاه‌هایی که به برش دقیق، سازه پایدار و پشتیبانی فنی نیاز دارند.</p>
          </div>
          <article className="catalog-product-card">
            <Image src={product.wideImage} width={1672} height={941} alt="دستگاه برش سنگ رداستون RS-2000" sizes="(max-width: 900px) 100vw, 680px" />
            <div className="catalog-product-copy">
              <span className="catalog-product-label">دستگاه حرفه‌ای برش سنگ</span>
              <h2>RedStone RS-2000</h2>
              <p>{product.description}</p>
              <div className="catalog-product-links">
                <a className="button button-primary" href="/products/rs-2000">جزئیات دستگاه <Icon name="arrow" size={18}/></a>
                <a className="text-link" href="/contact?subject=استعلام%20خرید%20RS-2000">استعلام قیمت <Icon name="arrow" size={17}/></a>
              </div>
            </div>
          </article>
        </div>
      </section>
      <ProductOffer />
    </PageFrame>
  );
}
