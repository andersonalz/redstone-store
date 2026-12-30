import { ContactForm } from "@/components/ContactForm";
import { Icon } from "@/components/Icon";
import { siteConfig } from "@/data/site";

export function Contact() {
  return (
    <section id="contact" className="contact-section section-shell">
      <div className="container contact-card">
        <div className="contact-copy"><div className="eyebrow"><span/>درخواست مشاوره</div><h2>برای انتخاب دستگاه مناسب کارگاه خود صحبت کنیم.</h2><p>برای خرید دستگاه، انتخاب قطعه سازگار یا پیگیری سفارش، پیام خود را برای تیم فروش و پشتیبانی ارسال کنید.</p><div className="contact-direct"><a href={`tel:${siteConfig.phone.replace(/-/g, "")}`} dir="ltr"><Icon name="phone" size={20}/>{siteConfig.phone}</a><a href={`mailto:${siteConfig.email}`} dir="ltr">{siteConfig.email}</a></div></div>
        <ContactForm />
      </div>
    </section>
  );
}
