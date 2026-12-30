"use client";

import Link from "next/link";
import { FormEvent, useState } from "react";
import { confirmPasswordReset } from "@/lib/auth-api";

export default function PasswordResetConfirmForm({ token }: { token: string }) {
  const [pending, setPending] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState(token ? "" : "لینک بازیابی ناقص است.");

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const password = String(form.get("password") ?? "");
    if (password !== String(form.get("confirmPassword") ?? "")) {
      setError("تکرار رمز با رمز جدید یکسان نیست.");
      return;
    }
    setPending(true);
    setError("");
    try {
      await confirmPasswordReset(token, password);
      setDone(true);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "تغییر رمز انجام نشد.");
    } finally {
      setPending(false);
    }
  };

  if (done) return <div className="contact-form-success"><h2>رمز عبور تغییر کرد</h2><Link className="button button-primary" href="/login">ورود به حساب</Link></div>;
  return (
    <form className="auth-form" onSubmit={submit}>
      <label><span>رمز جدید</span><span className="auth-input"><input name="password" type="password" required minLength={8} maxLength={128} pattern="(?=.*[A-Za-z])(?=.*[0-9]).{8,}" autoComplete="new-password" dir="ltr" /></span></label>
      <label><span>تکرار رمز جدید</span><span className="auth-input"><input name="confirmPassword" type="password" required minLength={8} maxLength={128} autoComplete="new-password" dir="ltr" /></span></label>
      {error && <p className="form-error" role="alert">{error}</p>}
      <button className="button button-primary button-large button-block" disabled={pending || !token}>{pending ? "در حال ذخیره…" : "ذخیره رمز جدید"}</button>
    </form>
  );
}
