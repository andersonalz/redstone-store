import { requireServerAdmin } from "@/lib/auth";
import AdminSidebar from "../AdminSidebar";
import ContentWorkspace from "./ContentWorkspace";
export const dynamic="force-dynamic";
export const metadata={title:"مدیریت محتوای سایت",robots:{index:false,follow:false}};
export default async function ContentPage(){await requireServerAdmin("/admin/content");return <div className="admin-layout site-container"><AdminSidebar/><ContentWorkspace/></div>;}
