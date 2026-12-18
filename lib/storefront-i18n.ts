export type StorefrontLang = "bn" | "en";

export const DEFAULT_STORE_NAME_BN = "খেজুরের খাঁটি গুড়";

const BN_DIGITS = ["০", "১", "২", "৩", "৪", "৫", "৬", "৭", "৮", "৯"];

export function toBnNumber(num: number | string): string {
  const str = String(num);
  return str.replace(/[0-9]/g, (w) => BN_DIGITS[Number(w)] || w);
}

export function formatStorePrice(amount: number, lang: StorefrontLang = "bn"): string {
  void lang;
  return `৳ ${Math.round(amount).toLocaleString("en-US")}`;
}

export interface UnitItemLike {
  isCombo?: boolean | null;
  is_combo?: boolean | null;
  weightGrams?: number | null;
  weight_grams?: number | null;
  weightKg?: number | null;
  weight_kg?: number | null;
  netQuantity?: number | string | null;
  net_quantity?: number | string | null;
  netUnit?: string | null;
  net_unit?: string | null;
  variantName?: string | null;
  variant_name?: string | null;
  variantNameBn?: string | null;
  variant_name_bn?: string | null;
  productName?: string | null;
  product_name?: string | null;
}

export function parseGramsFromText(text?: string | null): number | undefined {
  if (!text || typeof text !== "string") return undefined;
  const kgMatch = text.match(/(\d+(?:\.\d+)?)\s*(?:kg|k\.g|kgs|কেজি|কিলো)/i);
  if (kgMatch) return Math.round(parseFloat(kgMatch[1]) * 1000);
  const gMatch = text.match(/(\d+(?:\.\d+)?)\s*(?:g|gm|gms|gram|grams|গ্রাম)(?![a-z])/i);
  if (gMatch) return Math.round(parseFloat(gMatch[1]));
  return undefined;
}

export function formatStoreItemUnit(item: UnitItemLike, lang: StorefrontLang = "bn"): string {
  const isCombo =
    item.isCombo ||
    item.is_combo ||
    (item.variantName && item.variantName.toLowerCase().includes("combo")) ||
    (item.variant_name && item.variant_name.toLowerCase().includes("combo")) ||
    (item.productName && item.productName.toLowerCase().includes("combo")) ||
    (item.product_name && item.product_name.toLowerCase().includes("combo")) ||
    (item.variantNameBn && item.variantNameBn.includes("কম্বো")) ||
    (item.variant_name_bn && item.variant_name_bn.includes("কম্বো"));

  if (isCombo) {
    return lang === "bn" ? "কম্বো" : "combo";
  }

  // 1. Direct weight grams
  const grams =
    (typeof item.weightGrams === "number" && item.weightGrams > 0 ? item.weightGrams : undefined) ??
    (typeof item.weight_grams === "number" && item.weight_grams > 0 ? item.weight_grams : undefined);

  if (grams && grams > 0) {
    if (grams >= 1000) {
      const kg = grams / 1000;
      return lang === "bn" ? `${kg.toLocaleString("bn-BD")} কেজি` : `${kg} kg`;
    }
    return lang === "bn" ? `${grams.toLocaleString("bn-BD")} গ্রাম` : `${grams}g`;
  }

  // 2. Direct weight kg
  const kg =
    (typeof item.weightKg === "number" && item.weightKg > 0 ? item.weightKg : undefined) ??
    (typeof item.weight_kg === "number" && item.weight_kg > 0 ? item.weight_kg : undefined);

  if (kg && kg > 0) {
    if (kg < 1) {
      const g = Math.round(kg * 1000);
      return lang === "bn" ? `${g.toLocaleString("bn-BD")} গ্রাম` : `${g}g`;
    }
    return lang === "bn" ? `${kg.toLocaleString("bn-BD")} কেজি` : `${kg} kg`;
  }

  // 3. Try parsing from variant name or product name
  const parsedFromText =
    parseGramsFromText(item.variantName) ??
    parseGramsFromText(item.variant_name) ??
    parseGramsFromText(item.variantNameBn) ??
    parseGramsFromText(item.variant_name_bn) ??
    parseGramsFromText(item.productName) ??
    parseGramsFromText(item.product_name);

  if (parsedFromText && parsedFromText > 0) {
    if (parsedFromText >= 1000) {
      const parsedKg = parsedFromText / 1000;
      return lang === "bn" ? `${parsedKg.toLocaleString("bn-BD")} কেজি` : `${parsedKg} kg`;
    }
    return lang === "bn" ? `${parsedFromText.toLocaleString("bn-BD")} গ্রাম` : `${parsedFromText}g`;
  }

  // 4. Fallback to 1 kg default
  return lang === "bn" ? "১ কেজি" : "1 kg";
}

