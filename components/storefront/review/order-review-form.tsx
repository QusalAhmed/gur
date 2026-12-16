"use client";

import React, { useState, useTransition } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  CheckCircle2,
  Clock,
  Globe,
  Loader2,
  PackageCheck,
  ShieldCheck,
  Star,
} from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import {
  submitOrderReviewAction,
  type OrderReviewInviteData,
  type SubmittedOrderReviewSummary,
} from "@/actions/order-reviews";

const STAR_LABELS = {
  bn: {
    1: "খুবই খারাপ লেগেছে",
    2: "মোটামুটি, আরও ভালো হতে পারত",
    3: "ভালো লেগেছে",
    4: "বেশ ভালো ও খাঁটি",
    5: "অসাধারণ! খুবই সন্তুষ্ট",
  },
  en: {
    1: "Not satisfied",
    2: "Okay, could be better",
    3: "Good experience",
    4: "Very good & authentic",
    5: "Outstanding! Highly satisfied",
  },
} as const;

const BN_DIGITS = ["০", "১", "২", "৩", "৪", "৫", "৬", "৭", "৮", "৯"];
function toBnDigits(input: number | string): string {
  return String(input).replace(/\d/g, (d) => BN_DIGITS[Number(d)] ?? d);
}

interface OrderReviewFormProps {
  initialData: OrderReviewInviteData;
  storeName?: string;
  logoUrl?: string;
  hotline?: string;
}

