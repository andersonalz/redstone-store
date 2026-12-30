import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, UserRound } from "lucide-react";
import { requireServerUser } from "@/lib/auth";
import { getAccountOverview } from "@/lib/order-api";
import ProfileForm from "./ProfileForm";

export const metadata: Metadata = { title: "پروفایل من", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

export default async function ProfilePage() {
  const user = await requireServerUser("/account/profile");
  const overview = await getAccountOverview();
  return (
    <div className="wishlist-page">
      <Link className="admin-back-link" href="/account"><ArrowLeft size={18} /> بازگشت به حساب کاربری</Link>
      <span className="eyebrow">حساب کاربری</span>
      <h1>پروفایل من</h1>
      <div className="account-profile-card">
        <span className="account-avatar"><UserRound size={28} /></span>
        <div><h2>{overview?.fullName ?? user.fullName}</h2><p>اطلاعات تماس خود را برای پیگیری سفارش‌ها به‌روز نگه دارید.</p></div>
      </div>
      <ProfileForm
        initialFullName={overview?.fullName ?? user.fullName}
        email={overview?.email ?? user.email}
        initialPhone={overview?.phone ?? user.phone ?? ""}
      />
    </div>
  );
}
