import { cookies } from "next/headers";

const apiUrl = () => (process.env.BACKEND_URL ?? "http://127.0.0.1:3101").replace(/\/$/, "");

export type ApiServerResult<T> =
  | { ok: true; data: T; status: number }
  | { ok: false; kind: "http"; status: number }
  | { ok: false; kind: "unavailable"; status: 0 };

export class BackendUnavailableError extends Error {
  constructor() {
    super("اطلاعات از سرور دریافت نشد");
    this.name = "BackendUnavailableError";
  }
}

export async function apiServerResult<T>(
  path: string,
  init: RequestInit = {},
): Promise<ApiServerResult<T>> {
  const cookie = (await cookies()).toString();
  try {
    const response = await fetch(`${apiUrl()}/api/${path.replace(/^\//, "")}`, {
      ...init,
      headers: { cookie, accept: "application/json", ...init.headers },
      cache: "no-store",
      signal: init.signal ?? AbortSignal.timeout(8_000),
    });
    if (!response.ok) return { ok: false, kind: "http", status: response.status };
    return { ok: true, data: await response.json() as T, status: response.status };
  } catch {
    return { ok: false, kind: "unavailable", status: 0 };
  }
}

export async function apiServer<T>(path: string, init: RequestInit = {}): Promise<T | null> {
  const result = await apiServerResult<T>(path, init);
  if (result.ok) return result.data;
  if (result.kind === "unavailable" || result.status >= 500) {
    throw new BackendUnavailableError();
  }
  return null;
}
