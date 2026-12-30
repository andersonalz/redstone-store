"use client";

import { FormEvent, useState } from "react";
import { apiClient } from "@/lib/api-client";

export default function ReturnRequestForm({
  orderNumber,
  kind,
}: {
  orderNumber: string;
  kind: "cancel" | "return";
}) {
  const [message, setMessage] = useState("");
  const [pending, setPending] = useState(false);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setPending(true);
    setMessage("");
    const form = new FormData(event.currentTarget);
    try {
      await apiClient<{ id: string; status: "submitted" }>(
        `orders/${encodeURIComponent(orderNumber)}/return`,
        {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind, reason: form.get("reason") }),
        },
      );
      setMessage(
        "درخواست شما ثبت شد؛ نتیجه پس از بررسی در همین صفحه نمایش داده می‌شود.",
      );
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : "ثبت درخواست انجام نشد.",
      );
    } finally {
      setPending(false);
    }
  };

  return (
    <form className="return-request-form" onSubmit={submit}>
      <h2>{kind === "cancel" ? "درخواست لغو سفارش" : "درخواست بازگشت کالا"}</h2>
      <p>دلیل درخواست را بنویسید تا پشتیبانی بتواند سریع‌تر بررسی کند.</p>
      <textarea
        name="reason"
        required
        minLength={10}
        maxLength={1000}
        rows={4}
        placeholder="شرح درخواست و دلیل آن…"
      />
      <button className="button button-outline" disabled={pending}>
        {pending ? "در حال ثبت…" : "ثبت درخواست"}
      </button>
      {message && <small role="status">{message}</small>}
    </form>
  );
}
