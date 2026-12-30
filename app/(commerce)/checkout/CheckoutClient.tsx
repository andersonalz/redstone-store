"use client";

import {
  Check,
  ChevronDown,
  CircleDollarSign,
  CreditCard,
  MapPin,
  PackageCheck,
  ShieldCheck,
  Truck,
  UserRound,
} from "lucide-react";
import Link from "next/link";
import {
  FormEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { ApiError } from "@/lib/api-client";
import {
  createCheckout,
  getCheckoutQuote,
  getCheckoutSnapshot,
  getShippingMethods,
  type CheckoutQuoteInput,
  type CheckoutResponse,
} from "@/lib/checkout-api";
import {
  checkoutErrorMessage,
  currentQuoteFromError,
  extractCheckoutOrderId,
  quotesEqual,
  releaseCheckoutSubmission,
  tryAcquireCheckoutSubmission,
  type CheckoutQuote,
  type ShippingMethod,
} from "@/lib/checkout-flow";
import {
  getPaymentConfig,
  startOrderPayment,
  submitPaymentRedirect,
  type PaymentGateway,
  type PaymentProvider,
} from "@/lib/payment-api";
import { formatPrice } from "@/lib/catalog";
import { ProductVisual } from "../components";
import { useStore } from "../store-context";
import { isCartLinePurchasable } from "@/lib/cart-hydration";
import {
  loadOrCreateCheckoutSession,
  rememberCheckoutOrder,
  type CheckoutSession,
} from "@/lib/checkout-session";
import LockedCheckoutOrder from "./LockedCheckoutOrder";

function formText(form: FormData, name: string): string {
  return String(form.get(name) ?? "").trim();
}

function latinDigits(value: string): string {
  return value
    .replace(/[۰-۹]/g, (digit) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(digit)))
    .replace(/[٠-٩]/g, (digit) => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)));
}

