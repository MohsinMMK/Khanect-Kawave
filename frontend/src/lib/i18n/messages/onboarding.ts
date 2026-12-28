/**
 * First-run help inside the app: one-time tips, teaching empty registers and
 * the controls every piece shares. Each piece shows once per person and can be
 * shown again from Settings › Help. The welcome's, screen tour's and setup's
 * own words load with them (`onboarding-tour.ts`), as do the moving pictures'
 * (`onboarding-art.ts`).
 */
export const onboardingEn = {
  // Shared controls
  "onboarding.next": "Next",
  "onboarding.back": "Back",
  "onboarding.skip": "Skip",
  "onboarding.done": "Done",
  "onboarding.gotIt": "Got it",
  "onboarding.do": "Do",
  "onboarding.avoid": "Avoid",
  "onboarding.stepOf": "{step} of {total}",
  "onboarding.slides": "Welcome slides",
  "onboarding.slide": "Slide {step}: {title}",

  // Tips at the point of need
  "onboarding.tip.sell.title": "How a sale goes",
  "onboarding.tip.sell.text":
    "Add items by scanning or searching, choose the customer if you need one, then take payment.",
  "onboarding.tip.purchase.title": "This is how stock arrives",
  "onboarding.tip.purchase.text":
    "Record what you received with its cost. Devices need their IMEI or serial number here.",

  // Teaching empty registers
  "onboarding.empty.steps": "How to start",
  "onboarding.empty.customers.1": "Add a name and a phone number.",
  "onboarding.empty.customers.2": "Or add the customer during a sale.",
  "onboarding.empty.devices.1":
    "Devices arrive when you record a purchase or a trade-in.",
  "onboarding.empty.devices.2":
    "Each one is tracked by its IMEI or serial number from then on.",
} satisfies Record<string, string>

export const onboardingAr: Record<keyof typeof onboardingEn, string> = {
  "onboarding.next": "التالي",
  "onboarding.back": "السابق",
  "onboarding.skip": "تخطَّ",
  "onboarding.done": "تم",
  "onboarding.gotIt": "فهمت",
  "onboarding.do": "افعل",
  "onboarding.avoid": "تجنّب",
  "onboarding.stepOf": "{step} من {total}",
  "onboarding.slides": "شرائح الترحيب",
  "onboarding.slide": "الشريحة {step}: {title}",

  "onboarding.tip.sell.title": "كيف يتم البيع",
  "onboarding.tip.sell.text":
    "أضف الأصناف بالمسح أو البحث، واختر العميل إن احتجت، ثم استلم الدفع.",
  "onboarding.tip.purchase.title": "هكذا يصل المخزون",
  "onboarding.tip.purchase.text":
    "سجّل ما استلمته مع تكلفته. تحتاج الأجهزة هنا إلى رقم IMEI أو الرقم التسلسلي.",

  "onboarding.empty.steps": "كيف تبدأ",
  "onboarding.empty.customers.1": "أضف اسمًا ورقم هاتف.",
  "onboarding.empty.customers.2": "أو أضف العميل أثناء البيع.",
  "onboarding.empty.devices.1": "تصل الأجهزة عند تسجيل شراء أو استبدال.",
  "onboarding.empty.devices.2":
    "يُتتبَّع كل جهاز برقم IMEI أو رقمه التسلسلي من ذلك الحين.",
}