export function OrderReviewForm({
  initialData,
  storeName = "Gramayon",
  logoUrl = "/admin-icon/icon-192.png",
  hotline = "01843557389",
}: OrderReviewFormProps) {
  const [lang, setLang] = useState<"bn" | "en">("bn");
  const [rating, setRating] = useState<number>(0);
  const [hoveredStar, setHoveredStar] = useState<number>(0);
  const [reviewerName, setReviewerName] = useState<string>(
    initialData.defaultReviewerName
  );
  const [comment, setComment] = useState<string>("");
  const [submittedReview, setSubmittedReview] =
    useState<SubmittedOrderReviewSummary | null>(initialData.existingReview);
  const [formError, setFormError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const activeStar = hoveredStar || rating;
  const rawHotline = hotline.replace(/[^0-9]/g, "");

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (rating < 1 || rating > 5) {
      setFormError(
        lang === "bn"
          ? "অনুগ্রহ করে ১ থেকে ৫ এর মধ্যে একটি স্টার রেটিং নির্বাচন করুন।"
          : "Please choose a star rating from 1 to 5."
      );
      return;
    }

    startTransition(async () => {
      const res = await submitOrderReviewAction({
        reviewToken: initialData.reviewToken,
        reviewerName: reviewerName.trim(),
        rating,
        comment: comment.trim(),
      });

      if (res.success) {
        setSubmittedReview(res.review);
        toast.success(
          lang === "bn"
            ? "আপনার মতামত সফলভাবে জমা হয়েছে!"
            : "Your review has been submitted."
        );
      } else {
        setFormError(res.error);
        toast.error(res.error);
      }
    });
  };

  return (
    <main className="min-h-screen w-full bg-gradient-to-b from-[#fdfbf7] via-[#fbf5eb] to-[#f5ebd8] dark:from-stone-950 dark:via-[#1c1611] dark:to-[#261b12] text-stone-900 dark:text-stone-100 flex flex-col justify-between p-4 sm:p-6 md:p-8">
      <div className="fixed inset-0 pointer-events-none opacity-35 mix-blend-multiply dark:opacity-10 bg-[radial-gradient(#d97706_1px,transparent_1px)] [background-size:24px_24px] -z-10" />

      {/* Top Navigation */}
      <header className="relative z-10 max-w-2xl mx-auto w-full flex items-center justify-between pb-4 border-b border-amber-200/80 dark:border-stone-800 gap-2">
        <Link
          href="/"
          className="inline-flex items-center gap-1.5 text-amber-950 dark:text-amber-300 font-bold hover:text-amber-700 transition-colors text-xs sm:text-sm group"
        >
          <ArrowLeft className="w-4 h-4 transition-transform group-hover:-translate-x-0.5" />
          <span>{lang === "bn" ? "দোকানে ফিরে যান" : "Back to Store"}</span>
        </Link>

        <div className="flex items-center gap-2">
          <div className="inline-flex items-center gap-1.5 bg-amber-100/90 dark:bg-amber-950/70 border border-amber-300/80 dark:border-amber-700/60 px-2.5 py-0.5 rounded-full text-xs font-bold text-amber-950 dark:text-amber-200">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={logoUrl}
              alt={storeName}
              className="w-4 h-4 rounded-full object-contain bg-white p-0.5 shrink-0"
            />
            <span>{storeName}</span>
          </div>

          <button
            type="button"
            onClick={() => setLang((prev) => (prev === "bn" ? "en" : "bn"))}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full border border-stone-300 dark:border-stone-700 bg-white/80 dark:bg-stone-900/80 text-xs font-semibold text-stone-700 dark:text-stone-300 hover:bg-amber-50 dark:hover:bg-stone-800 transition-colors cursor-pointer"
            aria-label="Switch language"
          >
            <Globe className="w-3.5 h-3.5 text-amber-700 dark:text-amber-400" />
            <span>{lang === "bn" ? "EN" : "বাংলা"}</span>
          </button>
        </div>
      </header>

      {/* Main Centered Review Card */}
      <div className="relative z-10 max-w-lg mx-auto w-full my-6 sm:my-10">
        <div className="bg-white/95 dark:bg-stone-900/95 backdrop-blur-xl rounded-3xl border border-amber-200/90 dark:border-stone-800 shadow-xl shadow-amber-950/10 p-5 sm:p-8 space-y-6">
          {/* Order Header Context */}
          <div className="space-y-3 pb-4 border-b border-stone-200/80 dark:border-stone-800">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-mono text-xs font-bold px-2.5 py-1 rounded-lg bg-amber-100/80 dark:bg-amber-950/70 text-amber-900 dark:text-amber-200 border border-amber-300/70 dark:border-amber-800">
                #{initialData.orderNumber}
              </span>
              {initialData.eligible ? (
                <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-800 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 px-2.5 py-0.5 rounded-full">
                  <PackageCheck className="w-3.5 h-3.5" />
                  <span>
                    {lang === "bn" ? "ডেলিভারি সম্পন্ন" : "Delivered"}
                  </span>
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 px-2.5 py-0.5 rounded-full">
                  <Clock className="w-3.5 h-3.5" />
                  <span>
                    {lang === "bn" ? "ডেলিভারির অপেক্ষায়" : "Awaiting Delivery"}
                  </span>
                </span>
              )}
            </div>

            {initialData.items.length > 0 && (
              <p className="text-xs sm:text-sm text-stone-600 dark:text-stone-400 leading-relaxed">
                {initialData.items
                  .map(
                    (it) =>
                      `${it.productName}${it.variantName ? ` (${it.variantName})` : ""} × ${
                        lang === "bn" ? toBnDigits(it.quantity) : it.quantity
                      }`
                  )
                  .join(" • ")}
              </p>
            )}
          </div>

          {!initialData.eligible ? (
            /* Case 1: Order is not delivered yet */
            <div className="text-center py-4 space-y-4">
              <div className="w-14 h-14 rounded-2xl bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 flex items-center justify-center mx-auto">
                <Clock className="w-7 h-7" />
              </div>
              <div className="space-y-1.5">
                <h1 className="text-lg sm:text-xl font-bold text-stone-900 dark:text-stone-100">
                  {lang === "bn"
                    ? "পণ্য হাতে পাওয়ার পর মতামত দিন"
                    : "Reviews unlock after delivery"}
                </h1>
                <p className="text-sm text-stone-600 dark:text-stone-400 leading-relaxed">
                  {lang === "bn"
                    ? "আপনার অর্ডারটি এখনো ডেলিভারি সম্পন্ন হয়নি। পার্সেল হাতে পাওয়ার পর এই লিংকে এসে আপনার অভিজ্ঞতা শেয়ার করতে পারবেন।"
                    : "Your order has not been marked as delivered yet. Please return to this link once your parcel arrives."}
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
                <Link
                  href="/"
                  className="inline-flex items-center justify-center px-5 py-2.5 rounded-xl bg-amber-800 hover:bg-amber-900 text-white text-sm font-semibold transition-colors"
                >
                  {lang === "bn" ? "দোকানে ফিরে যান" : "Visit Store"}
                </Link>
                {rawHotline && (
                  <a
                    href={`tel:${rawHotline}`}
                    className="inline-flex items-center justify-center px-4 py-2.5 rounded-xl border border-stone-300 dark:border-stone-700 text-sm font-semibold text-stone-700 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-stone-800 transition-colors"
                  >
                    {lang === "bn" ? `কল করুন: ${hotline}` : `Call ${hotline}`}
                  </a>
                )}
              </div>
            </div>
          ) : submittedReview ? (
            /* Case 2: Already submitted (either on load or just now) */
            <div className="space-y-5">
              <div className="text-center space-y-2.5">
                <div className="w-14 h-14 rounded-2xl bg-emerald-100 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-400 flex items-center justify-center mx-auto shadow-xs">
                  <CheckCircle2 className="w-8 h-8" />
                </div>
                <h1 className="text-xl sm:text-2xl font-bold text-stone-900 dark:text-stone-100">
                  {lang === "bn"
                    ? "আপনার মতামতের জন্য আন্তরিক ধন্যবাদ!"
                    : "Thank you for your feedback!"}
                </h1>
                <p className="text-sm text-stone-600 dark:text-stone-400 leading-relaxed">
                  {submittedReview.status === "approved"
                    ? lang === "bn"
                      ? "আপনার রিভিউটি আমাদের ওয়েবসাইটে প্রকাশিত হয়েছে।"
                      : "Your review is now published on our storefront."
                    : lang === "bn"
                    ? "আপনার রিভিউটি সফলভাবে জমা হয়েছে এবং যাচাইয়ের পর আমাদের ওয়েবসাইটে প্রকাশিত হবে।"
                    : "Your review has been received and will appear on our storefront after quick verification."}
                </p>
              </div>

              {/* Submitted Review Summary Card */}
              <div className="rounded-2xl bg-amber-50/70 dark:bg-stone-800/70 border border-amber-200/80 dark:border-stone-700 p-4 space-y-2.5">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div
                    className="flex items-center gap-1"
                    aria-label={`${submittedReview.rating} out of 5 stars`}
                  >
                    {[1, 2, 3, 4, 5].map((star) => (
                      <Star
                        key={star}
                        className={cn(
                          "w-4 h-4",
                          star <= submittedReview.rating
                            ? "fill-amber-500 text-amber-500"
                            : "text-stone-300 dark:text-stone-600"
                        )}
                      />
                    ))}
                  </div>
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                    <ShieldCheck className="w-3.5 h-3.5" />
                    <span>
                      {lang === "bn" ? "যাচাইকৃত ক্রেতা" : "Verified Buyer"}
                    </span>
                  </span>
                </div>

                {submittedReview.body && (
                  <p className="text-sm text-stone-800 dark:text-stone-200 leading-relaxed">
                    &ldquo;{submittedReview.body}&rdquo;
                  </p>
                )}

                <p className="text-xs font-semibold text-stone-600 dark:text-stone-400">
                  — {submittedReview.reviewerName}
                </p>
              </div>

              <div className="text-center pt-1">
                <Link
                  href="/"
                  className="inline-flex items-center justify-center w-full sm:w-auto px-6 py-3 rounded-xl bg-amber-800 hover:bg-amber-900 text-white text-sm font-semibold transition-colors"
                >
                  {lang === "bn" ? "পুনরায় দোকান ভিজিট করুন" : "Browse Storefront"}
                </Link>
              </div>
            </div>
          ) : (
            /* Case 3: Active Review Submission Form */
            <form onSubmit={handleSubmit} className="space-y-5">
              <div className="space-y-1.5">
                <h1 className="text-xl sm:text-2xl font-bold text-stone-900 dark:text-stone-100 leading-snug">
                  {lang === "bn"
                    ? "আমাদের গুড় ও ডেলিভারি কেমন লাগল?"
                    : "How was your order experience?"}
                </h1>
                <p className="text-sm text-stone-600 dark:text-stone-400 leading-relaxed">
                  {lang === "bn"
                    ? "আপনার সত্যিকারের অভিজ্ঞতা আমাদের মান আরও ভালো করতে ও নতুন ক্রেতাদের সঠিক সিদ্ধান্ত নিতে সাহায্য করবে।"
                    : "Your honest feedback helps us maintain quality and guides fellow shoppers."}
                </p>
              </div>

              {/* 1. Star Rating Picker */}
              <div className="space-y-2.5">
                <label className="block text-sm font-semibold text-stone-800 dark:text-stone-200">
                  {lang === "bn" ? "আপনার রেটিং দিন" : "Your Rating"}{" "}
                  <span className="text-rose-600">*</span>
                </label>

                <div
                  role="radiogroup"
                  aria-label={lang === "bn" ? "স্টার রেটিং" : "Star rating"}
                  className="flex items-center justify-between sm:justify-start gap-2 sm:gap-3 bg-amber-50/70 dark:bg-stone-800/70 border border-amber-200/80 dark:border-stone-700 rounded-2xl px-3 py-3"
                >
                  {[1, 2, 3, 4, 5].map((star) => {
                    const isFilled = star <= activeStar;
                    const isSelected = star === rating;
                    return (
                      <button
                        key={star}
                        type="button"
                        role="radio"
                        aria-checked={isSelected}
                        aria-label={`${star} ${star === 1 ? "star" : "stars"}`}
                        onMouseEnter={() => setHoveredStar(star)}
                        onMouseLeave={() => setHoveredStar(0)}
                        onClick={() => {
                          setRating(star);
                          if (formError) setFormError(null);
                        }}
                        className={cn(
                          "w-12 h-12 rounded-xl flex items-center justify-center transition-transform cursor-pointer touch-manipulation focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-600",
                          isSelected
                            ? "bg-amber-100 dark:bg-amber-900/50 scale-105"
                            : "hover:scale-105 hover:bg-amber-100/60 dark:hover:bg-stone-700/60"
                        )}
                      >
                        <Star
                          className={cn(
                            "w-7 h-7 transition-colors",
                            isFilled
                              ? "fill-amber-500 text-amber-500"
                              : "text-stone-300 dark:text-stone-600"
                          )}
                        />
                      </button>
                    );
                  })}
                </div>

                <p className="text-xs font-semibold min-h-[18px] text-amber-800 dark:text-amber-300">
                  {activeStar >= 1 && activeStar <= 5
                    ? `${lang === "bn" ? toBnDigits(activeStar) : activeStar}/৫ — ${
                        STAR_LABELS[lang][activeStar as 1 | 2 | 3 | 4 | 5]
                      }`
                    : lang === "bn"
                    ? "তারকা চিহ্নে ট্যাপ করে রেটিং নির্বাচন করুন"
                    : "Tap a star to select your rating"}
                </p>
              </div>

              {/* 2. Optional Comment */}
              <div className="space-y-1.5">
                <label
                  htmlFor="review-comment"
                  className="block text-sm font-semibold text-stone-800 dark:text-stone-200"
                >
                  {lang === "bn"
                    ? "আপনার অভিজ্ঞতা লিখুন (ঐচ্ছিক)"
                    : "Share your thoughts (optional)"}
                </label>
                <textarea
                  id="review-comment"
                  value={comment}
                  onChange={(e) => setComment(e.target.value)}
                  maxLength={1500}
                  rows={4}
                  placeholder={
                    lang === "bn"
                      ? "গুড়ের স্বাদ, ঘ্রাণ, প্যাকেজিং বা ডেলিভারি নিয়ে কিছু লিখুন..."
                      : "Tell us about the taste, aroma, packaging, or delivery..."
                  }
                  className="w-full rounded-xl border border-stone-300 dark:border-stone-700 bg-stone-50 dark:bg-stone-800/80 px-3.5 py-2.5 text-sm text-stone-900 dark:text-stone-100 placeholder:text-stone-400 focus:outline-none focus:ring-2 focus:ring-amber-600/40 focus:border-amber-600 transition-colors"
                />
              </div>

              {/* 3. Pre-filled Editable Display Name */}
              <div className="space-y-1.5">
                <label
                  htmlFor="reviewer-name"
                  className="block text-sm font-semibold text-stone-800 dark:text-stone-200"
                >
                  {lang === "bn" ? "আপনার নাম" : "Display Name"}
                </label>
                <input
                  id="reviewer-name"
                  type="text"
                  value={reviewerName}
                  onChange={(e) => setReviewerName(e.target.value)}
                  maxLength={80}
                  placeholder={
                    lang === "bn" ? "যেমন: আব্দুর রহিম" : "e.g. Abdur Rahim"
                  }
                  className="w-full rounded-xl border border-stone-300 dark:border-stone-700 bg-stone-50 dark:bg-stone-800/80 px-3.5 py-2.5 text-sm text-stone-900 dark:text-stone-100 placeholder:text-stone-400 focus:outline-none focus:ring-2 focus:ring-amber-600/40 focus:border-amber-600 transition-colors"
                />
                <p className="text-[11px] text-stone-500 dark:text-stone-400">
                  {lang === "bn"
                    ? "মতামতের সাথে এই নামটি প্রদর্শিত হবে।"
                    : "This name will appear alongside your published review."}
                </p>
              </div>

              {formError && (
                <div
                  role="alert"
                  className="rounded-xl border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/50 px-3.5 py-2.5 text-xs font-semibold text-rose-800 dark:text-rose-200"
                >
                  {formError}
                </div>
              )}

              <button
                type="submit"
                disabled={isPending}
                className="w-full py-3.5 px-6 rounded-xl bg-amber-800 hover:bg-amber-900 active:bg-amber-950 disabled:opacity-70 text-white font-semibold text-base shadow-sm transition-colors flex items-center justify-center gap-2 cursor-pointer touch-manipulation"
              >
                {isPending ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>
                      {lang === "bn" ? "জমা দেওয়া হচ্ছে..." : "Sending..."}
                    </span>
                  </>
                ) : (
                  <span>
                    {lang === "bn" ? "মতামত পাঠান" : "Send Review"}
                  </span>
                )}
              </button>
            </form>
          )}
        </div>
      </div>

      {/* Footer */}
      <footer className="relative z-10 max-w-2xl mx-auto w-full text-center pt-4 border-t border-amber-200/80 dark:border-stone-800 text-xs text-stone-500 dark:text-stone-400">
        © {new Date().getFullYear()} {storeName}
      </footer>
    </main>
  );
}
