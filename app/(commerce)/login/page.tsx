import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { LockKeyhole, PackageCheck, ShieldCheck } from "lucide-react";
import AuthForm from "../auth/AuthForm";
import { getServerUser, safeReturnTo } from "@/lib/auth";

export const metadata: Metadata = {
  title: "ورود",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

type LoginPageProps = {
  searchParams: Promise<{ returnTo?: string }>;
};

export default async function LoginPage({ searchParams }: LoginPageProps) {
  const returnTo = safeReturnTo((await searchParams).returnTo);
  const user = await getServerUser();
  if (user) redirect(user.role === "admin" ? "/admin" : returnTo);

  return (
    <div className="auth-page site-container">
      <section className="auth-panel">
        <div className="auth-heading">
          <span className="auth-symbol">
            <LockKeyhole size={25} />
          </span>
          <span className="eyebrow">حساب رداستون</span>
          <h1>خوش آمدی</h1>
          <p>برای ادامه خرید و دیدن سفارش‌ها وارد حسابت شو.</p>
        </div>
        <AuthForm mode="login" returnTo={returnTo} />
      </section>
      <aside className="auth-aside">
        <span className="eyebrow">فروشگاه رداستون</span>
        <h2>سفارش‌هایت همیشه جلوی چشم تو هستند.</h2>
        <div>
          <span>
            <PackageCheck size={21} />
            پیگیری وضعیت آماده‌سازی و ارسال
          </span>
          <span>
            <ShieldCheck size={21} />
            ورود امن با نشست رمزگذاری‌شده
          </span>
        </div>
      </aside>
    </div>
  );
}
