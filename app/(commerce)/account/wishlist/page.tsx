import type { Metadata } from "next";
import WishlistClient from "./WishlistClient";
import { requireServerUser } from "@/lib/auth";

export const metadata: Metadata = {
  title: "علاقه‌مندی‌ها",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

export default async function WishlistPage() {
  await requireServerUser("/account/wishlist");
  return <WishlistClient />;
}
