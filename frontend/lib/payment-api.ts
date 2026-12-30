import { apiClient } from "./api-client";
import type { components } from "./generated/api-schema";
import {
  normalizeGatewayRedirect,
  type GatewayRedirect,
} from "./checkout-flow";

export type PaymentProvider = "sep" | "zarinpal";
export type PaymentGateway = {
  id: PaymentProvider;
  label: string;
  enabled: boolean;
  environment: "sandbox" | "production";
};
export type SepGatewayConfig = PaymentGateway;

export type PaymentConfig = {
  defaultGateway: PaymentProvider | null;
  gateways: PaymentGateway[];
};

type StartPaymentContract =
  components["schemas"]["StartPaymentResponseDto"];
type ResumePaymentContract =
  components["schemas"]["ResumePaymentResponseDto"];

export type StartSepPaymentResponse = Omit<
  StartPaymentContract,
  "provider" | "redirect"
> & {
  provider: PaymentProvider;
  redirect: GatewayRedirect;
};


export type ResumeSepPaymentResponse = Omit<
  ResumePaymentContract,
  "provider" | "redirect"
> & {
  provider: PaymentProvider;
  redirect: GatewayRedirect;
  state: "resumed";
};

export async function getPaymentConfig(): Promise<PaymentConfig> {
  const response = await apiClient<PaymentConfig>("payments/config");
  return {
    defaultGateway: response.defaultGateway === "sep" || response.defaultGateway === "zarinpal" ? response.defaultGateway : null,
    gateways: Array.isArray(response.gateways)
      ? response.gateways.filter(
          (gateway): gateway is PaymentGateway => gateway?.id === "sep" || gateway?.id === "zarinpal",
        )
      : [],
  };
}

export async function startSepPayment(
  orderId: string,
): Promise<StartSepPaymentResponse> {
  const response = await apiClient<StartSepPaymentResponse>(
    `payments/sep/start/${encodeURIComponent(orderId)}`,
    { method: "POST" },
  );
  return {
    ...response,
    provider: "sep",
    redirect: normalizeGatewayRedirect(response.redirect),
  };
}

export async function startOrderPayment(orderId: string): Promise<StartSepPaymentResponse> {
  const response = await apiClient<StartSepPaymentResponse>(
    `payments/orders/${encodeURIComponent(orderId)}/start`, { method: "POST" },
  );
  return { ...response, redirect: normalizeGatewayRedirect(response.redirect) };
}

export async function resumeOrderPayment(
  orderId: string,
): Promise<ResumeSepPaymentResponse> {
  const response = await apiClient<ResumeSepPaymentResponse>(
    `payments/orders/${encodeURIComponent(orderId)}/resume`,
    { cache: "no-store" },
  );
  return {
    ...response,
    state: "resumed",
    redirect: normalizeGatewayRedirect(response.redirect),
  };
}

export async function retryOrderPayment(
  orderId: string,
): Promise<StartSepPaymentResponse> {
  const response = await apiClient<StartSepPaymentResponse>(
    `payments/orders/${encodeURIComponent(orderId)}/retry`,
    { method: "POST" },
  );
  return {
    ...response,
    redirect: normalizeGatewayRedirect(response.redirect),
  };
}

export function submitPaymentRedirect(redirect: GatewayRedirect): void {
  const normalized = normalizeGatewayRedirect(redirect);
  const target = new URL(normalized.url, window.location.origin);
  const isLocalHttp =
    target.protocol === "http:" &&
    ["localhost", "127.0.0.1", "::1"].includes(target.hostname);
  if (target.protocol !== "https:" && !isLocalHttp) {
    throw new Error("INVALID_GATEWAY_URL");
  }
  if (!isLocalHttp && !["sep.shaparak.ir", "neo-pg.sep.ir", "payment.zarinpal.com", "sandbox.zarinpal.com"].includes(target.hostname.toLowerCase())) {
    throw new Error("INVALID_GATEWAY_URL");
  }
  if (target.username || target.password || (target.port && target.port !== "443" && !isLocalHttp)) throw new Error("INVALID_GATEWAY_URL");

  if (normalized.method === "GET") {
    window.location.assign(target.toString());
    return;
  }

  const form = document.createElement("form");
  form.method = "POST";
  form.action = target.toString();
  form.style.display = "none";
  form.acceptCharset = "UTF-8";
  for (const [name, value] of Object.entries(normalized.fields)) {
    const input = document.createElement("input");
    input.type = "hidden";
    input.name = name;
    input.value = value;
    form.appendChild(input);
  }
  document.body.appendChild(form);
  form.submit();
}
