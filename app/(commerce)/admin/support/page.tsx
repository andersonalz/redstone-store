import type { Metadata } from "next";
import { requireServerAdmin } from "@/lib/auth";
import SupportInbox from "./SupportInbox";

export const metadata: Metadata = { title: "پیام‌ها و درخواست‌ها", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

export default async function AdminSupportPage() {
  await requireServerAdmin("/admin/support");
  return <SupportInbox />;
}
