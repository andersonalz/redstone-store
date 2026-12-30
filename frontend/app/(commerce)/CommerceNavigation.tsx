"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { getCurrentUser } from "@/lib/auth-api";
import { useStore } from "./store-context";

export function CommerceNavigation() {
  const { cartCount, drawerOpen, setDrawerOpen } = useStore();
  const pathname = usePathname();
  const [role, setRole] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    getCurrentUser().then(user => { if (active) setRole(user?.role ?? null); })
      .catch(() => { if (active) setRole(null); });
    return () => { active = false; };
  }, [pathname]);
  return <>
    <nav className="container commerce-navigation" aria-label="فروشگاه و حساب کاربری">
      <Link href="/shop">فروشگاه</Link><Link href="/shop?category=spare-parts">قطعات یدکی</Link>
      <Link href="/cart">سبد خرید ({cartCount.toLocaleString("fa-IR")})</Link><Link href="/account">حساب من</Link>
      {role === "admin" && <Link href="/admin">پنل مدیریت</Link>}
      {!role && <><Link href="/login">ورود</Link><Link href="/register">ثبت‌نام</Link></>}
    </nav>
    {drawerOpen && <aside className="commerce-cart-notice" aria-label="کالا به سبد اضافه شد">
      <p role="status">سبد خرید شما {cartCount.toLocaleString("fa-IR")} کالا دارد.</p>
      <Link href="/cart" onClick={() => setDrawerOpen(false)}>مشاهده سبد و ثبت سفارش</Link>
      <button type="button" onClick={() => setDrawerOpen(false)}>ادامه خرید</button>
    </aside>}
  </>;
}
