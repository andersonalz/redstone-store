export const siteConfig = {
  brand: "RedStone",
  brandFa: "رداستون",
  productModel: "RS-2000",
  phone: process.env.NEXT_PUBLIC_PHONE ?? "021-00000000",
  whatsapp: process.env.NEXT_PUBLIC_WHATSAPP ?? "989120000000",
  email: process.env.NEXT_PUBLIC_EMAIL ?? "info@example.com",
  url: process.env.NEXT_PUBLIC_SITE_URL ?? "https://example.com"
} as const;

export const navigation = [
  { label: "فروشگاه", href: "/shop" },
  { label: "دستگاه RS-2000", href: "/products/rs-2000" },
  { label: "قابلیت‌ها", href: "/features" },
  { label: "مشخصات فنی", href: "/specifications" },
  { label: "کاربردها", href: "/applications" },
  { label: "قطعات یدکی", href: "/shop?category=spare-parts" },
  { label: "پشتیبانی", href: "/support" },
  { label: "حساب کاربری", href: "/account" }
] as const;
