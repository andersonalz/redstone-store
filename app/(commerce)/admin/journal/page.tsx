import { requireServerAdmin } from "@/lib/auth";
import AdminSidebar from "../AdminSidebar";
import JournalWorkspace from "./JournalWorkspace";
export const dynamic="force-dynamic";
export const metadata={title:"مدیریت مجله",robots:{index:false,follow:false}};
export default async function Page(){await requireServerAdmin("/admin/journal");return <div className="admin-layout site-container"><AdminSidebar/><JournalWorkspace/></div>;}
