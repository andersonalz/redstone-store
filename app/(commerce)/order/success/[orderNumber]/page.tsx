import { redirect, notFound } from "next/navigation";
import { requireServerUser } from "@/lib/auth";
import { sanitizeOrderNumber } from "@/lib/order-api";

export const dynamic = "force-dynamic";

type SuccessPageProps = {
  params: Promise<{ orderNumber: string }>;
};

export default async function SuccessPage({ params }: SuccessPageProps) {
  const orderNumber = sanitizeOrderNumber((await params).orderNumber);
  if (!orderNumber) notFound();
  await requireServerUser(`/order/success/${encodeURIComponent(orderNumber)}`);
  redirect(`/payment/result?orderNumber=${encodeURIComponent(orderNumber)}`);
}