export default function CheckoutClient({ userId }: { userId: string }) {
  const { cart, cartCanCheckout, cartSyncError, hydrated } = useStore();
  const [shippingMethods, setShippingMethods] = useState<ShippingMethod[]>([]);
  const [shippingMethod, setShippingMethod] = useState<
    ShippingMethod["id"] | ""
  >("");
  const [gateways, setGateways] = useState<PaymentGateway[]>([]);
  const [selectedGateway, setSelectedGateway] = useState<PaymentProvider | "">("");
  const [settingsLoading, setSettingsLoading] = useState(true);
  const [settingsError, setSettingsError] = useState("");
  const [quote, setQuote] = useState<CheckoutQuote | null>(null);
  const [quoteLoading, setQuoteLoading] = useState(false);
  const [quoteError, setQuoteError] = useState("");
  const [priceNotice, setPriceNotice] = useState("");
  const [couponInput, setCouponInput] = useState("");
  const [couponCode, setCouponCode] = useState("");
  const [couponMessage, setCouponMessage] = useState("");
  const [pending, setPending] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const [orderLocked, setOrderLocked] = useState(false);
  const [sessionLoading, setSessionLoading] = useState(true);
  const [lockedSnapshot, setLockedSnapshot] = useState<CheckoutResponse | null>(null);
  const [checkoutSession, setCheckoutSession] = useState<CheckoutSession | null>(null);
  const [lockedLoadError, setLockedLoadError] = useState("");
  const submittingRef = useRef(false);
  const checkoutSessionRef = useRef<CheckoutSession | null>(null);

  const validCart = useMemo(
    () => cart.filter(isCartLinePurchasable),
    [cart],
  );
  const hasCartIssues = !cartCanCheckout;
  const quoteInput = useMemo<CheckoutQuoteInput | null>(
    () =>
      validCart.length && shippingMethod
        ? {
            items: validCart.map((line) => ({
              productId: line.productId,
              quantity: line.quantity,
            })),
            shippingMethod,
            ...(couponCode ? { couponCode } : {}),
          }
        : null,
    [couponCode, shippingMethod, validCart],
  );
  const quoteFingerprint = quoteInput ? JSON.stringify(quoteInput) : "";
  const gatewayAvailable = gateways.some((gateway) => gateway.id === selectedGateway && gateway.enabled);

  const getCheckoutSession = useCallback((): CheckoutSession => {
    if (!checkoutSessionRef.current) {
      checkoutSessionRef.current = loadOrCreateCheckoutSession(
        window.sessionStorage,
        userId,
        () => crypto.randomUUID(),
      );
    }
    return checkoutSessionRef.current;
  }, [userId]);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    const session = getCheckoutSession();
    setCheckoutSession(session);
    setOrderLocked(session.orderCreated);
    if (session.quote) setQuote(session.quote);
    if (!session.orderCreated || !session.orderNumber) {
      setSessionLoading(false);
      return () => controller.abort();
    }
    void getCheckoutSnapshot(session.orderNumber, controller.signal)
      .then((snapshot) => {
        if (!active) return;
        if (snapshot.orderId !== session.orderId || snapshot.checkoutRequestHash !== session.checkoutRequestHash) {
          throw new Error("CHECKOUT_SESSION_SNAPSHOT_MISMATCH");
        }
        setLockedSnapshot(snapshot);
        setLockedLoadError("");
      })
      .catch((error) => {
        if (!active || controller.signal.aborted) return;
        if (error instanceof ApiError && error.status === 401) {
          window.location.assign("/login?returnTo=%2Fcheckout");
          return;
        }
        setLockedLoadError(
          "Snapshot سفارش از Backend دریافت نشد. برای جلوگیری از نمایش اطلاعات اشتباه، پرداخت از روی سبد جاری ادامه داده نمی‌شود.",
        );
      })
      .finally(() => {
        if (active) setSessionLoading(false);
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [getCheckoutSession]);

  useEffect(() => {
    let active = true;
    void Promise.allSettled([getPaymentConfig(), getShippingMethods()]).then(
      ([paymentResult, shippingResult]) => {
        if (!active) return;

        if (paymentResult.status === "fulfilled") {
          const available = paymentResult.value.gateways;
          setGateways(available);
          setSelectedGateway((current) => available.some((gateway) => gateway.id === current && gateway.enabled)
            ? current : available.find((gateway) => gateway.enabled && gateway.id === paymentResult.value.defaultGateway)?.id
              ?? available.find((gateway) => gateway.enabled)?.id ?? "");
        }

        if (shippingResult.status === "fulfilled") {
          const methods = shippingResult.value;
          setShippingMethods(methods);
          setShippingMethod((current) => {
            if (methods.some((method) => method.id === current)) return current;
            return methods.find((method) => method.isDefault)?.id ?? methods[0]?.id ?? "";
          });
        }

        if (
          paymentResult.status === "rejected" ||
          shippingResult.status === "rejected"
        ) {
          setSettingsError(
            "تنظیمات ارسال یا پرداخت از فروشگاه دریافت نشد. دوباره تلاش کنید.",
          );
        } else if (
          !paymentResult.value.gateways.some(
            (gateway) => gateway.id === "sep" && gateway.enabled,
          )
        ) {
          setSettingsError("درگاه SEP در حال حاضر در دسترس نیست.");
        } else {
          setSettingsError("");
        }
        setSettingsLoading(false);
      },
    );
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!hydrated || !quoteInput || hasCartIssues || orderLocked) return;

    let active = true;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setQuoteLoading(true);
      try {
        const nextQuote = await getCheckoutQuote(
          quoteInput,
          controller.signal,
        );
        if (!active) return;
        setQuote(nextQuote);
        setQuoteError("");
        if (couponCode) {
          setCouponMessage("کد تخفیف با موفقیت در مبلغ نهایی اعمال شد.");
        }
      } catch (error) {
        if (!active || controller.signal.aborted) return;
        setQuote(null);
        const message = checkoutErrorMessage(error);
        setQuoteError(message);
        if (couponCode) setCouponMessage(message);
      } finally {
        if (active) setQuoteLoading(false);
      }
    }, 200);

    return () => {
      active = false;
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [
    couponCode,
    hasCartIssues,
    hydrated,
    orderLocked,
    quoteFingerprint,
    quoteInput,
  ]);

  const applyCoupon = () => {
    if (orderLocked) return;
    const normalized = couponInput.trim().toUpperCase();
    setCouponCode(normalized);
    setCouponMessage(
      normalized ? "در حال بررسی کد تخفیف…" : "کد تخفیف حذف شد.",
    );
    setPriceNotice("");
  };

  const submitOrder = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!tryAcquireCheckoutSubmission(submittingRef)) return;
    const session = getCheckoutSession();
    const wasOrderCreated = session.orderCreated;
    if (!wasOrderCreated && (hasCartIssues || !quote || !quoteInput)) {
      releaseCheckoutSubmission(submittingRef);
      setSubmitError(
        "سبد را به‌روز کنید؛ مبلغ نهایی باید توسط فروشگاه تأیید شود.",
      );
      return;
    }
    if (!gatewayAvailable) {
      releaseCheckoutSubmission(submittingRef);
      setSubmitError("درگاه پرداخت در دسترس نیست. کمی بعد دوباره تلاش کنید.");
      return;
    }

    setPending(true);
    setSubmitError("");
    setPriceNotice("");
    let handingOffToBank = false;
    const form = new FormData(event.currentTarget);

    try {
      if (wasOrderCreated) {
        setSubmitError(
          "Order قبلاً ساخته شده است. برای ادامه، Snapshot قفل‌شده را از Backend بازیابی کنید.",
        );
        return;
      }
      if (!quote || !quoteInput) {
        setSubmitError("مبلغ سفارش را دوباره از فروشگاه دریافت کنید.");
        return;
      }

      let acceptedQuote = quote;
      if (!wasOrderCreated) {
        const freshQuote = await getCheckoutQuote(quoteInput);
        if (!quotesEqual(quote, freshQuote)) {
          setQuote(freshQuote);
          setPriceNotice(
            "قیمت تغییر کرده است. مبلغ جدید را بررسی و دوباره تأیید کنید.",
          );
          return;
        }
        acceptedQuote = freshQuote;
        setQuote(freshQuote);
      }
      if (!acceptedQuote?.quoteId || !acceptedQuote.quoteHash) {
        setSubmitError(
          "قیمت معتبر فروشگاه در دسترس نیست. مبلغ را دوباره دریافت کنید.",
        );
        return;
      }

      const checkout = await createCheckout({
        ...quoteInput,
        acceptedQuoteId: acceptedQuote.quoteId,
        acceptedQuoteHash: acceptedQuote.quoteHash,
        recipient: {
          firstName: formText(form, "firstName"),
          lastName: formText(form, "lastName"),
          phone: latinDigits(formText(form, "phone")),
          ...(formText(form, "email")
            ? { email: formText(form, "email") }
            : {}),
        },
        address: {
          province: formText(form, "province"),
          city: formText(form, "city"),
          address: formText(form, "address"),
          postalCode: latinDigits(formText(form, "postalCode")),
          ...(formText(form, "unit") ? { unit: formText(form, "unit") } : {}),
        },
        paymentProvider: selectedGateway as PaymentProvider,
        idempotencyKey: session.idempotencyKey,
      });

      const orderId = extractCheckoutOrderId(checkout);
      const rememberedSession = rememberCheckoutOrder(
        window.sessionStorage,
        session,
        checkout,
        acceptedQuote,
      );
      checkoutSessionRef.current = rememberedSession;
      setCheckoutSession(rememberedSession);
      setOrderLocked(true);
      setLockedSnapshot(checkout);
      setLockedLoadError("");

      const payment = await startOrderPayment(orderId);
      submitPaymentRedirect(payment.redirect);
      handingOffToBank = true;
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        window.location.assign("/login?returnTo=%2Fcheckout");
        handingOffToBank = true;
        return;
      }
      const currentQuote = currentQuoteFromError(error);
      if (currentQuote) {
        setQuote(currentQuote);
        setPriceNotice(
          "شرایط سفارش تغییر کرده است. مبلغ جدید را بررسی و دوباره تأیید کنید.",
        );
      }
      setSubmitError(checkoutErrorMessage(error));
    } finally {
      if (!handingOffToBank) {
        releaseCheckoutSubmission(submittingRef);
        setPending(false);
      }
    }
  };

  if (sessionLoading || !hydrated) {
    return (
      <div className="checkout-empty site-container" aria-live="polite">
        <PackageCheck size={42} />
        <h1>در حال آماده‌سازی سبد خرید</h1>
        <p>اطلاعات سفارش شما در حال بازیابی است.</p>
      </div>
    );
  }

  if (lockedSnapshot && checkoutSession) {
    return (
      <LockedCheckoutOrder
        session={checkoutSession}
        snapshot={lockedSnapshot}
      />
    );
  }

  if (orderLocked && lockedLoadError) {
    return (
      <div className="checkout-empty site-container" role="alert">
        <PackageCheck size={42} />
        <h1>نمایش سفارش قفل‌شده ممکن نیست</h1>
        <p>{lockedLoadError}</p>
        <Link className="button button-primary" href="/account/orders">
          مشاهده سفارش‌های من
        </Link>
      </div>
    );
  }

  if (cartSyncError) {
    return (
      <div className="checkout-empty site-container" role="alert">
        <PackageCheck size={42} />
        <h1>سبد خرید هنوز با فروشگاه همگام نشده است</h1>
        <p>{cartSyncError}</p>
        <Link className="button button-primary" href="/cart">
          بازگشت به سبد و تلاش دوباره
        </Link>
      </div>
    );
  }

  if (!cart.length || !validCart.length) {
    return (
      <div className="checkout-empty site-container">
        <PackageCheck size={42} />
        <h1>برای ثبت سفارش، اول یک مدل انتخاب کنید</h1>
        <p>سبد شما خالی است و هنوز سفارشی برای ادامه وجود ندارد.</p>
        <Link className="button button-primary" href="/shop">
          رفتن به محصولات
        </Link>
      </div>
    );
  }

  return (
    <form className="checkout-page" onSubmit={submitOrder}>
      <div className="checkout-heading site-container">
        <span className="eyebrow">تکمیل خرید</span>
        <h1>اطلاعات ارسال و پرداخت</h1>
        <div className="checkout-steps" aria-label="مراحل ثبت سفارش">
          <span className="is-active">
            <b>۱</b>
            اطلاعات و آدرس
          </span>
          <i />
          <span className="is-active">
            <b>۲</b>
            ارسال
          </span>
          <i />
          <span>
            <b>۳</b>
            پرداخت
          </span>
          <i />
          <span><b>۴</b>پیگیری سفارش</span>
        </div>
      </div>

      <div className="site-container checkout-grid">
        <div className="checkout-sections">
          <section className="checkout-card">
            <header>
              <span>
                <UserRound size={20} />
              </span>
              <div>
                <h2>اطلاعات گیرنده</h2>
                <p>اطلاعات کسی که سفارش را تحویل می‌گیرد.</p>
              </div>
            </header>
            <div className="form-grid">
              <label>
                <span>نام</span>
                <input name="firstName" required placeholder="مثلاً پویا" />
              </label>
              <label>
                <span>نام خانوادگی</span>
                <input name="lastName" required placeholder="نام خانوادگی" />
              </label>
              <label>
                <span>شماره موبایل</span>
                <input
                  name="phone"
                  required
                  inputMode="tel"
                  placeholder="۰۹۱۲۱۲۳۴۵۶۷"
                  pattern="[۰-۹0-9]{11}"
                />
              </label>
              <label>
                <span>
                  ایمیل <small>اختیاری</small>
                </span>
                <input
                  name="email"
                  type="email"
                  placeholder="name@example.com"
                  dir="ltr"
                />
              </label>
            </div>
          </section>

          <section className="checkout-card">
            <header>
              <span>
                <MapPin size={20} />
              </span>
              <div>
                <h2>آدرس تحویل</h2>
                <p>سفارش به این نشانی ارسال می‌شود.</p>
              </div>
            </header>
            <div className="form-grid">
              <label>
                <span>استان</span>
                <span className="select-wrap">
                  <select name="province" required defaultValue="">
                    <option value="" disabled>
                      انتخاب استان
                    </option>
                    <option>تهران</option>
                    <option>البرز</option>
                    <option>اصفهان</option>
                    <option>فارس</option>
                    <option>آذربایجان شرقی</option>
                  </select>
                  <ChevronDown size={16} />
                </span>
              </label>
              <label>
                <span>شهر</span>
                <input name="city" required placeholder="نام شهر" />
              </label>
              <label className="form-wide">
                <span>آدرس کامل</span>
                <textarea
                  name="address"
                  required
                  rows={3}
                  placeholder="خیابان، کوچه، پلاک و نشانه‌های نزدیک"
                />
              </label>
              <label>
                <span>کد پستی</span>
                <input
                  name="postalCode"
                  required
                  inputMode="numeric"
                  pattern="[۰-۹0-9]{10}"
                  placeholder="کد پستی ۱۰ رقمی"
                />
              </label>
              <label>
                <span>پلاک و واحد</span>
                <input name="unit" placeholder="پلاک ۲۴، واحد ۳" />
              </label>
            </div>
          </section>

          <section className="checkout-card">
            <header>
              <span>
                <Truck size={20} />
              </span>
              <div>
                <h2>روش ارسال</h2>
                <p>گزینه‌ها و هزینه‌ها از تنظیمات فروشگاه دریافت می‌شوند.</p>
              </div>
            </header>
            <div className="shipping-options">
              {shippingMethods.map((method) => {
                const selected = shippingMethod === method.id;
                const shownPrice =
                  selected && quote
                    ? quote.shippingToman
                    : method.priceToman;
                return (
                  <label
                    key={method.id}
                    className={selected ? "is-selected" : ""}
                  >
                    <input
                      type="radio"
                      name="shipping"
                      value={method.id}
                      checked={selected}
                      disabled={orderLocked}
                      onChange={(event) => {
                        const method = event.target.value;
                        if (method === "post" || method === "tipax") {
                          setShippingMethod(method);
                        }
                        setPriceNotice("");
                      }}
                    />
                    <span className="radio-mark">
                      {selected && <Check size={13} />}
                    </span>
                    <span className="shipping-option-icon">
                      <Truck size={20} />
                    </span>
                    <span>
                      <strong>{method.label}</strong>
                      <small>
                        {method.description || "زمان تحویل در سفارش ثبت می‌شود"}
                      </small>
                    </span>
                    <b>
                      {shownPrice === null
                        ? "محاسبه در Quote"
                        : shownPrice === 0
                          ? "رایگان"
                          : formatPrice(shownPrice)}
                    </b>
                  </label>
                );
              })}
              {!settingsLoading && shippingMethods.length === 0 && (
                <p className="form-error">
                  روش ارسال فعالی از Backend دریافت نشد.
                </p>
              )}
            </div>
          </section>

          <section className="checkout-card">
            <header>
              <span>
                <CreditCard size={20} />
              </span>
              <div>
                <h2>روش پرداخت</h2>
                <p>درگاه پرداخت مورد نظر خود را انتخاب کنید.</p>
              </div>
            </header>
            <div className="payment-options">
              {gateways.map((gateway) => <label key={gateway.id}
                className={`${selectedGateway === gateway.id ? "is-selected" : ""} ${gateway.enabled ? "" : "is-disabled"}`}
              >
                <input
                  type="radio"
                  name="payment"
                  value={gateway.id}
                  checked={selectedGateway === gateway.id}
                  onChange={() => setSelectedGateway(gateway.id)}
                  disabled={!gateway.enabled}
                />
                <span className="radio-mark">
                  {selectedGateway === gateway.id && <Check size={13} />}
                </span>
                <CircleDollarSign size={23} />
                <span>
                  <strong>{gateway.label}</strong>
                  <small>
                    {gateway.enabled
                      ? `پرداخت امن با کارت‌های عضو شتاب${
                          gateway.environment === "sandbox"
                            ? " — محیط آزمایشی"
                            : ""
                        }`
                      : "درگاه در حال حاضر فعال نیست"}
                  </small>
                </span>
              </label>)}
              {!settingsLoading && gateways.length === 0 && <p className="form-error">درگاه پرداخت فعالی در دسترس نیست.</p>}
            </div>
          </section>
        </div>

        <aside className="checkout-summary">
          <h2>سفارش شما</h2>
          <div className="checkout-products">
            {validCart.map((line) => {
              const product = line.product!;
              return (
                <article key={line.productId}>
                  <ProductVisual product={product} />
                  <div>
                    <strong>{product.title}</strong>
                    <span>تعداد {line.quantity.toLocaleString("fa-IR")}</span>
                  </div>
                  <b>
                    {quote
                      ? "قیمت نهایی در پایین"
                      : formatPrice(product.priceToman * line.quantity)}
                  </b>
                </article>
              );
            })}
          </div>
          <div className="coupon-box">
            <label htmlFor="coupon-code">کد تخفیف</label>
            <div>
              <input
                id="coupon-code"
                value={couponInput}
                disabled={orderLocked}
                onChange={(event) => setCouponInput(event.target.value)}
                placeholder="مثلاً ARVICO10"
                dir="ltr"
              />
              <button
                type="button"
                disabled={orderLocked}
                onClick={applyCoupon}
              >
                {couponCode ? "به‌روزرسانی" : "اعمال"}
              </button>
            </div>
            {couponMessage && (
              <small
                className={
                  couponCode && quote && !quoteError ? "is-valid" : "is-invalid"
                }
              >
                {couponMessage}
              </small>
            )}
          </div>
          <dl>
            <div>
              <dt>جمع کالاها</dt>
              <dd>
                {quote
                  ? formatPrice(quote.subtotalToman)
                  : quoteLoading
                    ? "در حال محاسبه"
                    : "—"}
              </dd>
            </div>
            <div>
              <dt>ارسال</dt>
              <dd>
                {quote
                  ? quote.shippingToman === 0
                    ? "رایگان"
                    : formatPrice(quote.shippingToman)
                  : quoteLoading
                    ? "در حال محاسبه"
                    : "—"}
              </dd>
            </div>
            {quote && quote.discountToman > 0 && (
              <div className="discount-row">
                <dt>تخفیف {couponCode || "سفارش"}</dt>
                <dd>− {formatPrice(quote.discountToman)}</dd>
              </div>
            )}
            <div className="order-total">
              <dt>مبلغ نهایی Backend</dt>
              <dd>
                {quote
                  ? formatPrice(quote.totalToman)
                  : quoteLoading
                    ? "در حال محاسبه"
                    : "—"}
              </dd>
            </div>
          </dl>
          {orderLocked && (
            <p className="secure-note">
              سفارش ثبت شده و تلاش مجدد پرداخت روی همان سفارش انجام می‌شود.
            </p>
          )}
          {hasCartIssues && (
            <p className="form-error checkout-submit-error">
              یک یا چند محصول ناموجود یا حذف شده است. ابتدا سبد را اصلاح کنید.
            </p>
          )}
          {settingsError && (
            <p className="form-error checkout-submit-error">{settingsError}</p>
          )}
          {quoteError && (
            <p className="form-error checkout-submit-error">{quoteError}</p>
          )}
          {priceNotice && (
            <p className="form-error checkout-submit-error" role="status">
              {priceNotice}
            </p>
          )}
          <label className="checkout-terms">
            <input type="checkbox" required />
            <span>
              قوانین خرید و شرایط بازگشت کالا را خوانده‌ام و می‌پذیرم.
            </span>
          </label>
          {submitError && (
            <p className="form-error checkout-submit-error" role="alert">
              {submitError}
            </p>
          )}
          <button
            className="button button-primary button-large button-block"
            type="submit"
            disabled={
              pending ||
              settingsLoading ||
              (!orderLocked &&
                (hasCartIssues ||
                  !quote ||
                  quoteLoading ||
                  !shippingMethod)) ||
              !gatewayAvailable
            }
          >
            {pending ? "در حال اتصال امن به درگاه…" : "ادامه به درگاه پرداخت"}
            <ShieldCheck size={19} />
          </button>
          <div className="secure-note">
            <ShieldCheck size={17} />
            مبلغ پرداخت فقط از Quote تأییدشده Backend گرفته می‌شود.
          </div>
        </aside>
      </div>
    </form>
  );
}
