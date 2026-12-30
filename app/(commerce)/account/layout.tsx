import type { ReactNode } from "react";
import { requireServerUser } from "@/lib/auth";
import AccountNavigation from "./AccountNavigation";

export default async function AccountLayout({ children }: { children: ReactNode }) {
  await requireServerUser("/account");
  return (
    <div className="account-shell site-container">
      <div className="account-grid">
        <AccountNavigation />
        <div className="account-content">{children}</div>
      </div>
    </div>
  );
}
