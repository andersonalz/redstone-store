"use client";

import Link from "next/link";
import { ArrowLeft, Heart } from "lucide-react";
import { ProductCard } from "../../components";
import { getPublishedProductsClient } from "@/lib/catalog";
import { useEffect, useState } from "react";
import type { Product } from "@/lib/catalog";
import { useStore } from "../../store-context";

export default function WishlistClient() {
  const { wishlist } = useStore();
  const [products, setProducts] = useState<Product[]>([]);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    void getPublishedProductsClient()
      .then((rows) => { if (active) setProducts(rows); })
      .catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, []);
  const saved = products.filter((product) => wishlist.includes(product.id));

  return (
    <div className="wishlist-page">
      <span className="eyebrow">برای بعد نگه داشته‌ای</span>
      <h1>علاقه‌مندی‌ها</h1>
      {failed ? (
        <div className="server-data-unavailable" role="status">
          <span aria-hidden="true"><Heart size={26} /></span>
          <div><strong>اطلاعات از سرور دریافت نشد</strong></div>
        </div>
      ) : saved.length ? (
        <div className="product-grid">
          {saved.map((product) => (
            <ProductCard product={product} key={product.id} />
          ))}
        </div>
      ) : (
        <div className="wishlist-empty">
          <span>
            <Heart size={31} />
          </span>
          <h2>هنوز مدلی اینجا نیست</h2>
          <p>قلب کنار هر محصول را بزن تا برای مقایسه یا خرید بعدی نگهش داری.</p>
          <Link className="button button-primary" href="/shop">
            دیدن محصولات
            <ArrowLeft size={18} />
          </Link>
        </div>
      )}
    </div>
  );
}
