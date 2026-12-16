import React, { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, MessageSquareWarning, Phone, ShoppingBag } from "lucide-react";
import { getOrderReviewInviteAction } from "@/actions/order-reviews";
import { OrderReviewForm } from "@/components/storefront/review/order-review-form";
import { getAdminBrandSettings } from "@/lib/admin-brand";
import { getCachedPublicSiteSettings } from "@/lib/storefront-cache";

export const instant = false;

interface ReviewPageProps {
  params: Promise<{ token: string }>;
}

export async function generateMetadata({
  params,
}: ReviewPageProps): Promise<Metadata> {
  void params;
  const brand = await getAdminBrandSettings();
  return {
    title: `গ্রাহক মতামত • ${brand.appName}`,
    description: `${brand.appName} অর্ডার ডেলিভারির অভিজ্ঞতা শেয়ার করুন।`,
    robots: {
      index: false,
      follow: false,
    },
  };
}

function ReviewSkeleton() {
  return (
    <main className="min-h-screen w-full bg-gradient-to-b from-[#fdfbf7] via-[#fbf5eb] to-[#f5ebd8] dark:from-stone-950 dark:via-[#1c1611] dark:to-[#261b12] flex flex-col justify-between p-4 sm:p-8 select-none">
      <header className="max-w-2xl mx-auto w-full flex items-center justify-between pb-4 border-b border-amber-200/80 dark:border-stone-800">
        <div className="h-4 w-28 bg-amber-200/60 dark:bg-stone-700/60 rounded animate-pulse" />
        <div className="h-6 w-32 bg-amber-200/60 dark:bg-stone-700/60 rounded-full animate-pulse" />
      </header>
      <div className="max-w-lg mx-auto w-full my-8">
        <div className="bg-white/90 dark:bg-stone-900/90 rounded-3xl border border-amber-200/90 dark:border-stone-800 p-6 sm:p-8 space-y-5">
          <div className="h-6 w-32 bg-amber-200/60 dark:bg-stone-700/60 rounded animate-pulse" />
          <div className="h-8 w-3/4 bg-amber-200/50 dark:bg-stone-700/50 rounded animate-pulse" />
          <div className="h-16 bg-amber-100/60 dark:bg-stone-800/60 rounded-2xl animate-pulse" />
          <div className="h-28 bg-amber-100/40 dark:bg-stone-800/40 rounded-xl animate-pulse" />
          <div className="h-12 bg-amber-200/60 dark:bg-stone-700/60 rounded-xl animate-pulse" />
        </div>
      </div>
      <footer className="max-w-2xl mx-auto w-full text-center pt-4 border-t border-amber-200/80 dark:border-stone-800 text-xs text-stone-500">
        Gramayon
      </footer>
    </main>
  );
}

async function ReviewContent({
  paramsPromise,
}: {
  paramsPromise: Promise<{ token: string }>;
}) {
  const { token } = await paramsPromise;
  const [inviteRes, brand, publicSettings] = await Promise.all([
    getOrderReviewInviteAction(token),
    getAdminBrandSettings(),
    getCachedPublicSiteSettings().catch(() => ({}) as Record<string, unknown>),
  ]);

  const brandName = brand.appName || "Gramayon";
  const brandLogo = brand.logoUrl || "/admin-icon/icon-192.png";
  const supportPhone =
    typeof publicSettings["store.support_phone"] === "string" &&
    publicSettings["store.support_phone"].trim()
      ? publicSettings["store.support_phone"].replace(/^["']|["']$/g, "").trim()
      : "01843557389";

  if (!inviteRes.success) {
    const rawHotline = supportPhone.replace(/[^0-9]/g, "");
    return (
      <main className="min-h-screen w-full bg-gradient-to-b from-[#fdfbf7] via-[#fbf5eb] to-[#f5ebd8] dark:from-stone-950 dark:via-[#1c1611] dark:to-[#261b12] text-stone-900 dark:text-stone-100 flex flex-col justify-between p-4 sm:p-8">
        <header className="max-w-2xl mx-auto w-full flex items-center justify-between pb-4 border-b border-amber-200/80 dark:border-stone-800">
          <Link
            href="/"
            className="inline-flex items-center gap-2 text-amber-950 dark:text-amber-300 font-bold hover:text-amber-700 transition-colors text-xs sm:text-sm"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>দোকানে ফিরে যান</span>
          </Link>

          <div className="inline-flex items-center gap-1.5 bg-amber-100/90 dark:bg-amber-950/70 border border-amber-300/80 dark:border-amber-700/60 px-2.5 py-0.5 rounded-full text-xs font-bold text-amber-950 dark:text-amber-200">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={brandLogo}
              alt={brandName}
              className="w-4 h-4 rounded-full object-contain bg-white p-0.5 shrink-0"
            />
            <span>{brandName}</span>
          </div>
        </header>

        <div className="max-w-md mx-auto w-full my-auto py-8">
          <div className="bg-white/95 dark:bg-stone-900/95 backdrop-blur-xl rounded-3xl border border-amber-200/90 dark:border-stone-800 shadow-xl p-6 sm:p-8 text-center space-y-5">
            <div className="w-16 h-16 rounded-2xl bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-400 flex items-center justify-center mx-auto">
              <MessageSquareWarning className="w-8 h-8" />
            </div>
            <div className="space-y-1.5">
              <h1 className="text-xl font-bold text-stone-900 dark:text-stone-100">
                রিভিউ লিংকটি সঠিক নয়
              </h1>
              <p className="text-sm text-stone-600 dark:text-stone-400 leading-relaxed">
                এই লিংকের সাথে কোনো অর্ডার পাওয়া যায়নি। ডেলিভারি এসএমএস-এর সম্পূর্ণ লিংকটি আবার খুলে দেখুন অথবা আমাদের হটলাইনে যোগাযোগ করুন।
              </p>
            </div>
            <div className="flex flex-col sm:flex-row gap-2.5 justify-center pt-1">
              <Link
                href="/"
                className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-amber-800 hover:bg-amber-900 text-white text-sm font-semibold transition-colors"
              >
                <ShoppingBag className="w-4 h-4" />
                <span>দোকানে ফিরে যান</span>
              </Link>
              {rawHotline && (
                <a
                  href={`tel:${rawHotline}`}
                  className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl border border-stone-300 dark:border-stone-700 text-sm font-semibold text-stone-700 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-stone-800 transition-colors"
                >
                  <Phone className="w-4 h-4" />
                  <span>{supportPhone}</span>
                </a>
              )}
            </div>
          </div>
        </div>

        <footer className="max-w-2xl mx-auto w-full text-center pt-4 border-t border-amber-200/80 dark:border-stone-800 text-xs text-stone-500">
          © {new Date().getFullYear()} {brandName}
        </footer>
      </main>
    );
  }

  return (
    <OrderReviewForm
      initialData={inviteRes.data}
      storeName={brandName}
      logoUrl={brandLogo}
      hotline={supportPhone}
    />
  );
}

export default function OrderReviewPage({ params }: ReviewPageProps) {
  return (
    <Suspense fallback={<ReviewSkeleton />}>
      <ReviewContent paramsPromise={params} />
    </Suspense>
  );
}
