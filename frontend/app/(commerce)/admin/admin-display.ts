const statusLabels: Record<string, string> = {
  pending: "در انتظار پرداخت",
  failed: "ناموفق",
  financial_review: "نیازمند بررسی مالی",
  reverse_pending: "در انتظار برگشت وجه",
  pending_payment: "در انتظار پرداخت",
  paid: "پرداخت‌شده",
  processing: "در حال آماده‌سازی",
  shipped: "ارسال‌شده",
  delivered: "تحویل‌شده",
  canceled: "لغوشده",
  expired: "منقضی‌شده",
  refund_pending: "در انتظار بازپرداخت",
  refunded: "بازپرداخت‌شده",
  payment_resolution_required: "نیازمند تعیین تکلیف مالی",
  created: "ایجادشده",
  token_requesting: "درخواست توکن",
  token_ready: "توکن آماده",
  redirected: "ارسال به درگاه",
  callback_received: "بازگشت از درگاه",
  verify_pending: "در صف تأیید",
  verifying: "در حال تأیید",
  verify_retry_pending: "تلاش مجدد تأیید",
  succeeded: "موفق",
  failed_confirmed: "ناموفق قطعی",
  canceled_confirmed: "لغوشده قطعی",
  reverse_retry_pending: "تلاش مجدد برگشت وجه",
  reversed: "وجه برگشت داده شده",
  manual_review: "بررسی مالی",
  submitted: "ثبت‌شده",
  approved: "تأییدشده",
  rejected: "ردشده",
  received: "دریافت‌شده",
  refund_failed: "بازپرداخت ناموفق",
};

export function formatNumber(value: number | null | undefined) {
  const safe = typeof value === "number" && Number.isFinite(value) ? value : 0;
  return safe.toLocaleString("fa-IR");
}

export function formatInteger(value: string | null | undefined, unit?: string) {
  try {
    const formatted = new Intl.NumberFormat("fa-IR").format(BigInt(value ?? "0"));
    return unit ? `${formatted} ${unit}` : formatted;
  } catch {
    return unit ? `۰ ${unit}` : "۰";
  }
}

export function formatDate(value: string | null | undefined) {
  if (!value || !Number.isFinite(Date.parse(value))) return "—";
  return new Intl.DateTimeFormat("fa-IR", {
    dateStyle: "short",
    timeStyle: "short",
  }).format(new Date(value));
}

export function statusLabel(status: string) {
  return statusLabels[status] ?? status;
}
