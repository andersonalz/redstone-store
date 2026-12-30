"use client";

import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { Icon } from "@/components/Icon";
import { navigation, siteConfig } from "@/data/site";

export function Header() {
  const [open, setOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const pathname = usePathname();
  const menuRef = useRef<HTMLDivElement>(null);
  const menuTriggerRef = useRef<HTMLButtonElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const wasOpenRef = useRef(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 14);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    document.body.style.overflow = open ? "hidden" : "";
    menuRef.current?.toggleAttribute("inert", !open);

    if (open) {
      closeButtonRef.current?.focus();
    } else if (wasOpenRef.current) {
      menuTriggerRef.current?.focus();
    }

    wasOpenRef.current = open;

    const onKey = (event: KeyboardEvent) => {
      if (!open) return;

      if (event.key === "Escape") {
        setOpen(false);
        return;
      }

      if (event.key !== "Tab" || !menuRef.current) return;

      const focusable = Array.from(
        menuRef.current.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled])'
        )
      );

      if (focusable.length === 0) return;

      const first = focusable[0];
      const last = focusable[focusable.length - 1];

      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = "";
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <header className={`site-header ${scrolled ? "is-scrolled" : ""}`}>
      <div className="container header-inner">
        <a className="brand" href="/" aria-label="صفحه اصلی رداستون">
          <Image src="/images/brand/redstone-mark.svg" width={28} height={28} alt="" priority />
          <span className="brand-name" dir="ltr">{siteConfig.brand}</span>
        </a>

        <nav className="desktop-nav" aria-label="ناوبری اصلی">
          {navigation.map((item) => {
            const isActive = pathname === item.href || pathname.startsWith(`${item.href}/`);

            return (
            <a
              key={item.href}
              href={item.href}
              className={isActive ? "active" : ""}
              aria-current={isActive ? "page" : undefined}
            >
              {item.label}
            </a>
            );
          })}
        </nav>

        <div className="header-actions">
          <a className="button button-primary header-cta" href="/contact">دریافت مشاوره</a>
          <button ref={menuTriggerRef} className="icon-button menu-button" type="button" aria-label={open ? "بستن منو" : "باز کردن منو"} aria-expanded={open} aria-controls="mobile-menu" onClick={() => setOpen((value) => !value)}>
            <Icon name={open ? "close" : "menu"} size={21} />
          </button>
        </div>
      </div>

      <div className={`mobile-overlay ${open ? "open" : ""}`} onClick={() => setOpen(false)} aria-hidden={!open} />
      <div ref={menuRef} id="mobile-menu" className={`mobile-menu ${open ? "open" : ""}`} role="dialog" aria-modal={open || undefined} aria-hidden={!open}>
        <div className="mobile-menu-head">
          <span>منوی اصلی</span>
          <button ref={closeButtonRef} className="icon-button" type="button" onClick={() => setOpen(false)} aria-label="بستن منو"><Icon name="close" size={21} /></button>
        </div>
        <nav aria-label="ناوبری موبایل">
          {navigation.map((item) => <a key={item.href} href={item.href} onClick={() => setOpen(false)}>{item.label}<Icon name="arrow" size={18}/></a>)}
        </nav>
        <a href="/contact" className="button button-primary mobile-menu-cta" onClick={() => setOpen(false)}>دریافت مشاوره</a>
      </div>
    </header>
  );
}
