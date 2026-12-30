import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Gift, Sparkles } from "lucide-react";
import AuthForm from "../auth/AuthForm";
import { getServerUser, safeReturnTo } from "@/lib/auth";

export const metadata: Metadata = {
  title: "ساخت حساب",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

type RegisterPageProps = {
  searchParams: Promise<{ returnTo?: string }>;
};

export default async function RegisterPage({
  searchParams,
}: RegisterPageProps) {
  const returnTo = safeReturnTo((await searchParams).returnTo);
  const user = await getServerUser();
  if (user) redirect(returnTo);

  return (
    <div className="auth-page site-container">
      <section className="auth-panel">
        <div className="auth-heading">
          <span className="auth-symbol">
            <Sparkles size={25} />
          </span>
          <span className="eyebrow">عضویت در رداستون</span>
          <h1>حساب کاربری خود را بسازید</h1>
          <p>در این مرحله ورود با ایمیل و رمز عبور انجام می‌شود.</p>
        </div>
        <AuthForm mode="register" returnTo={returnTo} />
      </section>
      <aside className="auth-aside">
        <span className="eyebrow">یک حساب، فروشگاه رداستون</span>
        <h2>سفارش دستگاه و قطعات خود را پیگیری کنید.</h2>
        <div>
          <span>
            <Gift size={21} />
            ذخیره اطلاعات خریدهای بعدی
          </span>
          <span>
            <Sparkles size={21} />
            دسترسی سریع به سفارش‌ها و پشتیبانی
          </span>
        </div>
      </aside>
    </div>
  );
}
