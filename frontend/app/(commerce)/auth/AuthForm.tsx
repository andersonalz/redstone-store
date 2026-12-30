"use client";

import { Eye, EyeOff, LockKeyhole, Mail, Phone, UserRound } from "lucide-react";
import Link from "next/link";
import { FormEvent, useState } from "react";
import { login, register } from "@/lib/auth-api";

type AuthFormProps = {
  mode: "login" | "register";
  returnTo: string;
};

export default function AuthForm({ mode, returnTo }: AuthFormProps) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [showPassword, setShowPassword] = useState(false);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setPending(true);
    setError("");
    const form = new FormData(event.currentTarget);
    const password = String(form.get("password") ?? "");
    const confirmPassword = String(form.get("confirmPassword") ?? "");
    if (mode === "register" && password !== confirmPassword) {
      setError("تکرار رمز عبور با رمز اصلی یکسان نیست.");
      setPending(false);
      return;
    }

    try {
      const email = String(form.get("email") ?? "");
      if (mode === "login") {
        const response = await login({ email, password });
        window.location.assign(response.user.role === "admin" ? "/admin" : returnTo);
      } else {
        await register({
          email,
          fullName: String(form.get("fullName") ?? ""),
          phone: String(form.get("phone") ?? ""),
          password,
        });
        window.location.assign(returnTo);
      }
    } catch (submitError) {
      setError(
        submitError instanceof Error
          ? submitError.message
          : "خطایی در ارتباط با فروشگاه رخ داد.",
      );
      setPending(false);
    }
  };

  return (
    <form id={mode === "register" ? "registration-form" : "login-form"} className="auth-form" method="post" autoComplete="on" onSubmit={submit}>
      {mode === "register" && (
        <label>
          <span>نام و نام خانوادگی</span>
          <span className="auth-input">
            <UserRound size={18} />
            <input
              name="fullName"
              required
              minLength={2}
              autoComplete="name"
              placeholder="مثلاً پویا فرهادی"
            />
          </span>
        </label>
      )}
      <label>
        <span>ایمیل</span>
        <span className="auth-input">
          <Mail size={18} />
          <input
            id="email"
            name="email"
            type="email"
            required
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            dir="ltr"
            placeholder="name@example.com"
          />
        </span>
      </label>
      {mode === "register" && (
        <label>
          <span>شماره موبایل <small>اختیاری در این مرحله</small></span>
          <span className="auth-input">
            <Phone size={18} />
            <input
              name="phone"
              inputMode="tel"
              autoComplete="tel"
              dir="ltr"
              placeholder="09121234567"
            />
          </span>
        </label>
      )}
      <label>
        <span>رمز عبور</span>
        <span className="auth-input">
          <LockKeyhole size={18} />
          <input
            id={mode === "register" ? "new-password" : "current-password"}
            name="password"
            autoCapitalize="none"
            spellCheck={false}
            {...(mode === "register" ? { passwordrules: "minlength: 8; required: lower; required: upper; required: digit;" } : {})}
            pattern={mode === "register" ? "(?=.*[a-zA-Z])(?=.*[0-9]).{8,}" : undefined}
            type={showPassword ? "text" : "password"}
            required
            minLength={8}
            autoComplete={mode === "login" ? "current-password" : "new-password"}
            dir="ltr"
            placeholder="حداقل ۸ کاراکتر، شامل حرف و عدد"
          />
          <button
            type="button"
            className="auth-password-toggle"
            aria-label={showPassword ? "پنهان کردن رمز" : "نمایش رمز"}
            onClick={() => setShowPassword((current) => !current)}
          >
            {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
          </button>
        </span>
      </label>
      {mode === "register" && (
        <label>
          <span>تکرار رمز عبور</span>
          <span className="auth-input">
            <LockKeyhole size={18} />
            <input
              id="confirm-password"
              name="confirmPassword"
              autoCapitalize="none"
              spellCheck={false}
              type={showPassword ? "text" : "password"}
              required
              minLength={8}
              autoComplete="new-password"
              dir="ltr"
              placeholder="رمز عبور را دوباره وارد کنید"
            />
          </span>
        </label>
      )}

      {mode === "login" && <p className="auth-switch"><Link href="/forgot-password">رمز عبور را فراموش کرده‌اید؟</Link></p>}

      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}

      <button
        className="button button-primary button-large button-block"
        type="submit"
        disabled={pending}
      >
        {pending
          ? "کمی صبر کنید…"
          : mode === "login"
            ? "ورود به حساب"
            : "ساخت حساب کاربری"}
      </button>

      <p className="auth-switch">
        {mode === "login" ? "هنوز حساب نداری؟" : "قبلاً حساب ساخته‌ای؟"}{" "}
        <Link
          href={`${mode === "login" ? "/register" : "/login"}?returnTo=${encodeURIComponent(returnTo)}`}
        >
          {mode === "login" ? "ثبت‌نام" : "ورود"}
        </Link>
      </p>
    </form>
  );
}
