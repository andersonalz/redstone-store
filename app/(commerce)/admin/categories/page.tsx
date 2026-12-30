import type { Metadata } from "next";
import { requireServerAdmin } from "@/lib/auth";
import AdminSidebar from "../AdminSidebar";
import CategoryManager from "./CategoryManager";
export const metadata: Metadata = { title: "دسته‌بندی محصولات", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";
export default async function CategoriesPage() {
  await requireServerAdmin("/admin/categories");
  return <div className="admin-layout site-container"><AdminSidebar /><CategoryManager /></div>;
}
