import type { Metadata } from "next";
import { requireServerUser } from "@/lib/auth";
import MessagesClient from "./MessagesClient";
export const metadata: Metadata = { title: "صندوق پیام", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";
export default async function MessagesPage() {
  await requireServerUser("/account/messages");
  return <MessagesClient />;
}
