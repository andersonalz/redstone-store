import { Icon } from "@/components/Icon";
import { product } from "@/data/product";

export function Features() {
  return (
    <section id="features" className="features-section section-shell">
      <div className="container">
        <div className="section-heading-row">
          <div className="section-heading">
            <div className="eyebrow"><span/>مهندسی‌شده برای عملکرد</div>
            <h2>هر جزئیات، با <em>هدف</em> ساخته شده است.</h2>
          </div>
        </div>
        <div className="feature-grid">
          {product.features.map((feature, index) => (
            <article className="feature-card" key={feature.title}>
              <div className="feature-icon"><Icon name={feature.icon} size={28}/></div>
              <h3>{feature.title}</h3>
              <p>{feature.description}</p>
              <a href={index === 4 ? "/support" : "/products/rs-2000"} aria-label={`جزئیات ${feature.title}`}><Icon name="arrow" size={14}/></a>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}
