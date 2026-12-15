import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { parseBdPhone, isValidBdPhone } from "@/lib/phone";
import {
  DRAFT_CLEARED_EVENT,
  DRAFT_ORDER_SESSION_KEY,
  DRAFT_TOKEN_SESSION_KEY,
  __resetDraftSessionMemoryForTests,
  getOrCreateDraftSession,
  rotateDraftSession,
  saveDraftOrderId,
} from "@/lib/storefront-draft";

describe("Phone Validation & Incomplete Order Sync Logic", () => {
  it("validates and normalizes valid Bangladeshi mobile numbers", () => {
    // 11-digit local format
    const res1 = parseBdPhone("01712345678");
    expect(res1.isValid).toBe(true);
    expect(res1.local).toBe("01712345678");
    expect(res1.normalized).toBe("+8801712345678");

    // 10-digit without leading 0
    const res2 = parseBdPhone("1812345678");
    expect(res2.isValid).toBe(true);
    expect(res2.local).toBe("01812345678");
    expect(res2.normalized).toBe("+8801812345678");

    // 13-digit with 88 prefix
    const res3 = parseBdPhone("8801912345678");
    expect(res3.isValid).toBe(true);
    expect(res3.local).toBe("01912345678");
    expect(res3.normalized).toBe("+8801912345678");

    // With spaces and dashes
    const res4 = parseBdPhone("+880 1312-345678");
    expect(res4.isValid).toBe(true);
    expect(res4.local).toBe("01312345678");
    expect(res4.normalized).toBe("+8801312345678");
  });

  it("rejects incomplete or invalid phone numbers to prevent premature auto-sync", () => {
    // Incomplete phone while typing
    expect(isValidBdPhone("017")).toBe(false);
    expect(isValidBdPhone("01712")).toBe(false);
    expect(isValidBdPhone("0171234567")).toBe(false); // 10 digits starting with 01

    // Invalid operators (010, 011, 012 are invalid in BD)
    expect(isValidBdPhone("01012345678")).toBe(false);
    expect(isValidBdPhone("01112345678")).toBe(false);
    expect(isValidBdPhone("01212345678")).toBe(false);

    // Empty and letters
    expect(isValidBdPhone("")).toBe(false);
    expect(isValidBdPhone("abcdefghijk")).toBe(false);
  });

  it("verifies hash-based form change detection ignores redundant spaces", () => {
    const computeHash = (data: {
      phone: string;
      name: string;
      address: string;
      note: string;
      zone: string;
      items: Array<{ pid: string; vid: string; q: number; pr: number }>;
    }) =>
      JSON.stringify({
        p: data.phone,
        n: data.name.trim(),
        a: data.address.trim(),
        no: data.note.trim(),
        z: data.zone,
        i: data.items,
      });

    const baseData = {
      phone: "+8801712345678",
      name: "Abdur Rahim",
      address: "Dhanmondi, Dhaka",
      note: "Urgent",
      zone: "inside_dhaka",
      items: [{ pid: "p1", vid: "v1", q: 1, pr: 500 }],
    };

    const hash1 = computeHash(baseData);
    // Same data with whitespace padding
    const hash2 = computeHash({
      ...baseData,
      name: "  Abdur Rahim  ",
      address: " Dhanmondi, Dhaka ",
      note: " Urgent ",
    });

    expect(hash1).toBe(hash2);

    // Data changed (different address)
    const hash3 = computeHash({
      ...baseData,
      address: "Gulshan, Dhaka",
    });

    expect(hash1).not.toBe(hash3);
  });
});

