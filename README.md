# فروشگاه رداستون

وب‌سایت فارسی و راست‌به‌چپ فروش دستگاه برش سنگ و قطعات یدکی، با Next.js و بک‌اند مستقل NestJS/PostgreSQL.

## ساختار پروژه

- `frontend/` سورس، وابستگی‌ها و تنظیمات Next.js
- `backend/` بک‌اند NestJS و migrationهای دیتابیس
- `deployment/` تنظیمات reverse proxy
- `docs/` مستندات استقرار
- `docker-compose.production.yml` اجرای مستقل سرویس‌ها

## امکانات

- صفحات معرفی محصول، قابلیت‌ها، مشخصات فنی، کاربردها و خدمات
- فروشگاه `/shop` با دسته‌بندی، قیمت و موجودی زنده و صفحه اختصاصی هر محصول
- قطعات دستگاه در `/shop?category=spare-parts`
- ثبت‌نام، ورود، بازیابی رمز، حساب مشتری، آدرس‌ها، علاقه‌مندی‌ها و پیام‌ها
- سبد خرید، محاسبه قیمت سفارش از API، ثبت سفارش و اتصال SEP و زرین‌پال
- پنل `/admin` برای محصولات، دسته‌ها، موجودی، سفارش‌ها، پرداخت‌ها، بررسی مالی، پیام‌ها، محتوا و تنظیمات درگاه
- sitemap شامل محصولات منتشرشده و متادیتای اختصاصی صفحات

## استقلال فروشگاه

کد بک‌اند از پروژه متعلق به کاربر، Arvico، اقتباس شده است. این نسخه دیتابیس، کاربران، سفارش‌ها، تنظیمات، کلید نشست، کوکی‌ها و آپلودهای مستقل دارد. هیچ فایل محیطی یا داده مشتری از ارویکو وارد نشده است. مقادیر نمونه آزمون در دیتابیس موقت اجرا می‌شوند.

## اجرای محلی

Node.js 24 و pnpm 10.34.5 لازم است.

```bash
pnpm --dir frontend install --frozen-lockfile
pnpm --dir backend install --frozen-lockfile
```

فایل `frontend/.env.example` و `backend/.env.example` را برای محیط محلی کپی کنید. در بک‌اند، آدرس یک دیتابیس PostgreSQL مختص رداستون، SESSION_SECRET مستقل، و اطلاعات مدیر اولیه را تنظیم کنید. پورت API پیش‌فرض اتصال فرانت‌اند 3101 است.

```bash
cd backend
pnpm migration:run
pnpm start:dev
```

در ترمینال دیگر از ریشه پروژه اجرا کنید.

```bash
pnpm --dir frontend dev
```

در نخستین اجرا قیمت یا موجودی واقعی از پیش تعریف نشده است. مدیر در `/admin/categories` و `/admin/products/new` محصولات دستگاه و قطعات را ایجاد و پس از تأیید اطلاعات منتشر می‌کند. برای محصول معرفی‌شده در صفحات عمومی از slug برابر `rs-2000` استفاده کنید.

## پیش‌نمایش محلی بدون نصب PostgreSQL

```bash
pnpm --dir backend dev:local
```

این دستور API را روی پورت 3101 اجرا می‌کند و دیتابیس ماندگار توسعه در `backend/.local/database` می‌سازد. اطلاعات مدیر به‌صورت تصادفی تولید و در `backend/.local/admin.json` ذخیره می‌شود. این پوشه در Git و Docker قرار نمی‌گیرد. فرانت‌اند با `pnpm --dir frontend dev` اجرا می‌شود. در حالت محلی درگاه‌ها ابتدا غیرفعال هستند.

## بررسی کد و جریان فروش

```bash
pnpm --dir frontend typecheck
pnpm --dir frontend build
pnpm --dir backend build
pnpm --dir backend verify:commerce
pnpm --dir backend verify:redstone
```

آزمون `verify:redstone` یک دیتابیس PGlite کاملاً موقت ایجاد می‌کند و migrationها، نقش مدیر و مشتری، ثبت‌نام، قیمت و موجودی دستگاه و قطعات، محاسبه سفارش، صندوق پشتیبانی و پاسخ مدیر را روی API واقعی بررسی می‌کند. کلید و رمزهای آزمون هنگام اجرا تولید می‌شوند. این آزمون پرداخت بانکی واقعی انجام نمی‌دهد. آزمون‌های واحد هماهنگی پرداخت، مرجع بانکی، مبلغ، retry و idempotency در `verify:commerce` اجرا می‌شوند.

آزمون یکپارچه زرین‌پال نیز callback، تأیید مبلغ، جلوگیری از ثبت تکراری، retry، تغییر موجودی و رویداد مالی را با درگاه شبیه‌سازی‌شده و دیتابیس موقت بررسی می‌کند. در PowerShell از ریشه پروژه اجرا کنید.

```powershell
$env:INTEGRATION_DATABASE_MODE = "pglite"
pnpm --dir backend test:zarinpal:integration
```

## آماده‌سازی استقرار

راهنمای فارسی در [docs/DEPLOYMENT-FA.md](docs/DEPLOYMENT-FA.md) و نمونه reverse proxy در [deployment/Caddyfile.example](deployment/Caddyfile.example) قرار دارد. Compose پروژه `redstone` را روی loopback پورت 3100 قرار می‌دهد و volumeهای مستقل دیتابیس و آپلود می‌سازد.

ساخت standalone در لینوکس با `STANDALONE_BUILD=true` انجام می‌شود. فایل `frontend/Dockerfile` این متغیر را تنظیم می‌کند. خروجی توسعه در `frontend/.next` و خروجی تولید در `frontend/.next-production` ذخیره می‌شود.

ساخت و آزمون کانتینرها برای مرحله سرور در نظر گرفته شده است. بررسی محلی و CI شامل build سورس و آزمون‌های API هستند.

دامنه نهایی، قیمت و موجودی واقعی، مشخصات ارسال دستگاه، پذیرنده بانکی، webhook بازیابی رمز و outbox باید پیش از انتشار نهایی پیکربندی شوند. نمونه تنظیمات تولید در `.env.production.example` قرار دارد. فایل‌های secret در Git ثبت نمی‌شوند.
