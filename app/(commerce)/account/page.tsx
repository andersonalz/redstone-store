import type { Metadata } from "next";
import Link from "next/link";
import {
  ArrowLeft,
  Heart,
  PackageCheck,
  Sparkles,
  UserRound,
} from "lucide-react";
import { requireServerUser } from "@/lib/auth";
import { getAccountOverview } from "@/lib/order-api";
import LogoutButton from "./LogoutButton";

export const metadata: Metadata = {
  title: "حساب کاربری",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

export default async function AccountPage() {
  const user = await requireServerUser("/account");
  const overview = await getAccountOverview();
  const visibleOrders = overview?.recentOrders ?? [];
  const orderCount = overview?.orderCount ?? visibleOrders.length;
  const paidCount =
    overview?.paidCount ??
    visibleOrders.filter((order) => order.paymentStatus === "paid").length;

  return (
    <div className="account-page">
      <header>
        <span className="account-avatar">
          <UserRound size={28} />
        </span>
        <div>
          <span className="eyebrow">حساب کاربری</span>
          <h1>سلام {overview?.fullName || user.fullName}!</h1>
          <p>سفارش‌ها، آدرس‌ها و محصولات ذخیره‌شده شما در این بخش در دسترس هستند.</p>
        </div>
        <LogoutButton />
      </header>
      <div className="account-content">
          <section className="account-welcome">
            <div>
              <span>تجهیزات کارگاه خود را انتخاب کنید</span>
              <h2>دستگاه و قطعات یدکی رداستون</h2>
              <p>قیمت، موجودی و مشخصات دستگاه‌ها و قطعات را در فروشگاه بررسی کنید.</p>
              <Link className="button button-light" href="/shop">
                دیدن پیشنهادها
                <ArrowLeft size={18} />
              </Link>
            </div>
            <Sparkles size={70} />
          </section>
          <div className="account-stat-grid">
            <Link href="/account/orders">
              <PackageCheck size={23} />
              <strong>
                {orderCount.toLocaleString("fa-IR")} سفارش
              </strong>
              <span>
                {paidCount.toLocaleString("fa-IR")} پرداخت تأییدشده
              </span>
            </Link>
            <Link href="/account/wishlist">
              <Heart size={23} />
              <strong>علاقه‌مندی‌ها</strong>
              <span>محصولات ذخیره‌شده روی این دستگاه</span>
            </Link>
            <Link href="/contact">
              <PackageCheck size={23} />
              <strong>پشتیبانی قطعه</strong>
              <span>ثبت درخواست از کارگاه</span>
            </Link>
          </div>
      </div>
    </div>
  );
}
