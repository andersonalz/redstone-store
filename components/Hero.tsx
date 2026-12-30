import Image from "next/image";
import { Icon } from "@/components/Icon";
import { TechnicalMachine } from "@/components/TechnicalMachine";
import { product } from "@/data/product";

export function Hero() {
  return (
    <section id="intro" className="hero-section">
      <div className="container hero-grid">
        <div className="hero-content reveal reveal-1">
          <div className="product-pills">
            <span>{product.type}</span>
            <b dir="ltr">{product.model}</b>
          </div>

          <h1>
            <span className="hero-title-primary">{product.headline}</span>
            <span className="hero-title-secondary">
              {product.headlineSecond} <em>{product.headlineAccent}</em>
            </span>
          </h1>

          <p className="hero-copy">{product.description}</p>

          <div className="hero-actions">
            <a className="button button-primary button-large" href="/contact">
              <span>دریافت مشاوره</span>
              <Icon name="arrow" size={18} />
            </a>
            <a className="button button-secondary button-large" href="/specifications">
              <span>مشاهده مشخصات</span>
              <Icon name="document" size={18} />
            </a>
          </div>

          <div className="trust-block">
            <p>مورد اعتماد حرفه‌ای‌های صنعت سنگ در سراسر کشور</p>
            <div className="trust-row">
              {product.trust.map((item) => (
                <span key={item.label}>
                  <Icon name={item.icon} size={21} />
                  {item.label}
                </span>
              ))}
            </div>
          </div>
        </div>

        <div className="product-visual reveal reveal-2">
          <Image
            className="hero-machine"
            src={product.heroImage}
            width={1062}
            height={815}
            alt="دستگاه صنعتی برش سنگ رداستون با سازه فلزی و اجزای قرمز"
            priority
            sizes="(max-width: 767px) 100vw, (max-width: 1199px) 62vw, 700px"
          />

          <div className="stat-cards">
            {product.stats.map((stat) => (
              <article className="stat-card" key={stat.label}>
                <div className="stat-label">
                  <Icon name={stat.icon} size={24} />
                  <span>{stat.label}</span>
                </div>
                <div className="stat-value" dir="ltr">
                  <strong>{stat.value}</strong>
                  <small>{stat.unit}</small>
                </div>
                <div className="stat-scale" aria-hidden="true">
                  <span />
                  <i />
                  <i />
                  <i />
                  <i />
                  <i />
                  <i />
                </div>
              </article>
            ))}
          </div>
        </div>

        <aside className="engineering-panel reveal reveal-3" aria-label="ویژگی‌های مهندسی دستگاه">
          <div className="panel-heading">
            <h2>مهندسی دقیق</h2>
            <span className="status-dot" />
          </div>
          <TechnicalMachine />
          <div className="engineering-list">
            {product.engineering.map((item) => (
              <div className="engineering-item" key={item.title}>
                <span className="engineering-icon">
                  <Icon name={item.icon} size={24} />
                </span>
                <span>
                  <b>{item.title}</b>
                  <small>{item.text}</small>
                </span>
              </div>
            ))}
          </div>
          <a className="panel-link" href="/features">
            <span>مشاهده همه قابلیت‌ها</span>
            <Icon name="arrow" size={18} />
          </a>
        </aside>
      </div>
    </section>
  );
}
