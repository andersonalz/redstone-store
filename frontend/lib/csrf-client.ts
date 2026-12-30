import type { components } from "./generated/api-schema";

type CsrfTokenResponse = components["schemas"]["CsrfTokenResponseDto"];

const CSRF_ENDPOINT = "/api/security/csrf";
export const CSRF_HEADER_NAME = "X-CSRF-Token";

let cachedToken: string | null = null;
let pendingTokenRequest: Promise<string> | null = null;

export class CsrfClientError extends Error {
  constructor(
    public readonly status: number,
    public readonly body?: unknown,
  ) {
    super("دریافت توکن امنیتی درخواست انجام نشد.");
    this.name = "CsrfClientError";
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function invalidateCsrfToken(): void {
  cachedToken = null;
  pendingTokenRequest = null;
}

export async function getCsrfToken(): Promise<string> {
  if (cachedToken) return cachedToken;
  if (pendingTokenRequest) return pendingTokenRequest;

  pendingTokenRequest = fetch(CSRF_ENDPOINT, {
    method: "GET",
    credentials: "include",
    cache: "no-store",
    headers: { Accept: "application/json" },
  })
    .then(async (response) => {
      const body = (await response.json().catch(() => null)) as
        | CsrfTokenResponse
        | null;
      if (!response.ok || !body || typeof body.token !== "string") {
        throw new CsrfClientError(response.status, body);
      }
      cachedToken = body.token;
      return body.token;
    })
    .finally(() => {
      pendingTokenRequest = null;
    });

  return pendingTokenRequest;
}

export async function refreshCsrfToken(): Promise<string> {
  invalidateCsrfToken();
  return getCsrfToken();
}

export async function isCsrfInvalidResponse(
  response: Response,
): Promise<boolean> {
  if (response.status !== 401) return false;
  const body = await response.clone().json().catch(() => null);
  return isRecord(body) && body.code === "CSRF_INVALID";
}