describe("Shared Storefront Draft Session Coordination", () => {
  const originalWindow = (globalThis as any).window;
  const originalCustomEvent = (globalThis as any).CustomEvent;

  function installMockBrowser(options?: { throwStorage?: boolean }) {
    const storageMap = new Map<string, string>();
    const listeners = new Map<string, Array<(ev: any) => void>>();

    class MockCustomEvent {
      type: string;
      detail: any;
      constructor(type: string, init?: { detail?: any }) {
        this.type = type;
        this.detail = init?.detail;
      }
    }

    (globalThis as any).CustomEvent = MockCustomEvent;
    (globalThis as any).window = {
      sessionStorage: options?.throwStorage
        ? {
            getItem() {
              throw new Error("Restricted");
            },
            setItem() {
              throw new Error("Restricted");
            },
            removeItem() {
              throw new Error("Restricted");
            },
          }
        : {
            getItem: (k: string) => storageMap.get(k) ?? null,
            setItem: (k: string, v: string) => {
              storageMap.set(k, v);
            },
            removeItem: (k: string) => {
              storageMap.delete(k);
            },
          },
      dispatchEvent: (ev: any) => {
        for (const fn of listeners.get(ev.type) || []) {
          fn(ev);
        }
        return true;
      },
      addEventListener: (type: string, fn: (ev: any) => void) => {
        const list = listeners.get(type) || [];
        list.push(fn);
        listeners.set(type, list);
      },
      removeEventListener: (type: string, fn: (ev: any) => void) => {
        const list = listeners.get(type) || [];
        listeners.set(
          type,
          list.filter((item) => item !== fn)
        );
      },
    };

    return { storageMap, listeners };
  }

  beforeEach(() => {
    __resetDraftSessionMemoryForTests();
  });

  afterEach(() => {
    (globalThis as any).window = originalWindow;
    (globalThis as any).CustomEvent = originalCustomEvent;
    vi.restoreAllMocks();
  });

  it("creates and persists a stable draftToken across repeated calls in the same session", () => {
    const { storageMap } = installMockBrowser();

    const first = getOrCreateDraftSession();
    const second = getOrCreateDraftSession();

    expect(first.draftToken).toMatch(/^[0-9a-f-]{36}$/i);
    expect(second.draftToken).toBe(first.draftToken);
    expect(storageMap.get(DRAFT_TOKEN_SESSION_KEY)).toBe(first.draftToken);
  });

  it("rejects stale saveDraftOrderId calls after rotateDraftSession rotates the token", () => {
    const { storageMap } = installMockBrowser();
    const clearedEvents: any[] = [];
    (globalThis as any).window.addEventListener(DRAFT_CLEARED_EVENT, (ev: any) => {
      clearedEvents.push(ev.detail);
    });

    const initial = getOrCreateDraftSession();
    const nextToken = rotateDraftSession("checkout_submit");

    expect(nextToken).not.toBe(initial.draftToken);
    expect(storageMap.has(DRAFT_ORDER_SESSION_KEY)).toBe(false);
    expect(clearedEvents).toHaveLength(1);
    expect(clearedEvents[0]).toEqual({
      reason: "checkout_submit",
      nextDraftToken: nextToken,
    });

    // Late response from pre-submit incomplete sync using the old draftToken must be ignored
    const saved = saveDraftOrderId("aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee", initial.draftToken);
    expect(saved).toBe(false);
    expect(storageMap.has(DRAFT_ORDER_SESSION_KEY)).toBe(false);

    // Response matching the active draftToken is accepted
    const savedCurrent = saveDraftOrderId("11111111-2222-4333-8444-555555555555", nextToken);
    expect(savedCurrent).toBe(true);
    expect(storageMap.get(DRAFT_ORDER_SESSION_KEY)).toBe("11111111-2222-4333-8444-555555555555");
  });

  it("falls back safely to in-memory state when sessionStorage throws", () => {
    installMockBrowser({ throwStorage: true });

    const s1 = getOrCreateDraftSession();
    expect(s1.draftToken).toMatch(/^[0-9a-f-]{36}$/i);

    const saved = saveDraftOrderId("22222222-3333-4444-8555-666666666666", s1.draftToken);
    expect(saved).toBe(true);

    const s2 = getOrCreateDraftSession();
    expect(s2.orderId).toBe("22222222-3333-4444-8555-666666666666");
    expect(s2.draftToken).toBe(s1.draftToken);
  });
});
