import { apiClient } from "./api-client";

export type SupportMessage = { id: string; subject: string; body: string; createdAt: string; readAt: string | null; recipientName?: string; recipientEmail?: string };
export type MessagePage = { messages: SupportMessage[]; hasMore: boolean };
export type MessageRecipient = { id: string; fullName: string; email: string; phone: string | null };
export const messageDate = (value: string) => new Date(value).toLocaleString("fa-IR", { dateStyle: "medium", timeStyle: "short" });
export const supportRequest = <T>(path: string, method: string, body?: unknown) => apiClient<T>(path, { method, headers: { "Content-Type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
