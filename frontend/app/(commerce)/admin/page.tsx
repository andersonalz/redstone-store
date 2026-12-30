import type { Metadata } from "next";
import { requireServerAdmin } from "@/lib/auth";
import AdminDashboard from "./AdminDashboard";

export const metadata: Metadata = {
  title: "پنل مدیریت",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

export default async function AdminPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const { tab } = await searchParams;
  const initialTab = tab === "orders" || tab === "returns" || tab === "products" || tab === "payments" || tab === "financial" ? tab : "overview";
  const admin = await requireServerAdmin("/admin");
  return <AdminDashboard adminName={admin.fullName} initialTab={initialTab} />;
}
