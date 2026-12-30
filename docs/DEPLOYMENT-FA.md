# استقرار مستقل رداستون در کنار ارویکو

این راهنما برای مرحله آماده‌سازی پیش از اتصال به سرور است. مبنای آن مستند محلی ارویکو در `D:\arvico\arvico project\docs\server-deployment-runbook.md` است. وضعیت فعلی منابع سرور و پورت‌ها هنگام استقرار باید دوباره بررسی شود.

سورس فرانت‌اند و Dockerfile آن در `frontend/` و سورس API در `backend/` قرار دارند. فرمان‌های Compose از ریشه مخزن اجرا می‌شوند.

بررسی محلی شامل build برنامه‌ها و آزمون جریان‌های API است. ساخت و آزمون کانتینرها در مرحله استقرار روی سرور انجام می‌شود. آزمون‌های خودکار GitHub نیز سورس و API را بررسی می‌کنند.

## معماری

پروژه Compose با نام `redstone` اجرا می‌شود. دیتابیس PostgreSQL، کاربر دیتابیس، volume آپلودها و بکاپ، کوکی نشست و پنل مدیریت اختصاصی رداستون هستند. پورت ورودی فرانت‌اند روی loopback سرور `3100` و پورت داخلی API در شبکه Compose برابر `3101` است. PostgreSQL و API پورت عمومی ندارند.

دامنه رداستون به virtual host جداگانه در reverse proxy سرور هدایت می‌شود. نمونه Caddy در `deployment/Caddyfile.example` قرار دارد. نام دامنه واقعی باید پیش از ساخت نهایی تعیین شود.

## تنظیمات پیش از استقرار

1. `.env.production.example` را به `.env.production` کپی کنید و دسترسی فایل را به مالک محدود کنید.
2. `FRONTEND_URL` و `PAYMENT_CALLBACK_BASE_URL` را برابر origin HTTPS رداستون قرار دهید.
3. رمز مستقل PostgreSQL با حروف و اعداد و `SESSION_SECRET` تصادفی حداقل ۳۲ کاراکتری بسازید. برای رمز دیتابیس از نویسه‌های نیازمند URL encoding استفاده نکنید.
4. ایمیل و رمز مدیر نخست را در `ADMIN_BOOTSTRAP_EMAIL` و `ADMIN_BOOTSTRAP_PASSWORD` تنظیم کنید. رمز مدیر باید حداقل ۱۲ کاراکتر با حرف بزرگ، کوچک و رقم داشته باشد.
5. شناسه پذیرنده و آدرس callback اختصاصی رداستون را در درگاه انتخابی تنظیم کنید. فعال شدن پرداخت واقعی به تأیید درگاه و تنظیمات واقعی وابسته است.
6. مقصد webhook بازیابی رمز و outbox و secrets آن‌ها را برای رداستون تنظیم کنید.
7. قیمت، موجودی، تصاویر و شرایط ارسال دستگاه‌ها و قطعات را در پنل مدیریت ثبت و تأیید کنید. قیمت نمونه به‌عنوان قیمت فروش واقعی وارد نشده است.

## فرمان‌های مرحله استقرار

پس از انتقال سورس به `/opt/redstone` و تنظیم secretها، فرمان‌های زیر روی سرور اجرا می‌شوند.

```bash
docker compose --env-file .env.production -f docker-compose.production.yml config --quiet
docker compose --env-file .env.production -f docker-compose.production.yml build
docker compose --env-file .env.production -f docker-compose.production.yml up -d postgres
docker compose --env-file .env.production -f docker-compose.production.yml run --rm backend node ./node_modules/typeorm/cli.js migration:run -d dist/data-source.js
docker compose --env-file .env.production -f docker-compose.production.yml up -d
curl --fail http://127.0.0.1:3100/api/health/ready
```

پس از تأیید health، virtual host دامنه رداستون را به proxy اضافه کنید، اعتبار تنظیمات proxy را بررسی کنید و سپس آن را reload کنید. برای releaseهای بعدی پیش از migration از دیتابیس رداستون بکاپ بگیرید.

## آزمون پذیرش

- ثبت‌نام مشتری تازه، ورود و خروج و بازیابی رمز
- ایجاد دستگاه و قطعه با SKU مستقل، قیمت، عکس و موجودی در `/admin`
- نمایش قیمت و موجودی در `/shop` و صفحه محصول
- سبد خرید، آدرس، quote سفارش، پرداخت sandbox و برگشت callback
- تطبیق موجودی و سفارش پس از پرداخت و مشاهده پرداخت در پنل مدیر
- پیام فرم تماس و پاسخ مدیر در حساب مشتری
- بررسی HTTPS، sitemap، canonical و دسترسی محافظت‌شده پنل مدیریت

## نگهداری

از volume دیتابیس و آپلودهای رداستون بکاپ مستقل بگیرید. توقف سرویس‌ها با پروژه Compose رداستون انجام شود. دامنه، secretها، پذیرنده پرداخت و اطلاعات کاربران ارویکو در تنظیمات رداستون استفاده نشوند.
