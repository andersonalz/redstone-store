import { ServerCrash } from "lucide-react";

export default function ServerDataUnavailable({
  className = "",
}: {
  className?: string;
}) {
  return (
    <div className={`server-data-unavailable ${className}`.trim()} role="status">
      <span aria-hidden="true"><ServerCrash size={26} /></span>
      <div>
        <strong>اطلاعات از سرور دریافت نشد</strong>
        <p>اتصال به سرور برقرار نیست. پس از راه‌اندازی بک‌اند، صفحه را دوباره باز کنید.</p>
      </div>
    </div>
  );
}
