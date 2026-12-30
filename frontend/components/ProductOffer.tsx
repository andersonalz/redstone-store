import Image from "next/image";
import { Icon } from "@/components/Icon";
import { product } from "@/data/product";

export function ProductOffer() {
  return (
    <section className="product-offer-section section-shell">
      <div className="container product-offer-card">
        <div className="product-offer-copy">
          <div className="eyebrow"><span/>خرید دستگاه</div>
          <h2>برای خرید RS-2000، پیکربندی مناسب کارگاه خود را انتخاب کنید.</h2>
          <p>برای خرید آنلاین دستگاه، زمان تحویل و انتخاب تجهیزات همراه، مشخصات کارگاه و نوع متریال خود را برای تیم فروش ارسال کنید.</p>
          <div className="product-offer-actions">
            <a className="button button-primary button-large" href="/shop?category=machines">خرید آنلاین دستگاه <Icon name="arrow" size={18}/></a>
            <a className="button button-secondary button-large" href="/shop?category=spare-parts">مشاهده قطعات یدکی <Icon name="wrench" size={18}/></a>
            <a className="text-link" href="/system">نمای مهندسی دستگاه <Icon name="document" size={18}/></a>
          </div>
          <ul className="product-offer-points">
            <li><Icon name="check" size={17}/>مشاوره انتخاب دستگاه و تجهیزات همراه</li>
            <li><Icon name="check" size={17}/>هماهنگی نصب، آموزش و خدمات پس از فروش</li>
            <li><Icon name="check" size={17}/>تأمین قطعات مصرفی و یدکی دستگاه</li>
          </ul>
        </div>
        <div className="product-offer-image">
          <Image src={product.wideImage} width={1672} height={941} alt="دستگاه برش سنگ رداستون RS-2000" sizes="(max-width: 900px) 100vw, 620px" />
          <span>RS-2000</span>
        </div>
      </div>
    </section>
  );
}
