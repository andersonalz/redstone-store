"use client";

import Link from "next/link";
import Image from "next/image";
import { useState } from "react";
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Heart,
  Plus,
  Puzzle,
  Star,
  ImageOff,
} from "lucide-react";
import type { Product } from "@/lib/catalog";
import { formatPrice } from "@/lib/catalog";
import { useStore } from "./store-context";

export function ProductVisual({
  product,
  className = "",
  imageLabel,
}: {
  product: Product;
  className?: string;
  imageLabel?: string;
}) {
  const src = product.images?.[0];
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  return (
    <div
      className={`product-visual ${className}`}
      role="img"
      aria-label={imageLabel ?? `دستگاه یا قطعه ${product.title}`}
    >
      {src && failedSrc !== src ? (
        <Image src={src} alt="" fill unoptimized className="product-actual-image" onError={() => setFailedSrc(src)} />
      ) : (
        <span className="product-image-placeholder" aria-hidden="true"><ImageOff size={32} /><span>تصویر موجود نیست</span></span>
      )}
    </div>
  );
}

export function useProductSlides(images: string[]) {
  const [slide, setSlide] = useState<{
    src: string;
    previous?: string;
    direction: "next" | "previous";
    revision: number;
  }>();
  const index = Math.max(0, slide ? images.indexOf(slide.src) : 0);
  const src = images[index];

  function show(nextIndex: number, direction: "next" | "previous" = nextIndex > index ? "next" : "previous") {
    const next = images[nextIndex];
    if (!next || next === src) return;
    setSlide({ src: next, previous: src, direction, revision: (slide?.revision ?? 0) + 1 });
  }

  function step(direction: "next" | "previous") {
    if (images.length < 2) return;
    const offset = direction === "next" ? 1 : -1;
    show((index + offset + images.length) % images.length, direction);
  }

  return { index, src, animation: slide?.src === src ? slide : undefined, show, step };
}

export function SlidingProductVisual({
  product,
  slides,
  imageLabel,
}: {
  product: Product;
  slides: ReturnType<typeof useProductSlides>;
  imageLabel?: string;
}) {
  const { src, animation } = slides;
  return (
    <div className="product-slide" data-direction={animation?.direction} key={animation?.revision ?? 0}>
      {animation?.previous && (
        <div className="product-slide-outgoing" aria-hidden="true">
          <ProductVisual product={{ ...product, images: [animation.previous] }} />
        </div>
      )}
      <ProductVisual
        className={animation?.previous ? "product-slide-incoming" : undefined}
        product={{ ...product, images: src ? [src] : [] }}
        imageLabel={imageLabel}
      />
    </div>
  );
}

export function ProductGalleryArrows({ step }: { step: ReturnType<typeof useProductSlides>["step"] }) {
  return (
    <>
      <button type="button" className="gallery-arrow gallery-prev" aria-label="تصویر قبلی" onClick={() => step("previous")}>
        <ChevronRight size={20} />
      </button>
      <button type="button" className="gallery-arrow gallery-next" aria-label="تصویر بعدی" onClick={() => step("next")}>
        <ChevronLeft size={20} />
      </button>
    </>
  );
}

export function ProductCard({
  product,
  compact = false,
}: {
  product: Product;
  compact?: boolean;
}) {
  const { addToCart, toggleWishlist, wishlist } = useStore();
  const liked = wishlist.includes(product.id);
  const colors = product.colors ?? [];
  const [selectedHex, setSelectedHex] = useState("");
  const selectedColor = colors.find((color) => color.hex === selectedHex);
  const images = [...new Set(product.images.filter(Boolean))];
  const slides = useProductSlides(images);

  return (
    <article className={`product-card ${compact ? "product-card-compact" : ""}`}>
      <div className="product-card-media">
        <Link href={`/shop/${product.slug}`} aria-label={product.title}>
          <SlidingProductVisual
            product={product}
            slides={slides}
            imageLabel={selectedColor?.image && selectedColor.image === slides.src ? `${product.title}، رنگ ${selectedColor.name}` : undefined}
          />
        </Link>
        {images.length > 1 && <ProductGalleryArrows step={(direction) => {
          setSelectedHex("");
          slides.step(direction);
        }} />}
        {product.badge && <span className="product-badge">{product.badge}</span>}
        <button
          type="button"
          className={`icon-button product-like ${liked ? "is-active" : ""}`}
          aria-label={liked ? "حذف از علاقه‌مندی" : "افزودن به علاقه‌مندی"}
          aria-pressed={liked}
          onClick={() => toggleWishlist(product.id)}
        >
          <Heart size={18} fill={liked ? "currentColor" : "none"} />
        </button>
      </div>

      <div className="product-card-body">
        <div className="product-card-kicker">
          <span>{product.categoryLabel}</span>
          <span className="rating">
            <Star size={14} fill="currentColor" />
            {product.rating.toLocaleString("fa-IR", { maximumFractionDigits: 1 })}
          </span>
        </div>
        <Link className="product-title-link" href={`/shop/${product.slug}`}>
          <h3>{product.title}</h3>
        </Link>
        {!compact && (product.subtitle || colors.length === 0) && <p>{product.subtitle}</p>}
        {colors.length > 0 && (
          <div className="product-card-colors">
            <span>رنگ‌ها</span>
            <ul aria-label="رنگ‌های موجود">
              {colors.map(({ name, hex, image }) => (
                <li key={hex}>
                  <button
                    type="button"
                    aria-label={`نمایش رنگ ${name}`}
                    aria-pressed={selectedHex === hex}
                    title={name}
                    onClick={() => {
                      setSelectedHex(hex);
                      slides.show(Math.max(0, images.indexOf(image ?? "")));
                    }}
                  >
                    <span style={{ backgroundColor: hex }} />
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
        <div className="product-facts"><span>{product.categoryLabel}</span><span>موجودی: {product.availableStock.toLocaleString("fa-IR")} عدد</span></div>
        <div className="product-card-footer">
          <div className="price-stack">
            {product.compareAtPriceToman && (
              <del>{formatPrice(product.compareAtPriceToman)}</del>
            )}
            <strong>{colors.length > 1 ? "از " : ""}{formatPrice(product.priceToman)}</strong>
          </div>
          {colors.length > 0 ? (
            <Link className="quick-add" href={`/shop/${product.slug}#product-color-choice`}>
              انتخاب رنگ
            </Link>
          ) : <button
            type="button"
            className="quick-add"
            onClick={() => addToCart(product)}
            aria-label={`افزودن ${product.title} به سبد`}
            disabled={product.availableStock <= 0}
          >
            <Plus size={19} />
            <span>{product.availableStock > 0 ? "افزودن" : "ناموجود"}</span>
          </button>}
        </div>
      </div>
    </article>
  );
}

export function SectionHeading({
  eyebrow,
  title,
  description,
  href,
  linkLabel = "مشاهده همه",
  centered = false,
}: {
  eyebrow?: string;
  title: string;
  description?: string;
  href?: string;
  linkLabel?: string;
  centered?: boolean;
}) {
  return (
    <div className={`section-heading ${centered ? "is-centered" : ""}`}>
      <div>
        {eyebrow && <span className="eyebrow">{eyebrow}</span>}
        <h2>{title}</h2>
        {description && <p>{description}</p>}
      </div>
      {href && (
        <Link className="text-link" href={href}>
          {linkLabel}
          <ArrowLeft size={18} />
        </Link>
      )}
    </div>
  );
}
