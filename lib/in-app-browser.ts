export type InAppBrowserType =
  | "facebook"
  | "instagram"
  | "messenger"
  | "tiktok"
  | "twitter"
  | "telegram"
  | "line"
  | "wechat"
  | "generic_webview"
  | null;

export interface InAppBrowserInfo {
  isInApp: boolean;
  browserType: InAppBrowserType;
  browserName: string;
  isAndroid: boolean;
  isIOS: boolean;
  isMobile: boolean;
}

/**
 * Detects whether the given user agent (or current navigator.userAgent) is from an In-App Browser (IAB),
 * and parses relevant platform details.
 */
export function detectInAppBrowser(customUserAgent?: string): InAppBrowserInfo {
  let ua = "";
  if (typeof customUserAgent === "string") {
    ua = customUserAgent;
  } else if (typeof window !== "undefined" && typeof navigator !== "undefined") {
    ua = navigator.userAgent || "";
  }

  const isAndroid = /Android/i.test(ua);
  const isIOS = /iPhone|iPad|iPod/i.test(ua);
  const isMobile = isAndroid || isIOS || /Mobile/i.test(ua);

  let browserType: InAppBrowserType = null;
  let browserName = "Default Browser";

  if (/Instagram/i.test(ua)) {
    browserType = "instagram";
    browserName = "Instagram";
  } else if (/Messenger|FB_IAB|FB4A|FBIOS/i.test(ua) && !/FBAN|FBAV/i.test(ua)) {
    browserType = "messenger";
    browserName = "Facebook Messenger";
  } else if (/FBAN|FBAV/i.test(ua)) {
    browserType = "facebook";
    browserName = "Facebook";
  } else if (/musical_ly|ByteLocale|BytedanceWebview|TikTok/i.test(ua)) {
    browserType = "tiktok";
    browserName = "TikTok";
  } else if (/Twitter|X\//i.test(ua)) {
    browserType = "twitter";
    browserName = "X / Twitter";
  } else if (/Telegram/i.test(ua)) {
    browserType = "telegram";
    browserName = "Telegram";
  } else if (/Line\//i.test(ua)) {
    browserType = "line";
    browserName = "LINE";
  } else if (/MicroMessenger/i.test(ua)) {
    browserType = "wechat";
    browserName = "WeChat";
  } else if (isAndroid && /;\s*wv\)/i.test(ua)) {
    browserType = "generic_webview";
    browserName = "In-App Browser";
  }

  return {
    isInApp: browserType !== null,
    browserType,
    browserName,
    isAndroid,
    isIOS,
    isMobile,
  };
}
