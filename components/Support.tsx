import { Icon } from "@/components/Icon";
import { siteConfig } from "@/data/site";

export function Support() {
  return (
    <section id="support" className="support-section section-shell">
      <div className="container support-grid">
        <div className="support-copy">
          <div className="eyebrow light"><span/>پشتیبانی</div>
          <h2>از انتخاب دستگاه تا راه‌اندازی در کنار شما هستیم.</h2>
          <p>برای بررسی نیاز کارگاه، انتخاب پیکربندی مناسب و دریافت جزئیات فنی با تیم فروش و خدمات تماس بگیرید.</p>
          <div className="support-actions"><a className="button button-white button-large" href="/contact">ثبت درخواست مشاوره <Icon name="arrow" size={18}/></a><a className="button button-ghost-light button-large" dir="ltr" href={`tel:${siteConfig.phone.replace(/-/g, "")}`}><Icon name="phone" size={18}/>{siteConfig.phone}</a></div>
        </div>
        <div className="support-modules">
          <article><Icon name="wrench" size={27}/><h3>نگهداری</h3><p>راهنمای سرویس دوره‌ای و دسترسی به قطعات مصرفی.</p><span>برنامه‌ریزی سرویس</span></article>
          <article><Icon name="settings" size={27}/><h3>نصب و راه‌اندازی</h3><p>هماهنگی نصب، تنظیم اولیه و آموزش اپراتور.</p><span>فرآیند شفاف</span></article>
          <article><Icon name="shield" size={27}/><h3>خدمات فنی</h3><p>پیگیری تخصصی برای حفظ عملکرد پایدار دستگاه.</p><span>پاسخ‌گویی مستقیم</span></article>
        </div>
      </div>
    </section>
  );
}
