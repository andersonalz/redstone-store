"use client";

import { FormEvent, useState } from "react";
import { apiClient } from "@/lib/api-client";

export function ContactForm() {
  const [pending, setPending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setPending(true);
    setError("");
    const form = event.currentTarget;
    const values = new FormData(form);
    try {
      await apiClient("support/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: values.get("name"), phone: values.get("phone"),
          subject: values.get("subject"), message: values.get("message")
        })
      });
      setSent(true);
      form.reset();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "ارسال پیام انجام نشد.");
    } finally { setPending(false); }
  }

  return <form className="contact-form" onSubmit={submit}>
    <label><span>نام و نام خانوادگی</span><input name="name" autoComplete="name" required minLength={2} maxLength={100}/></label>
    <label><span>شماره موبایل</span><input name="phone" type="tel" dir="ltr" autoComplete="tel" pattern="09[0-9]{9}" required placeholder="09123456789"/></label>
    <label className="full"><span>موضوع</span><select name="subject"><option value="selection">خرید دستگاه یا قطعه</option><option value="order">پیگیری سفارش</option><option value="assembly">نصب و خدمات فنی</option><option value="other">سایر موارد</option></select></label>
    <label className="full"><span>پیام</span><textarea name="message" required minLength={5} maxLength={4000} rows={5}/></label>
    <button className="button button-primary full" disabled={pending} type="submit">{pending ? "در حال ارسال…" : "ارسال پیام"}</button>
    {error && <p className="full" role="alert">{error}</p>}
    {sent && <p className="full" role="status">پیام شما برای پشتیبانی ثبت شد.</p>}
  </form>;
}
