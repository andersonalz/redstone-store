import { Icon } from "@/components/Icon";
import { spareParts } from "@/data/catalog";

export function PartsCatalog() {
  return (
    <section className="parts-catalog-section section-shell">
      <div className="container">
        <div className="section-heading centered">
          <div className="eyebrow"><span/>قطعات یدکی</div>
          <h1>قطعات مصرفی و یدکی دستگاه‌های برش سنگ</h1>
          <p>برای تطبیق قطعه با مدل دستگاه، تصویر پلاک یا مشخصات فنی قطعه را همراه درخواست خود ارسال کنید.</p>
        </div>
        <div className="parts-grid">
          {spareParts.map((part) => (
            <article className="part-card" key={part.title}>
              <div className="part-card-icon"><Icon name={part.icon} size={30}/></div>
              <small>{part.category}</small>
              <h2>{part.title}</h2>
              <p>{part.description}</p>
              <a className="text-link" href={`/contact?subject=${encodeURIComponent(`استعلام ${part.title}`)}`}>استعلام موجودی و قیمت <Icon name="arrow" size={17}/></a>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}
