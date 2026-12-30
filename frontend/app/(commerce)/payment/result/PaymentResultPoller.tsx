"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ApiError } from "@/lib/api-client";
import { getClientOrderPaymentStatus } from "@/lib/order-client-api";

const DELAYS = [2_000, 3_000, 5_000, 10_000] as const;

export default function PaymentResultPoller({ orderNumber }: { orderNumber: string }) {
  const router = useRouter();
  const index = useRef(0);
  const [finished, setFinished] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let timer = 0;
    let disposed = false;
    const schedule = () => {
      const delay = DELAYS[index.current];
      if (delay === undefined) {
        setFinished(true);
        return;
      }
      timer = window.setTimeout(async () => {
        if (disposed) return;
        try {
          await getClientOrderPaymentStatus(orderNumber);
          if (disposed) return;
          index.current += 1;
          router.refresh();
          schedule();
        } catch (error) {
          if (disposed) return;
          if (error instanceof ApiError && error.status === 0) {
            setFailed(true);
            return;
          }
          index.current += 1;
          schedule();
        }
      }, delay);
    };
    schedule();
    return () => {
      disposed = true;
      window.clearTimeout(timer);
    };
  }, [orderNumber, router]);

  if (failed) {
    return (
      <p className="form-error" role="status">
        اطلاعات از سرور دریافت نشد. بررسی خودکار متوقف شد.
      </p>
    );
  }

  return finished ? (
    <p className="secure-note" role="status">
      بررسی خودکار پایان یافت. وضعیت پرداخت در Backend محفوظ است و نتیجه نهایی از بخش سفارش‌ها نیز قابل مشاهده است.
    </p>
  ) : (
    <p className="secure-note" role="status">
      نتیجه بانکی به‌صورت محدود و با فاصله افزایشی بررسی می‌شود؛ پرداخت تازه‌ای ساخته نخواهد شد.
    </p>
  );
}
