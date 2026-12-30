"use client";

import { Check, Save } from "lucide-react";
import { FormEvent, useState } from "react";
import { updateAccountProfile } from "@/lib/auth-api";

export default function ProfileForm({ initialFullName, email, initialPhone }: { initialFullName: string; email: string; initialPhone: string }) {
  const [pending, setPending] = useState(false);
  const [success, setSuccess] = useState("");
  const [error, setError] = useState("");

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setPending(true); setError(""); setSuccess("");
    const form = new FormData(event.currentTarget);
    try {
      await updateAccountProfile({ fullName: String(form.get("fullName") ?? ""), phone: String(form.get("phone") ?? "") });
      setSuccess("اطلاعات پروفایل ذخیره شد.");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "ذخیره اطلاعات انجام نشد.");
    } finally { setPending(false); }
  };

  return <form className="auth-form account-profile-form" onSubmit={submit}>
    <label><span>نام و نام خانوادگی</span><span className="auth-input"><input name="fullName" required minLength={2} maxLength={100} defaultValue={initialFullName} /></span></label>
    <label><span>ایمیل حساب</span><span className="auth-input"><input value={email} readOnly dir="ltr" aria-describedby="email-help" /></span><small id="email-help">برای تغییر ایمیل، با پشتیبانی تماس بگیرید.</small></label>
    <label><span>شماره موبایل</span><span className="auth-input"><input name="phone" inputMode="tel" pattern="09[0-9]{9}" maxLength={11} defaultValue={initialPhone} dir="ltr" placeholder="09121234567" /></span></label>
    {error && <p className="form-error" role="alert">{error}</p>}
    {success && <p className="admin-ok"><Check size={17} />{success}</p>}
    <button className="button button-primary button-large" disabled={pending}><Save size={18} />{pending ? "در حال ذخیره…" : "ذخیره تغییرات"}</button>
  </form>;
}
