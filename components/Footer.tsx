import Image from "next/image";
import { navigation, siteConfig } from "@/data/site";

export function Footer() {
  return (
    <footer className="site-footer">
      <div className="container footer-grid">
        <div className="footer-brand"><a className="brand" href="/"><Image src="/images/brand/redstone-mark.svg" width={42} height={42} alt=""/><span className="brand-name" dir="ltr">{siteConfig.brand}</span></a><p>فروش دستگاه‌های برش سنگ و قطعات یدکی با تمرکز بر ساختار پایدار و خدمات فنی.</p></div>
        <div><h3>دسترسی سریع</h3><a href="/shop">همه محصولات</a><a href="/account">حساب کاربری</a><a href="/register">ثبت‌نام</a><a href="/cart">سبد خرید</a>{navigation.map((item) => <a key={item.href} href={item.href}>{item.label}</a>)}</div>
        <div><h3>اطلاعات تماس</h3><a dir="ltr" href={`tel:${siteConfig.phone.replace(/-/g, "")}`}>{siteConfig.phone}</a><a dir="ltr" href={`mailto:${siteConfig.email}`}>{siteConfig.email}</a><span>نشانی مجموعه — نیازمند تکمیل</span></div>
      </div>
      <div className="container footer-bottom"><span>© {new Date().getFullYear()} RedStone. تمامی حقوق محفوظ است.</span><a href="/">صفحه اصلی ↑</a></div>
    </footer>
  );
}
