import AdminSidebar from "../../AdminSidebar";
import type { Metadata } from "next";
import { requireServerAdmin } from "@/lib/auth";
import ProductForm from "../ProductForm";

export const metadata: Metadata = { title: "ساخت محصول | پنل مدیریت", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

export default async function NewAdminProductPage() {
  await requireServerAdmin("/admin/products/new");
  return <div className="admin-layout site-container admin-subpage"><AdminSidebar /><div className="admin-main"><ProductForm /></div></div>;
}
