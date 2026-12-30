import { requireServerAdmin } from "@/lib/auth";
import AdminSidebar from "../AdminSidebar";
import CartsWorkspace from "./CartsWorkspace";
export const dynamic = "force-dynamic";
export const metadata = { title: "سبدهای خرید ناتمام", robots: { index: false, follow: false } };
export default async function CartsPage() { await requireServerAdmin("/admin/carts"); return <div className="admin-layout site-container"><AdminSidebar /><CartsWorkspace /></div>; }
