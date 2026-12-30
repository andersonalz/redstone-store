export type Feature = {
  title: string;
  description: string;
  icon: IconName;
};

export type IconName =
  | "target"
  | "shield"
  | "rail"
  | "layers"
  | "wrench"
  | "droplet"
  | "gauge"
  | "ruler"
  | "blade"
  | "angle"
  | "weight"
  | "cube"
  | "badge"
  | "document"
  | "arrow"
  | "menu"
  | "close"
  | "phone"
  | "check"
  | "settings";

export const product = {
  model: "RS-2000",
  type: "دستگاه حرفه‌ای برش سنگ",
  headline: "برش دقیق.",
  headlineSecond: "ساخته‌شده برای",
  headlineAccent: "دوام.",
  description:
    "رداستون RS-2000 دستگاهی صنعتی، دقیق و پایدار برای کارگاه‌هایی است که کیفیت برش، استحکام سازه و عملکرد قابل‌اعتماد برایشان اهمیت دارد.",
  heroImage: "/images/product/rs-2000-hero-cutout.png",
  wideImage: "/images/product/rs-2000-wide.webp",
  stats: [
    { label: "حداکثر طول برش", value: "3200", unit: "mm", icon: "ruler" as const },
    { label: "توان موتور", value: "5.5", unit: "kW", icon: "gauge" as const }
  ],
  engineering: [
    { title: "سیستم ریل خطی", text: "حرکت نرم، دقیق و قابل اعتماد", icon: "rail" as const },
    { title: "سر برش قابل تنظیم", text: "تنظیم مناسب برای انواع برش", icon: "target" as const },
    { title: "تیغه خنک‌شونده با آب", text: "برش تمیزتر و دوام بیشتر تیغه", icon: "droplet" as const }
  ],
  trust: [
    { label: "قطعات اصلی", icon: "cube" as const },
    { label: "گارانتی معتبر", icon: "badge" as const },
    { label: "خدمات پس از فروش", icon: "shield" as const }
  ],
  features: [
    {
      title: "برش فوق‌دقیق",
      description: "ریل‌های خطی با دقت بالا، برشی تمیز و پایدار را در هر عملیات فراهم می‌کنند.",
      icon: "target" as const
    },
    {
      title: "سازه استیل ضدزنگ",
      description: "بدنه‌ای مقاوم برای کار در محیط‌های صنعتی و استفاده مداوم و طولانی‌مدت.",
      icon: "shield" as const
    },
    {
      title: "سیستم ریل سنگین",
      description: "ریل‌های تقویت‌شده برای حرکت نرم، پایداری بیشتر و کنترل بهتر برش.",
      icon: "rail" as const
    },
    {
      title: "کاربردهای متنوع",
      description: "طراحی‌شده برای پاسخ‌گویی به نیازهای مختلف کارگاه‌های صنعت سنگ.",
      icon: "layers" as const
    },
    {
      title: "خدمات و پشتیبانی",
      description: "پشتیبانی فنی و دسترسی به قطعات برای حفظ عملکرد قابل‌اعتماد دستگاه.",
      icon: "wrench" as const
    }
  ] satisfies Feature[],
  specifications: [
    { label: "حداکثر طول برش", value: "3200 mm", icon: "ruler" as const },
    { label: "حداکثر ابعاد قطعه", value: "3300 × 2200 mm", icon: "layers" as const },
    { label: "دامنه زاویه برش", value: "0° – 45°", icon: "angle" as const },
    { label: "توان موتور", value: "5.5 kW", icon: "gauge" as const },
    { label: "جریان آب", value: "8 – 12 L/min", icon: "droplet" as const },
    { label: "قطر تیغه", value: "350 – 400 mm", icon: "blade" as const },
    { label: "وزن خالص", value: "480 kg", icon: "weight" as const }
  ],
  applications: [
    { title: "سنگ طبیعی", note: "برش‌های عمومی و قطعات کارگاهی", tone: "marble" },
    { title: "مرمریت", note: "کنترل بهتر لبه و کیفیت سطح", tone: "cream" },
    { title: "گرانیت", note: "سازه پایدار برای متریال‌های سخت", tone: "granite" },
    { title: "تراورتن", note: "تنظیم‌پذیری مناسب برای فرآوری", tone: "travertine" }
  ]
} as const;
