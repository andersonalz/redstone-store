import type { IconName } from "@/data/product";

export const spareParts = [
  {
    title: "تیغه برش الماسه",
    description: "تیغه‌های سازگار با قطرهای کاری دستگاه برای برش تمیز و پایدار.",
    category: "قطعه مصرفی",
    icon: "blade" as IconName
  },
  {
    title: "پمپ و متعلقات آب",
    description: "قطعات مربوط به خنک‌کاری تیغه و گردش آب در زمان برش.",
    category: "سیستم خنک‌کاری",
    icon: "droplet" as IconName
  },
  {
    title: "غلتک و کالسکه ریل",
    description: "قطعات حرکتی برای حفظ نرمی، دقت و پایداری مسیر برش.",
    category: "سیستم حرکتی",
    icon: "rail" as IconName
  },
  {
    title: "موتور و متعلقات انتقال قدرت",
    description: "تجهیزات سرویس و قطعات جایگزین برای مجموعه محرکه دستگاه.",
    category: "محرکه",
    icon: "gauge" as IconName
  },
  {
    title: "کلیدها و تجهیزات کنترلی",
    description: "قطعات برقی و کنترلی برای نگهداری ایمن و عملکرد پایدار.",
    category: "برق و کنترل",
    icon: "settings" as IconName
  },
  {
    title: "ست پیچ و اتصالات سازه",
    description: "اتصالات و اقلام مصرفی سازه برای تعمیرات و تنظیمات دوره‌ای.",
    category: "سازه",
    icon: "wrench" as IconName
  }
] as const;
