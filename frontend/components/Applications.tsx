import { Icon } from "@/components/Icon";
import { product } from "@/data/product";

export function Applications() {
  return (
    <section id="applications" className="applications-section section-shell">
      <div className="container">
        <div className="section-heading-row">
          <div className="section-heading"><div className="eyebrow"><span/>کاربردها</div><h2>یک ساختار صنعتی برای نیازهای متنوع کارگاه</h2></div>
          <p className="section-side-copy">سازگاری دقیق با هر متریال باید بر اساس تیغه، تنظیمات دستگاه و شرایط عملیاتی تأیید شود.</p>
        </div>
        <div className="application-grid">
          {product.applications.map((app, index) => (
            <article className={`application-card tone-${app.tone}`} key={app.title}>
              <div className="stone-texture"><span>{String(index + 1).padStart(2, "0")}</span></div>
              <div><h3>{app.title}</h3><p>{app.note}</p><a href={`/contact?subject=${encodeURIComponent(`مشاوره برش ${app.title}`)}`}>مشاوره کاربرد <Icon name="arrow" size={17}/></a></div>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}
