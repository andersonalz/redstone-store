import Image from "next/image";
import { Icon } from "@/components/Icon";
import { TechnicalMachine } from "@/components/TechnicalMachine";
import { product } from "@/data/product";

export function SystemOverview() {
  return (
    <section id="system" className="system-section section-shell">
      <div className="container system-layout">
        <div className="system-copy">
          <div className="eyebrow"><span/>ساختار دستگاه</div>
          <h2>کنترل، پایداری و دسترسی ساده به اجزای کلیدی</h2>
          <p>چیدمان مکانیکی دستگاه برای سرویس‌پذیری بهتر، کنترل روان هد برش و کاربری روزمره در محیط کارگاهی طراحی شده است.</p>
          <ul className="check-list">
            <li><Icon name="check" size={17}/>دسترسی روشن به هد و تیغه برای نگهداری</li>
            <li><Icon name="check" size={17}/>ریل طولی تقویت‌شده برای حرکت یکنواخت</li>
            <li><Icon name="check" size={17}/>سازه فلزی با نقاط تنظیم در دسترس اپراتور</li>
          </ul>
          <a className="text-link" href="/specifications">بررسی مشخصات فنی <Icon name="arrow" size={18}/></a>
        </div>
        <div className="system-visual-card">
          <div className="system-card-top"><span><i/>نمای مهندسی سیستم</span><b dir="ltr">RS-2000</b></div>
          <div className="system-art">
            <TechnicalMachine />
            <div className="matrix-card"><span>محور حرکت</span><div className="matrix-dots">{Array.from({length: 81}).map((_, i) => <i key={i} className={i === 40 ? "active" : ""}/>)}</div><small dir="ltr">X / Y</small></div>
          </div>
          <div className="system-mini-cards">
            {product.engineering.map((item) => <div key={item.title}><Icon name={item.icon} size={21}/><span><b>{item.title}</b><small>{item.text}</small></span></div>)}
          </div>
        </div>
      </div>
      <div className="container wide-product-card">
        <Image src={product.wideImage} width={1672} height={941} alt="نمای کامل دستگاه برش سنگ رداستون" sizes="(max-width: 768px) 100vw, 1200px" />
        <div className="wide-product-overlay"><span>طراحی صنعتی یکپارچه</span><h3>تمرکز بر حرکت پایدار، تنظیم آسان و دوام سازه</h3></div>
      </div>
    </section>
  );
}
