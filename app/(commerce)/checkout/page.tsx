import type { Metadata } from "next";
import { requireServerUser } from "@/lib/auth";
import CheckoutClient from "./CheckoutClient";

export const metadata: Metadata = {
  title: "ثبت سفارش",
  robots: {
    index: false,
    follow: false,
  },
};

export const dynamic = "force-dynamic";

export default async function CheckoutPage() {
  const user = await requireServerUser("/checkout");
  return <CheckoutClient userId={user.id} />;
}
