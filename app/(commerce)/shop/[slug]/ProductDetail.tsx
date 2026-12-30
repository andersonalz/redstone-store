"use client";

import {
  Check,
  Clock3,
  Heart,
  Minus,
  Plus,
  Puzzle,
  Ruler,
  ShoppingBag,
  Star,
  UsersRound,
} from "lucide-react";
import { useState } from "react";
import { ProductGalleryArrows, ProductVisual, SlidingProductVisual, useProductSlides } from "../../components";
import type { Product } from "@/lib/catalog";
import { formatPrice } from "@/lib/catalog";
import { useStore } from "../../store-context";

export default function ProductDetail({ product }: { product: Product }) {
  const colors = product.colors ?? [];
  const [selectedHex, setSelectedHex] = useState("");
  const selectedColor = colors.find((color) => color.hex === selectedHex);
  const hasColors = colors.length > 0;
  const availableStock = hasColors ? selectedColor?.availableStock ?? 0 : product.availableStock;
  const priceToman = selectedColor?.priceToman ?? product.priceToman;
  const compareAtPrice = hasColors ? null : product.compareAtPriceToman;
  const [quantity, setQuantity] = useState(1);
  const images = [...new Set(product.images.filter(Boolean))];
  const slides = useProductSlides(images);
  const selectedIndex = slides.index;
  const { addToCart, toggleWishlist, wishlist } = useStore();
  const liked = wishlist.includes(product.id);
  const discount = compareAtPrice
    ? Math.round(
        ((compareAtPrice - priceToman) / compareAtPrice) * 100,
      )
    : 0;

  const addSelected = () => {
    if (availableStock < 1) return;
    if (!hasColors) {
      addToCart(product, quantity);
      return;
    }
    if (!selectedColor?.productId) return;
    addToCart({
      ...product,
      id: selectedColor.productId,
      title: `${product.title} – ${selectedColor.name}`,
      priceToman,
      compareAtPriceToman: null,
      colors: [],
      images: selectedColor.image ? [...new Set([selectedColor.image, ...images])] : images,
      availableStock,
    }, quantity);
  };
  const stockLabel = hasColors && !selectedColor ? "رنگ را انتخاب کنید" : availableStock > 0 ? "موجود" : "ناموجود";

  return (
    <>
      <section className="product-main">
        <div className="product-gallery">
          <div className="product-gallery-stage">
            <SlidingProductVisual product={product} slides={slides} />
            {images.length > 0 && <span className="gallery-counter">{(selectedIndex + 1).toLocaleString("fa-IR")} / {images.length.toLocaleString("fa-IR")}</span>}
            {images.length > 1 && <ProductGalleryArrows step={slides.step} />}
          </div>
          {images.length > 1 && <div className="gallery-thumbnails">
            {images.map((src, index) => (
              <button type="button" key={src} className={selectedIndex === index ? "is-active" : ""} aria-label={`تصویر ${(index + 1).toLocaleString("fa-IR")} محصول`} aria-pressed={selectedIndex === index} onClick={() => slides.show(index)}>
                <ProductVisual product={{ ...product, images: [src] }} />
              </button>
            ))}
          </div>}
        </div>

        <div className="product-purchase">
          <div className="purchase-kicker">
            <span>{product.categoryLabel}</span>
            <span className="sku">کد {product.sku}</span>
          </div>
          <h1>{product.title}</h1>
          {product.subtitle && <p className="product-subtitle">{product.subtitle}</p>}
          {product.reviews > 0 && <div className="product-rating-row">
            <span className="product-rating-stars"><Star size={17} fill="currentColor" /><b>{product.rating.toLocaleString("fa-IR")}</b></span>
            <span>{product.reviews.toLocaleString("fa-IR")} نظر</span>
          </div>}

          <div className="quick-spec-grid">
            {product.pieces > 0 && <div>
              <Puzzle size={21} />
              <span>
                <small>تعداد قطعات</small>
                <strong>{product.pieces.toLocaleString("fa-IR")}</strong>
              </span>
            </div>}
            {product.timeLabel && <div>
              <Clock3 size={21} />
              <span>
                <small>زمان آماده‌سازی</small>
                <strong>{product.timeLabel}</strong>
              </span>
            </div>}
            {product.ageLabel && <div>
              <UsersRound size={21} />
              <span>
                <small>کاربری</small>
                <strong>{product.ageLabel}</strong>
              </span>
            </div>}
            {product.difficulty && <div>
              <Ruler size={21} />
              <span>
                <small>سطح</small>
                <strong>{product.difficulty}</strong>
              </span>
            </div>}
          </div>

          <div className="purchase-box">
            {hasColors && (
              <fieldset id="product-color-choice" className="purchase-colors">
                <legend>رنگ محصول</legend>
                <div>
                  {colors.map((color) => (
                    <label key={color.hex}>
                      <input
                        type="radio"
                        name="purchase-color"
                        value={color.hex}
                        checked={color.hex === selectedHex}
                        disabled={!color.productId}
                        onChange={() => {
                          setSelectedHex(color.hex);
                          slides.show(Math.max(0, images.indexOf(color.image ?? "")));
                          setQuantity(1);
                        }}
                      />
                      <span className="purchase-color-swatch" style={{ backgroundColor: color.hex }} aria-hidden="true" />
                      <span>{color.name}</span>
                      {!color.availableStock && <small>ناموجود</small>}
                    </label>
                  ))}
                </div>
              </fieldset>
            )}
            <div className="purchase-price" aria-live="polite">
              <div>
                {compareAtPrice != null && compareAtPrice > priceToman && (
                  <del>{formatPrice(compareAtPrice)}</del>
                )}
                <strong>{hasColors && !selectedColor ? "قیمت پس از انتخاب رنگ" : formatPrice(priceToman)}</strong>
              </div>
              {discount > 0 && (
                <span>{discount.toLocaleString("fa-IR")}٪ تخفیف</span>
              )}
            </div>
            <div className="stock-state">
              <span>
                <Check size={15} />
              </span>
              <div>
                <strong>{stockLabel}</strong>
                {(!hasColors || selectedColor) && <small>موجودی: {availableStock.toLocaleString("fa-IR")} عدد</small>}
              </div>
            </div>
            <div className="purchase-actions">
              <div className="quantity-control">
                <button
                  type="button"
                  aria-label="افزایش تعداد"
                  disabled={availableStock <= 0 || quantity >= availableStock}
                  onClick={() =>
                    setQuantity((value) => Math.min(value + 1, availableStock))
                  }
                >
                  <Plus size={17} />
                </button>
                <span>{quantity.toLocaleString("fa-IR")}</span>
                <button
                  type="button"
                  aria-label="کاهش تعداد"
                  disabled={availableStock <= 0 || quantity <= 1}
                  onClick={() => setQuantity((value) => Math.max(value - 1, 1))}
                >
                  <Minus size={17} />
                </button>
              </div>
              <button
                className="button button-primary product-add-button"
                type="button"
                onClick={addSelected}
                disabled={availableStock < 1}
              >
                <ShoppingBag size={19} />
                افزودن به سبد
              </button>
              <button
                className={`icon-button purchase-like ${liked ? "is-active" : ""}`}
                type="button"
                aria-label={liked ? "حذف از علاقه‌مندی" : "افزودن به علاقه‌مندی"}
                aria-pressed={liked}
                onClick={() => toggleWishlist(product.id)}
              >
                <Heart size={20} fill={liked ? "currentColor" : "none"} />
              </button>
            </div>

          </div>

        </div>
      </section>

      <div className="mobile-sticky-buy">
        <div>
          <small>قیمت</small>
          <strong>{hasColors && !selectedColor ? "انتخاب رنگ" : formatPrice(priceToman)}</strong>
        </div>
        {hasColors && !selectedColor ? (
          <a className="button button-primary" href="#product-color-choice">انتخاب رنگ</a>
        ) : (
          <button className="button button-primary" type="button" onClick={addSelected} disabled={availableStock <= 0}>
            {availableStock > 0 ? "افزودن به سبد" : "ناموجود"}
          </button>
        )}
      </div>
    </>
  );
}
