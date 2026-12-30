"use client";

import { Inbox, Heart, MapPin, PackageCheck, Pencil, Sparkles } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";

const links = [
  { href: "/account/messages", label: "پیام‌ها", icon: Inbox, matches: (path: string) => path.startsWith("/account/messages") },
  { href: "/account", label: "نمای کلی", icon: Sparkles, matches: (path: string) => path === "/account" },
  { href: "/account/profile", label: "اطلاعات پروفایل", icon: Pencil, matches: (path: string) => path.startsWith("/account/profile") },
  { href: "/account/orders", label: "سفارش‌ها", icon: PackageCheck, matches: (path: string) => path.startsWith("/account/orders") },
  { href: "/account/wishlist", label: "علاقه‌مندی‌ها", icon: Inbox, Heart, matches: (path: string) => path.startsWith("/account/wishlist") },
  { href: "/account/addresses", label: "آدرس‌ها", icon: MapPin, matches: (path: string) => path.startsWith("/account/addresses") },
];

export default function AccountNavigation() {
  const pathname = usePathname();
  return (
    <nav className="account-nav" aria-label="ناوبری حساب کاربری">
      {links.map(({ href, label, icon: Icon, matches }) => (
        <Link key={href} className={matches(pathname) ? "is-current" : ""} href={href}>
          <Icon size={18} />
          {label}
        </Link>
      ))}
    </nav>
  );
}
