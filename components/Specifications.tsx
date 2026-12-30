import { Icon } from "@/components/Icon";
import { product } from "@/data/product";

export function Specifications() {
  const performanceItems = [
    ...product.stats,
    { label: "دامنه زاویه برش", value: "0° – 45°", unit: "", icon: "angle" as const },
    { label: "جریان آب", value: "8 – 12", unit: "L/min", icon: "droplet" as const },
    { label: "تلرانس دقت", value: "±0.15", unit: "mm", icon: "target" as const }
  ];

  return (
    <section id="specifications" className="spec-section section-shell">
      <div className="container">
        <div className="section-heading centered">
          <div className="eyebrow"><span/>مشخصات کلیدی</div>
          <h2>اطلاعات فنی در یک نگاه</h2>
          <p>مقادیر زیر به‌صورت متمرکز در فایل داده محصول تعریف شده‌اند و پیش از انتشار نهایی باید با کاتالوگ فنی تطبیق داده شوند.</p>
        </div>
        <div className="spec-strip">
          {product.specifications.map((spec) => (
            <div className="spec-item" key={spec.label}>
              <Icon name={spec.icon} size={25}/>
              <span><small>{spec.label}</small><strong dir="ltr">{spec.value}</strong></span>
            </div>
          ))}
        </div>
        <div className="performance-grid">
          {performanceItems.map((item, index) => (
            <article className="performance-card" key={item.label}>
              <div><Icon name={item.icon} size={23}/><span>{item.label}</span></div>
              <strong dir="ltr">{item.value} <small>{item.unit}</small></strong>
              <p>{["استاندارد کارگاهی", "قدرت پایدار", "قابلیت برش اریب", "خنک‌کاری کنترل‌شده", "کنترل دقیق مسیر"][index]}</p>
              <i><b style={{width: `${58 + index * 7}%`}}/></i>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}
