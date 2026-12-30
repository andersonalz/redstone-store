"use client";
import { useState } from "react";
import { ChevronDown, Save, Truck } from "lucide-react";
import { allowedOrderTransitions, type AdminOverviewDto } from "@/lib/admin-api";
import { statusLabel as paymentStatusLabel } from "./admin-display";
export default function OrderTransitionForm({
  order,
  saving,
  onSubmit,
}: {
  order: AdminOverviewDto["orders"][number];
  saving: boolean;
  onSubmit: (
    order: AdminOverviewDto["orders"][number],
    form: HTMLFormElement,
  ) => Promise<void>;
}) {
  const transitions = allowedOrderTransitions(order.status);
  const [selected, setSelected] = useState("");

  if (transitions.length === 0) {
    return <small>اقدام دیگری برای این وضعیت وجود ندارد.</small>;
  }

  return (
    <form
      className="admin-fulfillment"
      onSubmit={(event) => {
        event.preventDefault();
        void onSubmit(order, event.currentTarget);
      }}
    >
      <span className="admin-select">
        <select
          name="status"
          aria-label="وضعیت بعدی سفارش"
          value={selected}
          required
          disabled={saving}
          onChange={(event) => setSelected(event.target.value)}
        >
          <option value="" disabled>
            انتخاب وضعیت بعدی
          </option>
          {transitions.map((status) => (
            <option key={status} value={status}>
              {paymentStatusLabel(status)}
            </option>
          ))}
        </select>
        <ChevronDown size={15} />
      </span>
      {selected === "shipped" ? (
        <span className="admin-tracking-fields">
          <label>
            <Truck size={14} />
            <input
              name="carrier"
              aria-label="شرکت حمل‌ونقل"
              maxLength={100}
              defaultValue={order.carrier ?? ""}
              placeholder="پست / تیپاکس"
              required
            />
          </label>
          <input
            name="trackingCode"
            aria-label="کد رهگیری ارسال"
            maxLength={100}
            defaultValue={order.trackingCode ?? ""}
            placeholder="کد رهگیری"
            dir="ltr"
            required
          />
          <input name="shippedAt" aria-label="زمان ارسال" type="datetime-local" required />
        </span>
      ) : null}
      <button type="submit" disabled={saving || !selected}>
        <Save size={15} />
        ثبت
      </button>
    </form>
  );
}
