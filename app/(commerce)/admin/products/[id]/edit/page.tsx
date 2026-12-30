import AdminSidebar from "../../../AdminSidebar";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requireServerAdmin } from "@/lib/auth";
import { apiServer } from "@/lib/api-server";
import type { AdminProduct } from "@/lib/admin-api";
import ProductForm from "../../ProductForm";

export const metadata: Metadata = { title: "ویرایش محصول | پنل مدیریت", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

export default async function EditAdminProductPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const productId = Number(id);
  if (!Number.isInteger(productId) || productId <= 0) notFound();
  await requireServerAdmin(`/admin/products/${productId}/edit`);
  const product = await apiServer<AdminProduct>(`admin/products/${productId}`);
  if (!product) notFound();
  return <div className="admin-layout site-container admin-subpage"><AdminSidebar /><div className="admin-main"><ProductForm initialProduct={product} /></div></div>;
}
