import type { Metadata } from "next";
import { requireServerUser } from "@/lib/auth";
import AddressesClient from "./AddressesClient";

export const metadata: Metadata = { title: "آدرس‌های من", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

export default async function AddressesPage() {
  await requireServerUser("/account/addresses");
  return <AddressesClient />;
}
