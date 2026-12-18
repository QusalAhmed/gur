import { getSupabaseAdmin } from "@/lib/supabase/admin";
import {
  createEmptyBdCourierRecord,
  parseBdCourierCheckResponse,
  type BdCourierConnectionResult,
  type BdCourierPlanResult,
  type BdCourierRecord,
} from "@/lib/bdcourier";

const DEFAULT_BD_COURIER_BASE_URL = "https://api.bdcourier.com";
const REQUEST_TIMEOUT_MS = 10_000;

export interface BdCourierResolvedConfig {
  enabled: boolean;
  apiKey: string;
  baseUrl: string;
}

export type FetchBdCourierResult =
  | {
      status: "ok";
      record: BdCourierRecord;
      raw: unknown;
    }
  | {
      status: "disabled" | "unconfigured";
      error?: string;
    }
  | {
      status: "error";
      error: string;
      isRateLimited?: boolean;
    };

/**
 * Resolves BD Courier credentials from `site_settings` with `.env` fallback.
 */
export async function getBdCourierConfig(
  overrideApiKey?: string
): Promise<BdCourierResolvedConfig> {
  const baseUrl = (process.env.BD_COURIER_BASE_URL || DEFAULT_BD_COURIER_BASE_URL)
    .trim()
    .replace(/\/+$/, "");

  const envApiKey = (process.env.BD_COURIER_API_KEY || "").trim();
  const explicitKey = (overrideApiKey || "").trim();

  let enabled = true;
  let dbApiKey = "";

  try {
    const client = getSupabaseAdmin();
    const { data } = await client
      .from("site_settings")
      .select("key, value")
      .in("key", ["courier.bdcourier_enabled", "courier.bdcourier_api_key"]);

    if (data) {
      for (const row of data) {
        if (row.key === "courier.bdcourier_enabled") {
          if (row.value === false || row.value === "false") {
            enabled = false;
          }
        } else if (row.key === "courier.bdcourier_api_key" && typeof row.value === "string") {
          const cleaned = row.value.replace(/^"|"$/g, "").trim();
          if (cleaned && cleaned !== "********") {
            dbApiKey = cleaned;
          }
        }
      }
    }
  } catch (err: any) {
    console.warn("Could not read BD Courier settings from DB:", err?.message || err);
  }

  return {
    enabled,
    apiKey: explicitKey || dbApiKey || envApiKey,
    baseUrl,
  };
}

/**
 * Fetches multi-courier delivery history for a Bangladeshi phone number from BD Courier.
 */
export async function fetchBdCourierDeliveryRecord(
  phone: string,
  resolvedConfig?: BdCourierResolvedConfig
): Promise<FetchBdCourierResult> {
  const config = resolvedConfig || (await getBdCourierConfig());

  if (!config.enabled) {
    return { status: "disabled" };
  }

  if (!config.apiKey) {
    return {
      status: "unconfigured",
      error: "BD Courier API key is not configured.",
    };
  }

  try {
    const response = await fetch(`${config.baseUrl}/courier-check`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify({ phone }),
      cache: "no-store",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });

    const json = await response.json().catch(() => null);
    const nowIso = new Date().toISOString();

    const messageText =
      json && typeof json.message === "string" ? json.message.trim() : "";
    const lowerMessage = messageText.toLowerCase();

    if (
      response.status === 404 ||
      (json?.status === "error" &&
        (lowerMessage.includes("not found") || lowerMessage.includes("no record")))
    ) {
      return {
        status: "ok",
        record: createEmptyBdCourierRecord(nowIso),
        raw: json,
      };
    }

    if (response.status === 429) {
      return {
        status: "error",
        error: messageText || "BD Courier rate/call limit exceeded.",
        isRateLimited: true,
      };
    }

    if (!response.ok || json?.status !== "success") {
      return {
        status: "error",
        error: messageText || `BD Courier API error (${response.status})`,
        isRateLimited:
          lowerMessage.includes("limit") || lowerMessage.includes("quota"),
      };
    }

    const record = parseBdCourierCheckResponse(json, nowIso);
    return {
      status: "ok",
      record,
      raw: json,
    };
  } catch (err: any) {
    return {
      status: "error",
      error: err?.message || "Failed to connect to BD Courier API.",
    };
  }
}

/**
 * Calls `GET /check-connection` to verify BD Courier API authentication.
 */
export async function checkBdCourierConnectionInternal(
  overrideApiKey?: string
): Promise<BdCourierConnectionResult> {
  const config = await getBdCourierConfig(overrideApiKey);
  if (!config.apiKey) {
    return {
      success: false,
      error: "BD Courier API key is not configured.",
    };
  }

  try {
    const response = await fetch(`${config.baseUrl}/check-connection`, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
      },
      cache: "no-store",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });

    const json = await response.json().catch(() => null);
    if (!response.ok || json?.status !== "success") {
      return {
        success: false,
        error: json?.message || `BD Courier connection check failed (${response.status})`,
      };
    }

    return {
      success: true,
      connected: Boolean(json.data?.connected),
      authenticated: Boolean(json.data?.authenticated),
      user_id: typeof json.data?.user_id === "number" ? json.data.user_id : undefined,
      timestamp: json.data?.timestamp,
      server_time: json.data?.server_time,
      message: json.message || "API connection successful",
    };
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || "Failed to reach BD Courier API.",
    };
  }
}

/**
 * Calls `GET /my-plan` to fetch BD Courier subscription plan and remaining quota.
 */
export async function getBdCourierPlanInternal(
  overrideApiKey?: string
): Promise<BdCourierPlanResult> {
  const config = await getBdCourierConfig(overrideApiKey);
  if (!config.apiKey) {
    return {
      success: false,
      error: "BD Courier API key is not configured.",
    };
  }

  try {
    const response = await fetch(`${config.baseUrl}/my-plan`, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
      },
      cache: "no-store",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });

    const json = await response.json().catch(() => null);
    if (!response.ok || json?.status !== "success" || !json?.data) {
      return {
        success: false,
        error: json?.message || `Failed to load BD Courier plan (${response.status})`,
      };
    }

    return {
      success: true,
      data: json.data,
    };
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || "Failed to fetch BD Courier plan details.",
    };
  }
}