export const STOREFRONT_TEXT = {
  bn: {
    storeName: DEFAULT_STORE_NAME_BN,
    storeSubtitle: "আমার নিজের বাসায় তৈরী গুড়, গলাকাটা দাম মুক্ত",
    hotlineLabel: "সরাসরি ফোন করুন",
    hotlineNumber: "01712-345678",
    langToggle: "English",
    authenticityBadge: "১০০% খাঁটি ও নির্ভেজাল",
    heritageBadge: "গাছিদের সংগ্রহ করা তাজা রস",
    guaranteeBadge: "পণ্য দেখে মূল্য পরিশোধের সুবিধা",
    packSizeLabel: "ওজন বা পরিমাণ পছন্দ করুন:",
    quantityLabel: "কয়টি নিবেন:",
    priceLabel: "মূল্য:",
    orderNowBtn: "অর্ডার করুন",
    scrollHint: "পরের পণ্য দেখতে নিচে স্ক্রোল করুন",
    productCounter: "পণ্য নং",
    outOfStock: "স্টক শেষ",
    inStock: "স্টকে আছে",
    // Quick Order Sheet
    orderSheetTitle: "সহজ ১-ক্লিকে অর্ডার",
    orderSheetSubtitle: "কোন অগ্রিম টাকা লাগবে না, পণ্য হাতে পেয়ে দেখে টাকা দিন।",
    selectedProduct: "নির্বাচিত পণ্য",
    fullNameLabel: "আপনার সম্পূর্ণ নাম (ঐচ্ছিক)",
    fullNamePlaceholder: "উদা: মোঃ আব্দুর রহিম",
    phoneLabel: "মোবাইল নম্বর",
    phonePlaceholder: "উদা: 017XXXXXXXX",
    phoneHelp: "এই নম্বরে আমরা ফোন করে অর্ডার কনফার্ম করব",
    zoneLabel: "ডেলিভারি এলাকা বেছে নিন",
    insideDhaka: "ঢাকার ভিতরে",
    insideDhakaFee: "ডেলিভারি চার্জ ৳৭০",
    outsideDhaka: "ঢাকার বাইরে",
    outsideDhakaFee: "ডেলিভারি চার্জ ৳১৩০",
    addressLabel: "সম্পূর্ণ ডেলিভারি ঠিকানা (ঐচ্ছিক)",
    addressPlaceholder: "বাড়ি নং, রোড নং, এলাকা বা থানা ও জেলার নাম লিখুন...",
    paymentMethodLabel: "পেমেন্ট পদ্ধতি:",
    codLabel: "ক্যাশ অন ডেলিভারি (পণ্য পেয়ে টাকা দিন)",
    subtotal: "পণ্যের মূল্য:",
    deliveryCharge: "ডেলিভারি চার্জ:",
    totalAmount: "সর্বমোট প্রদেয়:",
    confirmOrderBtn: "অর্ডার নিশ্চিত করুন",
    processingOrder: "অর্ডার প্রসেস হচ্ছে...",
    cancelBtn: "ফিরে যান",
    // Success view
    successTitle: "আপনার অর্ডারটি সফলভাবে গ্রহণ করা হয়েছে!",
    orderNumberLabel: "অর্ডার নম্বর:",
    callConfirmationNotice: "আমাদের প্রতিনিধি অল্প কিছুক্ষণের মধ্যেই আপনাকে ফোন করে ডেলিভারি ও ঠিকানা নিশ্চিত করবেন।",
    amountDueOnDelivery: "ডেলিভারির সময় ক্যাশ পরিশোধ করবেন:",
    customerNameLabel: "গ্রাহকের নাম:",
    deliveryAddressLabel: "ডেলিভারি ঠিকানা:",
    callHotlineBtn: "সরাসরি ফোনে কথা বলুন",
    whatsappBtn: "হোয়াটসঅ্যাপে কথা বলুন",
    backToShopBtn: "দোকানে ফিরে যান",
    // Cart Sheet & Actions
    cartTitle: "আপনার শপিং কার্ট",
    cartEmptyTitle: "কার্ট বর্তমানে খালি",
    cartEmptySubtitle: "দোকানের খাঁটি গুড় পণ্য দেখে পছন্দ অনুযায়ী কার্টে যোগ করুন।",
    addToCartBtn: "কার্টে যোগ করুন",
    buyNowBtn: "এখনই অর্ডার করুন",
    addedToCartNotice: "কার্টে যোগ হয়েছে!",
    viewCartBtn: "কার্ট দেখুন",
    checkoutNowBtn: "অর্ডার করুন (ক্যাশ অন ডেলিভারি)",
    clearCartBtn: "কার্ট খালি করুন",
    itemsCount: "টি পণ্য",
    // Contact Section
    contactSectionBadge: "সরাসরি যোগাযোগ ও অর্ডার",
    contactSectionTitle: "যেকোনো তথ্যে বা সরাসরি অর্ডারে আমাদের সাথে যোগাযোগ করুন",
    phoneCallTitle: "সরাসরি ফোন কল",
    phoneCallSub: "বয়স্ক ও দ্রুত অর্ডারের জন্য ১-ট্যাপে সরাসরি কথা বলুন",
    callNowBtn: "এখনই কল করুন",
    copyNumberBtn: "নম্বর কপি করুন",
    numberCopied: "নম্বর কপি হয়েছে!",
    whatsappTitle: "WhatsApp চ্যাট",
    whatsappSub: "গুড়ের ছবি, ভিডিও দেখতে বা মেসেজে অর্ডার করতে",
    whatsappChatBtn: "হোয়াটসঅ্যাপ মেসেজ",
    imoTitle: "ইমো (IMO) কল ও মেসেজ",
    imoSub: "দেশ ও বিদেশের ইমো ব্যবহারকারীদের জন্য সার্বক্ষণিক সংযোগ",
    imoLaunchBtn: "ইমোতে কথা বলুন",
    messengerTitle: "Facebook মেসেঞ্জার",
    messengerSub: "ফেসবুক মেসেঞ্জারে সরাসরি কথা বলুন বা ইনবক্স করুন",
    messengerChatBtn: "মেসেঞ্জারে চ্যাট করুন",
    smsTitle: "সাধারণ এসএমএস (SMS)",
    smsSub: "ইন্টারনেট ছাড়া সরাসরি এসএমএস পাঠিয়ে অর্ডার করুন",
    smsSendBtn: "এসএমএস পাঠান",
    locationHeading: "উৎপাদন কেন্দ্র ও ঠিকানা",
    locationText: "বাঘা, রাজশাহী (ঐতিহ্যবাহী খাঁটি গুড়ের এলাকা)",
    hoursHeading: "যোগাযোগের সময়",
    hoursText: "প্রতিদিন সকাল ৮:০০টা - রাত ১০:০০টা",
    viewProductsBtn: "পণ্যগুলো দেখুন ও অর্ডার করুন",
    // Phone Order Help Section
    phoneHelpBadge: "সহজ ১-ট্যাপে ফোন অর্ডার",
    phoneHelpTitle: "অর্ডার করতে সমস্যা হচ্ছে? শুধু আপনার নম্বর দিন!",
    phoneHelpSubtitle:
      "অনলাইন সিস্টেম না বুঝলে বা অর্ডার করতে কষ্ট হলে কোনো চিন্তা নেই। নিচে শুধু আপনার মোবাইল নম্বরটি লিখে পাঠিয়ে দিন, আমাদের প্রতিনিধি নিজেই সরাসরি কল করে আপনার পছন্দ জেনে অর্ডারটি চূড়ান্ত করে নেবেন।",
    phoneHelpInputLabel: "আপনার মোবাইল নম্বরটি লিখুন",
    phoneHelpInputPlaceholder: "01XXXXXXXXX বা 1XXXXXXXXX",
    phoneHelpNameLabel: "আপনার নাম (ঐচ্ছিক)",
    phoneHelpNamePlaceholder: "উদা: মোঃ আব্দুর রহিম",
    phoneHelpNoteLabel: "কোন গুড় কতটুকু চান? (ঐচ্ছিক)",
    phoneHelpNotePlaceholder: "যেমন: ২ কেজি পাটালি বা ১ বৈয়াম ঝোলা গুড়...",
    phoneHelpSubmitBtn: "আমাকে কল করুন ও অর্ডার নিন",
    phoneHelpSubmitting: "অনুরোধ পাঠানো হচ্ছে...",
    phoneHelpAutoSubmitting: "স্বয়ংক্রিয়ভাবে জমা হচ্ছে...",
    phoneHelpAutoSubmitHint: "সঠিক নম্বর লিখলেই স্বয়ংক্রিয়ভাবে অনুরোধ জমা হবে",
    phoneHelpValidBadge: "সঠিক মোবাইল নম্বর",
    phoneHelpInvalidError:
      "অনুগ্রহ করে একটি সঠিক বাংলাদেশী মোবাইল নম্বর লিখুন (উদা: 01XXXXXXXXX বা +8801XXXXXXXXX)।",
    phoneHelpOrCallDirect: "অথবা জরুরি প্রয়োজনে সরাসরি হটলাইনে ডায়াল করুন:",
    phoneHelpTrustCall: "আমরাই আপনাকে সরাসরি কল করব",
    phoneHelpTrustCod: "ক্যাশ অন ডেলিভারি (পণ্য পেয়ে টাকা দিন)",
    phoneHelpTrustPure: "১০০% খাঁটি রাজশাহীর খেজুর গুড়",
    // Success Modal
    phoneHelpModalTitle: "ধন্যবাদ! আপনার অনুরোধ সফলভাবে পেয়েছি",
    phoneHelpModalDesc:
      "আমাদের প্রতিনিধি অল্প কিছুক্ষণের মধ্যেই আপনার নম্বরে কল করে আপনার পছন্দের গুড় ও ডেলিভারির ঠিকানা জেনে নেবেন।",
    phoneHelpModalNumberLabel: "গৃহীত মোবাইল নম্বর:",
    phoneHelpModalOrderRefLabel: "অনুরোধ রেফারেন্স নং:",
    phoneHelpModalCloseBtn: "ঠিক আছে",
    phoneHelpModalBrowseBtn: "পণ্যগুলো ঘুরে দেখুন",
    phoneHelpModalCallHotline: "হটলাইনে কল করুন",
    // Why Buy From Us Section
    whyBuyBadge: "কেন আমাদের গুড় সেরা?",
    whyBuyTitle: "আমাদের থেকেই কেন গুড় কিনবেন?",
    whyBuyReasonPriceTitle: "গলাকাটা দাম মুক্ত",
    whyBuyReasonPriceDesc:
      "যেহেতু গুড় আমরা নিজেরাই বানাই, শুধু আমাদের থেকেই নিতে পারবেন নায্য মূল্যে।",
    whyBuyReason5Title: "নিরাপদ ফুড-গ্রেড প্যাকেজিং",
    whyBuyReason5Desc:
      "স্বাস্থ্যসম্মত ফুড-গ্রেড ও মজবুত প্যাকেজিং, যাতে দূরদূরান্তে ডেলিভারির সময়ও গুড়ের স্বাদ ও সতেজতা অক্ষুণ্ণ থাকে।",
    whyBuyReason6Title: "সরাসরি উৎপাদনস্থল থেকে হোম ডেলিভারি",
    whyBuyReason6Desc:
      "কোনো মধ্যস্বত্বভোগী বা দালাল ছাড়া আমাদের বাসা থেকে সরাসরি দ্রুততম কুরিয়ারে দেশের যেকোনো প্রান্তে আপনার দরজায় পৌঁছে দেওয়া হয়।",
    whyBuyGuaranteeTitle: "শতভাগ খাঁটিত্বের নিশ্চয়তা ও সহজ রিটার্ন",
    whyBuyGuaranteeDesc:
      "গুড়ের খাঁটিত্ব বা মান নিয়ে সামান্যতম অসন্তুষ্টি থাকলে ডেলিভারির সময় কোনো চার্জ ছাড়াই তাৎক্ষণিক ফেরত দেওয়ার পূর্ণ সুবিধা রয়েছে।",
    whyBuyBrowseBtn: "পণ্যগুলো দেখুন ও এখনই অর্ডার করুন",
    // Business Introduction Section (Hero & Brand Story)
    introBadge: "ঐতিহ্যবাহী খাঁটি গুড়ের বিশ্বস্ত ঠিকানা",
    introHeroTitle: "বাঘার ঐতিহ্যবাহী খেজুরের খাঁটি গুড়",
    introHeroSubtitle:
      "আমার নিজের বাসায় তৈরী গুড়, গলাকাটা দাম মুক্ত",
    introOriginBadge: "বাঘা, রাজশাহী থেকে সরাসরি",
    introPurityBadge: "১০০% চিনি ও কেমিক্যালমুক্ত",
    introCodBadge: "দেখে মূল্য পরিশোধ (COD)",
    introExploreProductsBtn: "পণ্যগুলো দেখুন ও অর্ডার করুন",
    introDirectOrderBtn: "সরাসরি ফোনে অর্ডার",
    introLearnMoreBtn: "আমাদের গল্প ও ঐতিহ্য",
    introMissionTitle: "আমাদের লক্ষ্য ও ব্যবসার প্রতিশ্রুতি",
    introMissionDesc:
      "বাজারের চিনি ও ক্ষতিকর কেমিক্যাল মেশানো ভেজাল গুড়ের ভিড়ে আমরা প্রতিজ্ঞাবদ্ধ—আপনাকে দেব আসল বাঘার সুবাসিত, দানাদার ও অমৃত স্বাদের খাঁটি গুড়। কোনো মধ্যস্বত্বভোগী নেই, গাছিদের ন্যায্য পারিশ্রমিক নিশ্চিত করে সরাসরি পৌঁছে দিচ্ছি খাঁটি প্রাকৃতিক মিষ্টি।",
    introPillar1Title: "১০০% প্রাকৃতিক ও নির্ভেজাল",
    introPillar1Desc: "কোনো চিনি, কৃত্রিম রঙ বা ক্ষতিকর হাইড্রোজ ছাড়া খাঁটি খেজুরের তাজা রসে তৈরি।",
    introPillar2Title: "বাঘার গাছিদের হাতের কারিগরি",
    introPillar2Desc: "বংশপরম্পরায় দক্ষ গাছিদের নিজস্ব তত্ত্বাবধানে মাটির চুলায় মৃদু কাঠের আঁচে জ্বাল।",
    introPillar3Title: "শীতের ভোরের আসল ঘ্রাণ",
    introPillar3Desc: "ভোরবেলার কুয়াশাভেজা তাজা রসের অতুলনীয় প্রাকৃতিক সুবাস ও খাঁটি দানাদার টেক্সচার।",
    introPillar4Title: "সারা দেশে ক্যাশ অন ডেলিভারি",
    introPillar4Desc: "কোনো অগ্রিম টাকা নেই। কুরিয়ারে হাতে পেয়ে গুড় দেখে ও ঘ্রাণ নিয়ে মূল্য পরিশোধ করুন।",
    introStat1Number: "20+",
    introStat1Label: "বছরের পারিবারিক ঐতিহ্য",
    introStat2Number: "5,000+",
    introStat2Label: "সন্তুষ্ট পরিবারের বিশ্বস্ততা",
    introStat3Number: "100%",
    introStat3Label: "খাঁটিত্ব ও গুণমানের নিশ্চয়তা",
    introStat4Number: "64",
    introStat4Label: "জেলায় দ্রুত হোম ডেলিভারি",
    introHeritageHeading: "আমাদের ঐতিহ্য ও উৎপত্তি",
    introHeritageText:
      "রাজশাহীর বাঘা অঞ্চল শতাব্দী প্রাচীনকাল থেকেই খাঁটি খেজুর গুড়ের ঐতিহ্যবাহী কেন্দ্র। আমাদের পরিবার ও স্থানীয় গাছিরা প্রজন্মের পর প্রজন্ম ধরে এই শিল্পকে বাঁচিয়ে রেখেছেন। শীতের শুরুতে প্রতিটি গাছ পরম যত্নে কেটে মাটির হাঁড়িতে সংগৃহীত রস দিয়ে নিপুণ দক্ষতায় তৈরি হয় পাটালি ও ঝোলা গুড়।",
    introCustomerPromise: "গ্রাহক সন্তুষ্টিই আমাদের প্রথম অগ্রাধিকার—পণ্য পছন্দ না হলে তাৎক্ষণিক ফেরত সুবিধা।",
    navIntro: "পরিচিতি",
    navWhyBuy: "কেন সেরা",
    navProducts: "পণ্যসমূহ",
    navContact: "যোগাযোগ ও অর্ডার",
    navCheckout: "চেকআউট",
  },
  en: {
    storeName: "Gramayon",
    storeSubtitle: "Authentic & artisanal jaggery directly from village harvesters",
    hotlineLabel: "Call Us Directly",
    hotlineNumber: "01712-345678",
    langToggle: "বাংলা",
    authenticityBadge: "100% Pure & Natural",
    heritageBadge: "Artisanal Village Harvest",
    guaranteeBadge: "Inspect before paying COD",
    packSizeLabel: "Select Weight or Size:",
    quantityLabel: "Quantity:",
    priceLabel: "Price:",
    orderNowBtn: "Order Now",
    scrollHint: "Scroll down to see the next product",
    productCounter: "Product",
    outOfStock: "Out of Stock",
    inStock: "In Stock",
    // Quick Order Sheet
    orderSheetTitle: "Quick 1-Step Order",
    orderSheetSubtitle: "No advance payment needed. Inspect the package and pay cash on delivery.",
    selectedProduct: "Selected Item",
    fullNameLabel: "Full Name (Optional)",
    fullNamePlaceholder: "e.g. Md. Abdur Rahim",
    phoneLabel: "Mobile Number",
    phonePlaceholder: "e.g. 017XXXXXXXX",
    phoneHelp: "We will call this number to confirm delivery",
    zoneLabel: "Delivery Area",
    insideDhaka: "Inside Dhaka",
    insideDhakaFee: "Delivery fee ৳70",
    outsideDhaka: "Outside Dhaka",
    outsideDhakaFee: "Delivery fee ৳130",
    addressLabel: "Full Delivery Address (Optional)",
    addressPlaceholder: "House, Road, Area, Thana or District name...",
    paymentMethodLabel: "Payment Method:",
    codLabel: "Cash on Delivery (Pay when received)",
    subtotal: "Item Price:",
    deliveryCharge: "Delivery Fee:",
    totalAmount: "Total Payable:",
    confirmOrderBtn: "Confirm Order",
    processingOrder: "Processing your order...",
    cancelBtn: "Go Back",
    // Success view
    successTitle: "Your Order Has Been Placed Successfully!",
    orderNumberLabel: "Order Number:",
    callConfirmationNotice: "Our representative will call you shortly to confirm the delivery date and address.",
    amountDueOnDelivery: "Amount to pay upon delivery:",
    customerNameLabel: "Customer Name:",
    deliveryAddressLabel: "Delivery Address:",
    callHotlineBtn: "Call Us Now",
    whatsappBtn: "Chat on WhatsApp",
    backToShopBtn: "Back to Shop",
    // Cart Sheet & Actions
    cartTitle: "Your Shopping Cart",
    cartEmptyTitle: "Your Cart is Empty",
    cartEmptySubtitle: "Browse our pure molasses products and add items to your cart.",
    addToCartBtn: "Add to Cart",
    buyNowBtn: "Order Now",
    addedToCartNotice: "Added to cart!",
    viewCartBtn: "View Cart",
    checkoutNowBtn: "Proceed to Checkout (COD)",
    clearCartBtn: "Empty Cart",
    itemsCount: "items",
    // Contact Section
    contactSectionBadge: "Direct Contact & Support",
    contactSectionTitle: "Connect for Inquiries or Direct Orders",
    phoneCallTitle: "Direct Phone Call",
    phoneCallSub: "1-Tap direct phone call for instant assistance",
    callNowBtn: "Call Now",
    copyNumberBtn: "Copy Number",
    numberCopied: "Number Copied!",
    whatsappTitle: "WhatsApp Chat",
    whatsappSub: "Chat, view harvest photos & videos, or order directly",
    whatsappChatBtn: "Chat on WhatsApp",
    imoTitle: "IMO Call & Chat",
    imoSub: "Seamless audio/video calls for domestic and overseas IMO users",
    imoLaunchBtn: "Open IMO",
    messengerTitle: "Facebook Messenger",
    messengerSub: "Send direct inbox messages via Facebook Messenger",
    messengerChatBtn: "Chat on Messenger",
    smsTitle: "Direct SMS",
    smsSub: "Send order details via simple mobile text message",
    smsSendBtn: "Send SMS",
    locationHeading: "Production Hub & Address",
    locationText: "Bagha, Rajshahi (Authentic Date Palm Belt, Bangladesh)",
    hoursHeading: "Support Hours",
    hoursText: "Daily 8:00 AM - 10:00 PM",
    viewProductsBtn: "View Products & Order",
    // Phone Order Help Section
    phoneHelpBadge: "Easy 1-Tap Phone Order",
    phoneHelpTitle: "Trouble ordering online? Just leave your phone number!",
    phoneHelpSubtitle:
      "Don't worry if online ordering feels confusing. Simply submit your mobile number below, and our team will call you back directly to assist and take your order.",
    phoneHelpInputLabel: "Enter your mobile number",
    phoneHelpInputPlaceholder: "01XXXXXXXXX or +8801XXXXXXXXX",
    phoneHelpNameLabel: "Your Name (Optional)",
    phoneHelpNamePlaceholder: "e.g. John Doe",
    phoneHelpNoteLabel: "Any preference or quantity? (Optional)",
    phoneHelpNotePlaceholder: "e.g. 2kg Patali Gur or Liquid Gur...",
    phoneHelpSubmitBtn: "Call Me to Take My Order",
    phoneHelpSubmitting: "Submitting request...",
    phoneHelpAutoSubmitting: "Submitting automatically...",
    phoneHelpAutoSubmitHint: "Submits automatically once a valid number is entered",
    phoneHelpValidBadge: "Valid mobile number",
    phoneHelpInvalidError:
      "Please enter a valid Bangladeshi mobile number (e.g. 01XXXXXXXXX or +8801XXXXXXXXX).",
    phoneHelpOrCallDirect: "Or call our hotline directly:",
    phoneHelpTrustCall: "We will call you back promptly",
    phoneHelpTrustCod: "Cash on Delivery (Pay upon delivery)",
    phoneHelpTrustPure: "100% Pure & Authentic Molasses",
    // Success Modal
    phoneHelpModalTitle: "Thank You! Request Received",
    phoneHelpModalDesc:
      "Our representative will call your number shortly to help you finalize your order and delivery address.",
    phoneHelpModalNumberLabel: "Submitted Phone:",
    phoneHelpModalOrderRefLabel: "Request Reference No:",
    phoneHelpModalCloseBtn: "Close",
    phoneHelpModalBrowseBtn: "Browse Products",
    phoneHelpModalCallHotline: "Call Hotline",
    // Why Buy From Us Section
    whyBuyBadge: "Why Choose Us",
    whyBuyTitle: "Why Buy Jaggery From Us?",
    whyBuyReasonPriceTitle: "No Exorbitant Prices",
    whyBuyReasonPriceDesc:
      "Since we make the jaggery ourselves, you get authentic quality at a truly fair price directly from us.",
    whyBuyReason5Title: "Safe Food-Grade Packaging",
    whyBuyReason5Desc:
      "Hygienic food-grade and robust packaging so freshness, aroma, and taste remain perfectly intact even during distant deliveries.",
    whyBuyReason6Title: "Direct Source to Doorstep",
    whyBuyReason6Desc:
      "No middlemen or wholesale storage delays. Shipped directly from our home to your doorstep nationwide.",
    whyBuyGuaranteeTitle: "100% Authenticity Guarantee & Easy Return",
    whyBuyGuaranteeDesc:
      "If you have any doubt about the purity, you have full freedom to return it instantly upon delivery with zero hassle.",
    whyBuyBrowseBtn: "Browse Products & Order Now",
    // Business Introduction Section (Hero & Brand Story)
    introBadge: "Authentic & Pure Jaggery from Bagha, Rajshahi",
    introHeroTitle: "Authentic Artisanal Date Palm Molasses & Jaggery",
    introHeroSubtitle:
      "Handcrafted by generational village harvesters from fresh dawn-tapped sap, slowly simmered over wood-fired clay hearths. 100% natural, chemical-free, and zero added sugar — straight from the source to your table.",
    introOriginBadge: "Direct from Bagha, Rajshahi",
    introPurityBadge: "100% Sugar & Chemical Free",
    introCodBadge: "Inspect before paying (COD)",
    introExploreProductsBtn: "View Products & Order",
    introDirectOrderBtn: "Direct Phone Order",
    introLearnMoreBtn: "Our Heritage & Story",
    introMissionTitle: "Our Mission & Commitment",
    introMissionDesc:
      "In a market inundated with sugar syrups, artificial colors, and harmful hydrose, we stand firm on 100% purity. By sourcing directly from skilled artisans in Bagha and ensuring fair wages, we deliver authentic, wholesome, and delicious molasses to health-conscious families across Bangladesh.",
    introPillar1Title: "100% Natural & Chemical Free",
    introPillar1Desc: "Zero added sugar, preservatives, or chemical bleaching agents like hydrose.",
    introPillar2Title: "Artisanal Generational Craft",
    introPillar2Desc: "Prepared by hereditary artisans over traditional wood-fired earthen hearths.",
    introPillar3Title: "Irresistible Winter Dawn Aroma",
    introPillar3Desc: "The unmistakable fragrance and granulated crystalline texture of pure morning sap.",
    introPillar4Title: "Nationwide Cash on Delivery",
    introPillar4Desc: "Zero advance payment risk. Inspect color and aroma upon arrival before paying.",
    introStat1Number: "20+",
    introStat1Label: "Years of Family Heritage",
    introStat2Number: "5,000+",
    introStat2Label: "Happy Families Served",
    introStat3Number: "100%",
    introStat3Label: "Purity & Quality Guaranteed",
    introStat4Number: "64",
    introStat4Label: "Districts Delivery Network",
    introHeritageHeading: "Our Heritage & Origins",
    introHeritageText:
      "Bagha in Rajshahi has for centuries been celebrated as the true heartland of authentic date palm molasses. Generational artisans tap the trees with utmost care at dawn, gathering pure nectar in earthen pots and boiling it patiently into rich patali blocks and luscious liquid gur.",
    introCustomerPromise: "Your complete satisfaction is our priority — unconditional instant return if not fully satisfied.",
    navIntro: "About",
    navWhyBuy: "Why Us",
    navProducts: "Products",
    navContact: "Contact & Order",
    navCheckout: "Checkout",
  },
} as const;

