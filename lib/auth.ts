import { apiServer } from "@/lib/api-server";
import { redirect } from "next/navigation";

export type AuthUser = {
  id: string;
  email: string;
  fullName: string;
  phone: string | null;
  role: "admin" | "customer";
};

type MeResponse = { user?: AuthUser | null } | AuthUser | null;

/** Reads only the shared HttpOnly NestJS session; Frontend never queries a user table. */
export async function getServerUser(): Promise<AuthUser | null> {
  const result = await apiServer<MeResponse>("auth/me");
  if (!result) return null;
  if ("user" in result) return result.user ?? null;
  return result as AuthUser;
}

export async function requireServerUser(returnTo: string): Promise<AuthUser> {
  const user = await getServerUser();
  if (!user) redirect(`/login?returnTo=${encodeURIComponent(safeReturnTo(returnTo))}`);
  return user;
}

export async function requireServerAdmin(returnTo = "/admin"): Promise<AuthUser> {
  const user = await requireServerUser(returnTo);
  if (user.role !== "admin") redirect("/account");
  return user;
}

export function safeReturnTo(value: string | null | undefined): string {
  if (!value || !value.startsWith("/") || value.startsWith("//")) return "/account";
  try {
    const parsed = new URL(value, "https://redstone.local");
    return parsed.origin === "https://redstone.local" ? `${parsed.pathname}${parsed.search}` : "/";
  } catch {
    return "/";
  }
}
