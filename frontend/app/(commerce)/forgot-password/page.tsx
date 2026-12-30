import type { Metadata } from "next";
import { LockKeyhole } from "lucide-react";
import PasswordResetRequestForm from "./PasswordResetRequestForm";

export const metadata: Metadata = { title: "بازیابی رمز عبور", robots: { index: false, follow: false } };

export default function ForgotPasswordPage() {
  return (
    <div className="auth-page site-container">
      <section className="auth-panel">
        <div className="auth-heading">
          <span className="auth-symbol"><LockKeyhole size={25} /></span>
          <span className="eyebrow">امنیت حساب</span>
          <h1>بازیابی رمز عبور</h1>
          <p>ایمیل حساب را وارد کنید تا لینک بازیابی برایتان ارسال شود.</p>
        </div>
        <PasswordResetRequestForm />
      </section>
    </div>
  );
}
