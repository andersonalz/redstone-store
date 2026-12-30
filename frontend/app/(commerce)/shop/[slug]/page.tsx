import type { Metadata } from "next";
import Link from "next/link";
import { ChevronLeft, Home } from "lucide-react";
import { notFound } from "next/navigation";
import { ProductCard, SectionHeading } from "../../components";
import { formatPrice } from "@/lib/catalog";
import ProductDetail from "./ProductDetail";
import { getProductBySlug, getProductBySlugState, getPublishedProductsState } from "@/lib/catalog-server";
import ServerDataUnavailable from "../../ServerDataUnavailable";

type ProductPageProps = {
  params: Promise<{ slug: string }>;
};

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: ProductPageProps): Promise<Metadata> {
  const { slug } = await params;
  const product = await getProductBySlug(slug).catch(() => null);
  if (!product) return {};
  return {
    title: product.title,
    description: product.description || product.subtitle,
    alternates: {
      canonical: `/shop/${product.slug}`,
    },
    openGraph: {
      title: `${product.title} | رداستون`,
      description: product.description,
      images: product.images,
    },
  };
}

export default async function ProductPage({ params }: ProductPageProps) {
  const { slug } = await params;
  const productState = await getProductBySlugState(slug);
  if (productState.failed) {
    return <main className="site-container"><ServerDataUnavailable /></main>;
  }
  const product = productState.product;
  if (!product) notFound();

  const specifications = [
    ["کد محصول", product.sku],
    ["دسته‌بندی", product.categoryLabel],




    ["ابعاد", product.dimensions],
    ["قیمت", formatPrice(product.priceToman)],
  ].filter(([, value]) => Boolean(value));

  const schema = {
    "@context": "https://schema.org",
    "@type": "Product",
    name: product.title,
    sku: product.sku,
    description: product.description,
    image: product.images,
    offers: {
      "@type": "Offer",
      priceCurrency: "IRR",
      price: product.priceToman * 10,
      availability: product.availableStock > 0 ? "https://schema.org/InStock" : "https://schema.org/OutOfStock",

    },
  };

  const relatedState = await getPublishedProductsState();
  const related = relatedState.products
    .filter((item) => item.id !== product.id)
    .slice(0, 4);

  return (
    <div className="product-page">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify(schema).replace(/</g, "\\u003c"),
        }}
      />
      <div className="site-container">
        <nav className="breadcrumbs product-breadcrumbs" aria-label="مسیر صفحه">
          <Link href="/">
            <Home size={14} />
            خانه
          </Link>
          <ChevronLeft size={14} />
          <Link href="/shop">محصولات</Link>
          <ChevronLeft size={14} />
          <span>{product.title}</span>
        </nav>
        <ProductDetail product={product} />
      </div>

      {product.description && <section className="product-story-section">
        <div className="site-container">
          <h2>توضیحات محصول</h2>
          <p style={{ whiteSpace: "pre-wrap" }}>{product.description}</p>
        </div>
      </section>}

      <section className="product-details-section section">
        <div className="site-container">
          <div className="spec-card">
            <h2>مشخصات محصول</h2>
            <dl>
              {specifications.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
            </dl>
          </div>
        </div>
      </section>

      {related.length > 0 && <section className="related-section section">
        <div className="site-container">
          <SectionHeading
            eyebrow="ادامه مسیر"
            title="محصولات مرتبط"
            href="/shop"
          />
          {relatedState.failed ? <ServerDataUnavailable /> : <div className="product-grid">
            {related.map((item) => (
              <ProductCard key={item.id} product={item} />
            ))}
          </div>}
        </div>
      </section>}
    </div>
  );
}
