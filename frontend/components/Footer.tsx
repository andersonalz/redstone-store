import Image from "next/image";
import { siteConfig } from "@/data/site";

export function Footer() {
  return (
    <footer className="site-footer">
      <div className="container footer-grid">
        <div className="footer-brand"><a className="brand" href="/"><Image src="/images/brand/redstone-mark.svg" width={42} height={42} alt=""/><span className="brand-name" dir="ltr">{siteConfig.brand}</span></a><p>فروش دستگاه‌های برش سنگ و قطعات یدکی با تمرکز بر ساختار پایدار و خدمات فنی.</p></div>
        <div><h3>دسترسی سریع</h3><a href="/shop">فروشگاه</a><a href="/blog">مجله</a><a href="/contact">تماس با ما</a></div>
        <div><h3>محصولات و خدمات</h3><a href="/products/rs-2000">دستگاه RS-2000</a><a href="/specifications">مشخصات فنی</a><a href="/shop?category=spare-parts">قطعات یدکی</a><a href="/support">خدمات و پشتیبانی</a></div>
        <div><h3>اطلاعات تماس</h3><a dir="ltr" href={`tel:${siteConfig.phone.replace(/-/g, "")}`}>{siteConfig.phone}</a><a dir="ltr" href={`mailto:${siteConfig.email}`}>{siteConfig.email}</a><span>نشانی مجموعه — نیازمند تکمیل</span></div>
      </div>
      <div className="container footer-bottom"><span>© {new Date().getFullYear()} RedStone. تمامی حقوق محفوظ است.</span><a href="/">صفحه اصلی ↑</a></div>
    </footer>
  );
}
