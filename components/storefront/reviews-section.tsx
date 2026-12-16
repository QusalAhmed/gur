"use client";

import React from "react";
import { ShieldCheck, Star } from "lucide-react";
import { cn } from "@/lib/utils";
import type { StorefrontLang } from "@/lib/storefront-i18n";
import type { PublicApprovedReviewsResult } from "@/lib/storefront-reviews";

const BN_DIGITS = ["০", "১", "২", "৩", "৪", "৫", "৬", "৭", "৮", "৯"];
function toBnDigits(input: number | string): string {
  return String(input).replace(/\d/g, (d) => BN_DIGITS[Number(d)] ?? d);
}

function formatReviewDate(isoDate: string, lang: StorefrontLang): string {
  if (!isoDate) return "";
  try {
    const date = new Date(isoDate);
    if (Number.isNaN(date.getTime())) return "";
    return new Intl.DateTimeFormat(lang === "bn" ? "bn-BD" : "en-GB", {
      timeZone: "Asia/Dhaka",
      day: "numeric",
      month: "short",
      year: "numeric",
    }).format(date);
  } catch {
    return "";
  }
}

interface ReviewsSectionProps {
  lang?: StorefrontLang;
  reviewsData?: PublicApprovedReviewsResult | null;
}

export function ReviewsSection({
  lang = "bn",
  reviewsData,
}: ReviewsSectionProps) {
  if (!reviewsData || !reviewsData.reviews || reviewsData.reviews.length === 0) {
    return null;
  }

  const { reviews, totalCount, averageRating } = reviewsData;

  return (
    <div id="customer-reviews" className="w-full space-y-5 sm:space-y-6 pb-2">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div className="space-y-1">
          <h2 className="text-xl sm:text-2xl font-bold text-stone-900 dark:text-stone-100">
            {lang === "bn"
              ? "ক্রেতাদের অভিজ্ঞতা ও মতামত"
              : "Verified Customer Reviews"}
          </h2>
          <p className="text-xs sm:text-sm text-stone-600 dark:text-stone-400">
            {lang === "bn"
              ? "ডেলিভারি পাওয়া ক্রেতাদের পাঠানো যাচাইকৃত রিভিউ"
              : "Feedback submitted directly by customers after order delivery"}
          </p>
        </div>

        <div className="inline-flex items-center gap-2.5 self-start sm:self-auto px-3.5 py-2 rounded-xl bg-amber-50 dark:bg-stone-900 border border-amber-200/80 dark:border-stone-800">
          <div className="flex items-center gap-1 text-amber-500">
            <Star className="w-4 h-4 fill-amber-500" />
            <span className="font-mono text-sm font-bold text-stone-900 dark:text-stone-100">
              {lang === "bn"
                ? toBnDigits(averageRating.toFixed(1))
                : averageRating.toFixed(1)}
            </span>
          </div>
          <span className="text-xs text-stone-500 dark:text-stone-400">
            ({lang === "bn" ? `${toBnDigits(totalCount)}টি রিভিউ` : `${totalCount} reviews`})
          </span>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-4">
        {reviews.map((review) => {
          const dateLabel = formatReviewDate(review.createdAt, lang);
          return (
            <article
              key={review.id}
              className="rounded-2xl bg-white dark:bg-stone-900 border border-stone-200/90 dark:border-stone-800 p-4 shadow-xs flex flex-col justify-between gap-3"
            >
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div
                    className="flex items-center gap-0.5"
                    aria-label={`${review.rating} out of 5 stars`}
                  >
                    {[1, 2, 3, 4, 5].map((star) => (
                      <Star
                        key={star}
                        className={cn(
                          "w-3.5 h-3.5",
                          star <= review.rating
                            ? "fill-amber-500 text-amber-500"
                            : "text-stone-300 dark:text-stone-700"
                        )}
                      />
                    ))}
                  </div>
                  {review.isVerifiedPurchase && (
                    <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                      <ShieldCheck className="w-3.5 h-3.5" />
                      <span>{lang === "bn" ? "যাচাইকৃত ক্রেতা" : "Verified"}</span>
                    </span>
                  )}
                </div>

                {review.body && (
                  <p className="text-sm text-stone-700 dark:text-stone-300 leading-relaxed line-clamp-4">
                    &ldquo;{review.body}&rdquo;
                  </p>
                )}
              </div>

              <div className="flex items-center justify-between gap-2 pt-2 border-t border-stone-100 dark:border-stone-800 text-xs text-stone-500 dark:text-stone-400">
                <span className="font-semibold text-stone-800 dark:text-stone-200 truncate">
                  {review.reviewerName}
                </span>
                {dateLabel && <span className="shrink-0">{dateLabel}</span>}
              </div>
            </article>
          );
        })}
      </div>

      <div className="my-4 sm:my-5 border-t border-dashed border-amber-300/80 dark:border-stone-800" />
    </div>
  );
}
