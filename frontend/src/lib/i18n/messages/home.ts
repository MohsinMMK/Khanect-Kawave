/** Home text every page may need: the error pages and the setup wizard. */
export const homeEn = {
  // Setup wizard retries
  "home.onboarding.retrySave": "Retry saving setup",
  "home.onboarding.retryFinish": "Retry finishing setup",

  // Page that could not open (router error and not-found pages)
  "home.routeError.title": "This page could not be opened",
  "home.routeError.text": "Check the connection and try again.",
  "home.routeError.missingTitle": "Not found",
  "home.routeError.missingText":
    "This page or record does not exist here. It may have been removed, or the link may be wrong.",
  "home.routeError.goHome": "Go to Home",
} satisfies Record<string, string>

export const homeAr: Record<keyof typeof homeEn, string> = {
  // Setup wizard retries
  "home.onboarding.retrySave": "إعادة محاولة حفظ الإعداد",
  "home.onboarding.retryFinish": "إعادة محاولة إنهاء الإعداد",

  // Page that could not open (router error and not-found pages)
  "home.routeError.title": "تعذّر فتح هذه الصفحة",
  "home.routeError.text": "تحقق من الاتصال ثم حاول مرة أخرى.",
  "home.routeError.missingTitle": "غير موجود",
  "home.routeError.missingText":
    "هذه الصفحة أو هذا السجل غير موجود هنا. ربما حُذف أو أن الرابط غير صحيح.",
  "home.routeError.goHome": "الذهاب إلى الرئيسية",
}
