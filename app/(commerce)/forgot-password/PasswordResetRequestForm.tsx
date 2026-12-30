"use client";

import Link from "next/link";
import { FormEvent, useState } from "react";
import { requestPasswordReset } from "@/lib/auth-api";

export default function PasswordResetRequestForm() {
  const [pending, setPending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");
  const [devToken, setDevToken] = useState("");

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setPending(true);
    setError("");
    try {
      const form = new FormData(event.currentTarget);
      const result = await requestPasswordReset(String(form.get("email") ?? ""));
      setDevToken(result.devResetToken ?? "");
      setSent(true);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "ارسال لینک انجام نشد.");
    } finally {
      setPending(false);
    }
  };

  if (sent) return (
    <div className="contact-form-success">
      <h2>درخواست ثبت شد</h2>
      <p>اگر این ایمیل در فروشگاه ثبت شده باشد، لینک بازیابی برای آن ارسال می‌شود.</p>
      {devToken && <Link className="button button-primary" href={`/reset-password?token=${encodeURIComponent(devToken)}`}>ادامه بازیابی در محیط توسعه</Link>}
    </div>
  );

  return (
    <form className="auth-form" onSubmit={submit}>
      <label><span>ایمیل حساب</span><span className="auth-input"><input name="email" type="email" required autoComplete="email" dir="ltr" /></span></label>
      {error && <p className="form-error" role="alert">{error}</p>}
      <button className="button button-primary button-large button-block" disabled={pending}>{pending ? "در حال ارسال…" : "ارسال لینک بازیابی"}</button>
      <p className="auth-switch"><Link href="/login">بازگشت به ورود</Link></p>
    </form>
  );
}
