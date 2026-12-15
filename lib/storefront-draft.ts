"use client";

export const DRAFT_ORDER_SESSION_KEY = "gur_draft_order_id";
export const DRAFT_TOKEN_SESSION_KEY = "gur_draft_token";

export const DRAFT_UPDATED_EVENT = "gur:draft-updated";
export const DRAFT_CLEARED_EVENT = "gur:draft-cleared";
export const DRAFT_SUBMITTING_EVENT = "gur:draft-submitting";

export type DraftClearReason = "checkout_submit" | "phone_help_submit";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

let memoryOrderId: string | null = null;
let memoryDraftToken: string | null = null;

export function isValidDraftUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_REGEX.test(value.trim());
}

export function generateDraftToken(): string {
  if (typeof globalThis !== "undefined" && globalThis.crypto) {
    if (typeof globalThis.crypto.randomUUID === "function") {
      return globalThis.crypto.randomUUID();
    }
    if (typeof globalThis.crypto.getRandomValues === "function") {
      const bytes = new Uint8Array(16);
      globalThis.crypto.getRandomValues(bytes);
      bytes[6] = (bytes[6] & 0x0f) | 0x40;
      bytes[8] = (bytes[8] & 0x3f) | 0x80;
      const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
      return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
    }
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

function safeReadSessionStorage(key: string): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeWriteSessionStorage(key: string, value: string): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(key, value);
  } catch {
    // Fallback to in-memory refs when sessionStorage is restricted
  }
}

function safeRemoveSessionStorage(key: string): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.removeItem(key);
  } catch {
    // Safe ignore
  }
}

export function getOrCreateDraftSession(): { orderId: string | null; draftToken: string } {
  if (typeof window === "undefined") {
    return { orderId: null, draftToken: "" };
  }

  const storedOrderId = safeReadSessionStorage(DRAFT_ORDER_SESSION_KEY);
  const orderId = isValidDraftUuid(storedOrderId)
    ? storedOrderId.trim()
    : isValidDraftUuid(memoryOrderId)
    ? memoryOrderId
    : null;
  memoryOrderId = orderId;

  const storedToken = safeReadSessionStorage(DRAFT_TOKEN_SESSION_KEY);
  let draftToken = isValidDraftUuid(storedToken)
    ? storedToken.trim()
    : isValidDraftUuid(memoryDraftToken)
    ? memoryDraftToken
    : "";

  if (!draftToken) {
    draftToken = generateDraftToken();
    memoryDraftToken = draftToken;
    safeWriteSessionStorage(DRAFT_TOKEN_SESSION_KEY, draftToken);
  } else {
    memoryDraftToken = draftToken;
  }

  return { orderId, draftToken };
}

export function saveDraftOrderId(orderId: string, expectedDraftToken?: string | null): boolean {
  if (typeof window === "undefined" || !isValidDraftUuid(orderId)) return false;

  const current = getOrCreateDraftSession();
  if (expectedDraftToken && current.draftToken && expectedDraftToken !== current.draftToken) {
    return false;
  }

  const cleanId = orderId.trim();
  memoryOrderId = cleanId;
  safeWriteSessionStorage(DRAFT_ORDER_SESSION_KEY, cleanId);

  window.dispatchEvent(
    new CustomEvent(DRAFT_UPDATED_EVENT, {
      detail: { orderId: cleanId, draftToken: current.draftToken },
    })
  );
  return true;
}

export function notifyDraftSubmitting(reason: DraftClearReason, draftToken?: string | null): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent(DRAFT_SUBMITTING_EVENT, {
      detail: { reason, draftToken: draftToken || memoryDraftToken },
    })
  );
}

export function rotateDraftSession(reason: DraftClearReason): string {
  memoryOrderId = null;
  const nextDraftToken = generateDraftToken();
  memoryDraftToken = nextDraftToken;

  if (typeof window !== "undefined") {
    safeRemoveSessionStorage(DRAFT_ORDER_SESSION_KEY);
    safeWriteSessionStorage(DRAFT_TOKEN_SESSION_KEY, nextDraftToken);
    window.dispatchEvent(
      new CustomEvent(DRAFT_CLEARED_EVENT, {
        detail: { reason, nextDraftToken },
      })
    );
  }

  return nextDraftToken;
}

/**
 * Test-only helper to reset module-level memory refs between unit tests.
 */
export function __resetDraftSessionMemoryForTests(): void {
  memoryOrderId = null;
  memoryDraftToken = null;
}
