import AdminSidebar from "../AdminSidebar";
import type { Metadata } from "next";
import { requireServerAdmin } from "@/lib/auth";
import IntegrationsForm from "./IntegrationsForm";

export const metadata: Metadata = { title: "درگاه پرداخت", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

export default async function IntegrationsPage() {
  await requireServerAdmin("/admin/integrations");
  return <div className="admin-layout site-container admin-subpage"><AdminSidebar /><div className="admin-main"><IntegrationsForm /></div></div>;
}
