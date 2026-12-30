"use client";

import Link from "next/link";
import {
  ArrowLeft,
  Minus,
  PackageCheck,
  Plus,
  ShieldCheck,
  ShoppingBag,
  Trash2,
  Truck,
} from "lucide-react";
import { ProductVisual } from "../components";
import { formatPrice } from "@/lib/catalog";
import { useStore } from "../store-context";
import { useEffect } from "react";

export default function CartClient() {
  const {
    cart,
    cartCount,
    cartTotal,
    cartCanCheckout,
    cartSyncError,
    hydrated,
    changeQuantity,
    removeFromCart,
    refreshCart,
  } = useStore();

  useEffect(() => {
    void refreshCart();
  }, [refreshCart]);

  if (!hydrated) {
    return (
      <div className="empty-cart-page site-container" aria-live="polite">
        <span>
          <ShoppingBag size={38} />
        </span>
        <h1>در حال آماده‌سازی سبد خرید</h1>
        <p>اطلاعات سبد شما در حال بازیابی است.</p>
      </div>
    );
  }

  if (!cart.length) {
    return (
      <div className="empty-cart-page site-container">
        <span>
          <ShoppingBag size={38} />
        </span>
        <h1>سبد خریدت هنوز خالی است</h1>
        <p>یک مدل مناسب شروع انتخاب کن و اولین محصول رداستون را به خانه ببر.</p>
        <Link className="button button-primary button-large" href="/shop">
          دیدن محصول‌ها
          <ArrowLeft size={19} />
        </Link>
      </div>
    );
  }

  return (
    <div className="cart-page site-container">
      <header className="cart-page-header">
        <div>
          <span className="eyebrow">تکمیل خرید</span>
          <h1>سبد خرید</h1>
        </div>
        <span>{cartCount.toLocaleString("fa-IR")} کالا در سبد</span>
      </header>

      <div className="cart-page-grid">
        <div className="cart-items-card">
          {cartSyncError ? (
            <div className="cart-sync-error" role="alert">
              <span>{cartSyncError}</span>
              <button type="button" onClick={() => void refreshCart()}>
                تلاش دوباره
              </button>
            </div>
          ) : null}
          {cart.map((line) => {
            const product = line.product;
            if (!product) {
              const syncFailed = line.issues.includes("sync_error");
              return <article className="cart-page-line" key={line.productId}>
                <div className="cart-line-main"><div><h2>{syncFailed ? "اطلاعات این محصول دریافت نشد" : "این محصول دیگر در فروشگاه موجود نیست"}</h2><span>{syncFailed ? "برای تشخیص وضعیت محصول دوباره همگام‌سازی کنید." : "برای ادامه خرید، آن را از سبد حذف کن."}</span></div></div>
                {!syncFailed ? <button type="button" className="cart-line-delete" aria-label="حذف محصول حذف‌شده" onClick={() => removeFromCart(line.productId)}><Trash2 size={18} /></button> : null}
              </article>;
            }
            const unpublished = line.issues.includes("unpublished");
            const outOfStock = line.issues.includes("out_of_stock");
            const colorRequired = line.issues.includes("color_required");
            const quantityExceedsStock = line.issues.includes(
              "quantity_exceeds_stock",
            );
            const priceChanged = line.issues.includes("price_changed");
            const unavailable = unpublished || outOfStock || colorRequired;
            return <article className="cart-page-line" key={line.productId}>
              <Link href={`/shop/${product.slug}`}><ProductVisual product={product} /></Link>
              <div className="cart-line-main">
                <div>
                  <Link href={`/shop/${product.slug}`}><h2>{product.title}</h2></Link>
                  <span>
                    {unpublished
                      ? "فروش این محصول متوقف شده است"
                      : colorRequired
                        ? <Link href={`/shop/${product.slug}#product-color-choice`}>این مدل را با انتخاب رنگ دوباره به سبد اضافه کنید.</Link>
                      : outOfStock
                        ? "این محصول ناموجود شده است"
                        : `${product.difficulty} • ${product.pieces.toLocaleString("fa-IR")} قطعه`}
                  </span>
                  {quantityExceedsStock ? (
                    <span className="cart-line-warning">
                      فقط {product.availableStock.toLocaleString("fa-IR")} عدد
                      موجود است؛ تعداد را کاهش دهید.
                    </span>
                  ) : null}
                  {priceChanged ? (
                    <span className="cart-line-price-change">
                      قیمت از{" "}
                      {formatPrice(line.previousPriceToman ?? product.priceToman)}{" "}
                      به {formatPrice(product.priceToman)} تغییر کرده است.
                    </span>
                  ) : null}
                </div>
                <div className="cart-line-bottom">
                  <div className="quantity-control">
                    <button type="button" disabled={unavailable || line.quantity >= product.availableStock} aria-label={`افزایش تعداد ${product.title}`} onClick={() => changeQuantity(product.id, line.quantity + 1)}><Plus size={16} /></button>
                    <span>{line.quantity.toLocaleString("fa-IR")}</span>
                    <button type="button" disabled={unavailable} aria-label={`کاهش تعداد ${product.title}`} onClick={() => line.quantity === 1 ? removeFromCart(product.id) : changeQuantity(product.id, line.quantity - 1)}><Minus size={16} /></button>
                  </div>
                  <strong>
                    {unavailable ? (
                      "غیرقابل خرید"
                    ) : (
                      <>
                        {priceChanged && line.previousPriceToman !== undefined ? (
                          <del>
                            {formatPrice(
                              line.previousPriceToman * line.quantity,
                            )}
                          </del>
                        ) : null}
                        {formatPrice(product.priceToman * line.quantity)}
                      </>
                    )}
                  </strong>
                </div>
              </div>
              <button type="button" className="cart-line-delete" aria-label={`حذف ${product.title}`} onClick={() => removeFromCart(product.id)}><Trash2 size={18} /></button>
            </article>;
          })}
          <Link className="continue-shopping" href="/shop">
            ادامه خرید
            <ArrowLeft size={16} />
          </Link>
        </div>

        <aside className="order-summary-card">
          <h2>خلاصه سفارش</h2>
          <label className="coupon-field">
            <span>کد تخفیف داری؟</span>
            <div>
              <input placeholder="مثلاً ARVICO10" />
              <button type="button">اعمال</button>
            </div>
          </label>
          <dl>
            <div>
              <dt>مبلغ کالاها</dt>
              <dd>{formatPrice(cartTotal)}</dd>
            </div>
            <div>
              <dt>هزینه ارسال</dt>
              <dd>محاسبه در Checkout</dd>
            </div>
            <div className="order-total">
              <dt>مبلغ قابل پرداخت</dt>
              <dd>پس از انتخاب روش ارسال</dd>
            </div>
          </dl>
          <div className="summary-shipping-progress">
            <span>
              هزینه و زمان ارسال از Backend فروشگاه دریافت می‌شود.
            </span>
          </div>
          {!cartCanCheckout || Boolean(cartSyncError) ? (
            <button className="button button-primary button-large button-block" type="button" disabled>
              ابتدا مشکلات سبد را برطرف کن
            </button>
          ) : (
            <Link className="button button-primary button-large button-block" href="/checkout">
              ادامه و ثبت سفارش
              <ArrowLeft size={19} />
            </Link>
          )}
          <div className="summary-promises">
            <span>
              <Truck size={17} />
              ارسال مطمئن از کارگاه
            </span>
            <span>
              <ShieldCheck size={17} />
              پرداخت امن
            </span>
            <span>
              <PackageCheck size={17} />
              ضمانت قطعات
            </span>
          </div>
        </aside>
      </div>
    </div>
  );
}
