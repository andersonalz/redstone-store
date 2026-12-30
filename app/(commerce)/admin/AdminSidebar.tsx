"use client";
import Link from "next/link";
import { useState } from "react";
import { usePathname } from "next/navigation";
import { Boxes, ChevronDown, ChevronLeft, CreditCard, Inbox, LayoutDashboard, RefreshCw, ShoppingBag, TriangleAlert, PlugZap, ShieldCheck, FolderTree, ShoppingCart, BookOpen } from "lucide-react";
const links = [
  { href: "/admin", label: "نمای کلی", icon: LayoutDashboard },
  { href: "/admin?tab=orders", label: "سفارش‌ها", icon: ShoppingBag },
  { href: "/admin/carts", label: "سبدهای خرید ناتمام", icon: ShoppingCart },
  { href: "/admin?tab=returns", label: "مرجوعی‌ها", icon: RefreshCw },
  { href: "/admin?tab=products", label: "محصولات و موجودی", icon: Boxes },
  { href: "/admin/categories", label: "دسته‌بندی محصولات", icon: FolderTree },
  { href: "/admin?tab=payments", label: "تلاش‌های پرداخت", icon: CreditCard },
  { href: "/admin?tab=financial", label: "بررسی مالی", icon: TriangleAlert },
  { href: "/admin/support", label: "پیام‌ها و درخواست‌ها", icon: Inbox },
  { href: "/admin/integrations", label: "درگاه پرداخت", icon: PlugZap },
  { href: "/admin/content", label: "تماس با ما و قوانین", icon: FolderTree },
  { href: "/admin/journal", label: "مدیریت مجله", icon: BookOpen },
];
export default function AdminSidebar({ active = "overview" }: { active?: string }) {
const pathname = usePathname();
const [expanded, setExpanded] = useState(false);
const activeHref = pathname === "/admin" ? (active === "overview" ? "/admin" : `/admin?tab=${active}`) : pathname.startsWith("/admin/products") ? "/admin?tab=products" : pathname;
const current = links.find(link => link.href === activeHref);
return <header className={`admin-navigation ${expanded ? "is-expanded" : ""}`} aria-label="راهبری پنل مدیریت">
  <div className="admin-navigation-heading">
    <div className="admin-navigation-brand"><span className="admin-navigation-emblem"><ShieldCheck size={21}/></span><div><small>مدیریت فروشگاه</small><strong>پنل مدیریت</strong></div></div>
    <div className="admin-navigation-current"><span>بخش جاری</span><ChevronLeft size={14}/><strong>{current?.label ?? "پنل مدیریت"}</strong></div>
    <button className="admin-navigation-toggle" type="button" aria-expanded={expanded} aria-controls="admin-section-links" onClick={()=>setExpanded(value=>!value)}>همه بخش‌ها<ChevronDown size={17}/></button>
  </div>
  <nav id="admin-section-links" className="admin-step-navigation" aria-label="دسترسی سریع مدیریت">{links.map(({ href, label, icon: Icon }) => <Link key={href} href={href} className={`admin-nav-link admin-step ${href === activeHref ? "is-active" : ""}`} aria-current={href === activeHref ? "page" : undefined} onClick={()=>setExpanded(false)}><Icon size={18}/><span>{label}</span><ChevronLeft size={14} className="admin-step-arrow"/></Link>)}</nav>
</header>;
}
