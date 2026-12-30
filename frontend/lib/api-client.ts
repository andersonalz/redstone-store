import {
  CSRF_HEADER_NAME,
  getCsrfToken,
  invalidateCsrfToken,
  isCsrfInvalidResponse,
  refreshCsrfToken,
} from "./csrf-client";

/** All browser-side calls go through this helper. In production Next proxies /api to NestJS,
 * keeping HttpOnly session cookies same-site while the API remains independently deployable. */
export class ApiError extends Error {
  constructor(public readonly status: number, message: string, public readonly body?: unknown) {
    super(message);
    this.name = "ApiError";
  }
}

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

function methodOf(init: RequestInit): string {
  return (init.method ?? "GET").toUpperCase();
}

function invalidatesCsrfAfterSuccess(path: string): boolean {
  return [
    "/api/auth/login",
    "/api/auth/register",
    "/api/auth/logout",
  ].includes(path);
}

export { invalidateCsrfToken } from "./csrf-client";

export async function apiFetch(
  input: string,
  init: RequestInit = {},
  upload?: { form: FormData; onProgress: (percent: number) => void },
): Promise<Response> {
  const path = input.startsWith('/api/') ? input : `/api/${input.replace(/^\//, '')}`;
  const method = methodOf(init);
  const unsafe = !SAFE_METHODS.has(method);
  const headers = new Headers(init.headers);
  if (!headers.has("Accept")) headers.set("Accept", "application/json");

  let response: Response;
  try {
    if (unsafe) headers.set(CSRF_HEADER_NAME, await getCsrfToken());
    const request = () => upload
      ? sendUpload(path, method, headers, upload.form, upload.onProgress)
      : fetch(path, {
        ...init,
        method,
        credentials: "include",
        headers,
      });
    response = await request();
    if (unsafe && (await isCsrfInvalidResponse(response))) {
      headers.set(CSRF_HEADER_NAME, await refreshCsrfToken());
      response = await request();
    }
  } catch (cause) {
    throw new ApiError(0, "اطلاعات از سرور دریافت نشد", cause);
  }

  if (unsafe && response.ok && invalidatesCsrfAfterSuccess(path)) {
    invalidateCsrfToken();
  }
  return response;
}

function sendUpload(
  path: string,
  method: string,
  headers: Headers,
  form: FormData,
  onProgress: (percent: number) => void,
): Promise<Response> {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.upload.onprogress = ({ lengthComputable, loaded, total }) => {
      if (lengthComputable && total > 0) onProgress(Math.floor(loaded / total * 100));
    };
    request.upload.onload = () => onProgress(100);
    request.onerror = request.onabort = request.ontimeout = () => reject(new Error("Upload interrupted"));
    request.onload = () => {
      try {
        const hasBody = ![204, 205, 304].includes(request.status);
        resolve(new Response(hasBody ? request.responseText : null, { status: request.status }));
      } catch (error) {
        reject(error);
      }
    };
    request.open(method, path);
    request.withCredentials = true;
    headers.forEach((value, name) => request.setRequestHeader(name, value));
    onProgress(0);
    request.send(form);
  });
}

export async function apiClient<T>(input: string, init: RequestInit = {}): Promise<T> {
  const response = await apiFetch(input, init);
  const body = await response.json().catch(() => null) as { message?: string; error?: string } | null;
  if (!response.ok) throw new ApiError(response.status, body?.message ?? body?.error ?? "خطا در دریافت اطلاعات فروشگاه", body);
  return body as T;
}
