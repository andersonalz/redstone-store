import { apiClient } from "./api-client";

export type AuthUser = {
  id: string;
  email: string;
  fullName: string;
  phone: string | null;
  role: "admin" | "customer";
};

type AuthResponse = { user: AuthUser };

export function login(input: {
  email: string;
  password: string;
}): Promise<AuthResponse> {
  return apiClient<AuthResponse>("auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export function register(input: {
  email: string;
  fullName: string;
  phone?: string;
  password: string;
}): Promise<AuthResponse> {
  const phone = input.phone?.trim() || undefined;
  return apiClient<AuthResponse>("auth/register", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...input, phone }),
  });
}

export function logout(): Promise<{ ok: true }> {
  return apiClient<{ ok: true }>("auth/logout", { method: "POST" });
}

export function requestPasswordReset(email: string): Promise<{ ok: true; devResetToken?: string }> {
  return apiClient("auth/password-reset/request", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email }),
  });
}

export function confirmPasswordReset(token: string, password: string): Promise<{ ok: true }> {
  return apiClient("auth/password-reset/confirm", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token, password }),
  });
}

export type AccountProfile = {
  fullName: string;
  email: string;
  phone: string | null;
};

export function updateAccountProfile(input: { fullName: string; phone?: string }): Promise<AccountProfile> {
  return apiClient<AccountProfile>("account/profile", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function getCurrentUser(): Promise<AuthUser | null> {
  const response = await apiClient<{ user?: AuthUser | null }>("auth/me", {
    cache: "no-store",
  });
  return response.user ?? null;
}
