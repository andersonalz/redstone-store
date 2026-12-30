"use client";

import { LogOut } from "lucide-react";
import { useState } from "react";
import { logout as logoutRequest } from "@/lib/auth-api";
import { announceCheckoutSessionClear } from "@/lib/checkout-session";
import { clearCartForLogout } from "@/lib/cart-sync";

export default function LogoutButton() {
  const [pending, setPending] = useState(false);

  const handleLogout = async () => {
    setPending(true);
    await logoutRequest().catch(() => null);
    announceCheckoutSessionClear();
    clearCartForLogout();
    window.location.assign("/");
  };

  return (
    <button
      type="button"
      className="account-logout"
      onClick={handleLogout}
      disabled={pending}
    >
      <LogOut size={17} />
      {pending ? "در حال خروج…" : "خروج"}
    </button>
  );
}
