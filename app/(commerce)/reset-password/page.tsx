import type { Metadata } from "next";
import PasswordResetConfirmForm from "./PasswordResetConfirmForm";

export const metadata: Metadata = { title: "تنظیم رمز جدید", robots: { index: false, follow: false } };

export default async function ResetPasswordPage({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  return (
    <div className="auth-page site-container">
      <section className="auth-panel">
        <div className="auth-heading"><span className="eyebrow">امنیت حساب</span><h1>رمز عبور جدید</h1><p>یک رمز حداقل هشت‌کاراکتری شامل حرف و عدد انتخاب کنید.</p></div>
        <PasswordResetConfirmForm token={(await searchParams).token ?? ""} />
      </section>
    </div>
  );
}
