/**
 * First-run help inside the app: one-time tips, teaching empty registers and
 * the controls every piece shares. Each piece shows once per person and can be
 * shown again from Settings › Help. The welcome's and the screen tour's own
 * words load with them (`onboarding-tour.ts`).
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
  "onboarding.empty.catalog.1": "Add a product: its brand, model and price.",
  "onboarding.empty.catalog.2":
    "Choose device for IMEI or serial numbers, or accessory for counted items.",
  "onboarding.empty.catalog.3":
    "Record a purchase or starting stock so you can sell it.",
  "onboarding.empty.customers.1": "Add a name and a phone number.",
  "onboarding.empty.customers.2": "Or add the customer during a sale.",
  "onboarding.empty.devices.1":
    "Devices arrive when you record a purchase or a trade-in.",
  "onboarding.empty.devices.2":
    "Each one is tracked by its IMEI or serial number from then on.",

  // Settings › Help
  "onboarding.help.title": "Learn Kawave",
  "onboarding.help.guide": "Getting started guide",
  "onboarding.help.openGuide": "Open",
  "onboarding.help.tour": "Screen tour",
  "onboarding.help.startTour": "Start",
  "onboarding.help.welcome": "Welcome",
  "onboarding.help.showWelcome": "Show",
  "onboarding.help.tips": "Tips",
  "onboarding.help.showTips": "Show tips again",
  "onboarding.help.tipsShown": "Tips will show again",
  "onboarding.help.tipsFailed": "Tips could not be reset",

  // Shop setup › done (a shop started by signup)
  "onboarding.done.access": "How your shop opens",
  "onboarding.done.next": "Next steps",
  "onboarding.done.now": "Now",
  "onboarding.done.check.title": "Khanect checks your shop",
  "onboarding.done.check.text": "Every new shop is checked before it opens.",
  "onboarding.done.open.title": "Your shop opens",
  "onboarding.done.open.text":
    "Enter the access code you were given, or wait. The page opens Home by itself once your shop is approved.",
  "onboarding.done.products.title": "Add your products",
  "onboarding.done.products.text": "Names, prices and stock for what you sell.",
  "onboarding.done.staff.title": "Invite your staff",
  "onboarding.done.staff.text": "Each person gets their own sign-in.",
  "onboarding.done.sale.title": "Make your first sale",
  "onboarding.done.sale.text":
    "Home opens with a short welcome and a Setup checklist that walks you through it.",

  // The welcome's moving pictures (shared with the landing page)
  "onboarding.art.newSale": "New sale",
  "onboarding.art.item": "{count} item",
  "onboarding.art.items": "{count} items",
  "onboarding.art.cable": "USB-C cable 1 m",
  "onboarding.art.case": "Clear case",
  "onboarding.art.total": "Total",
  "onboarding.art.paid": "Paid by card · receipt printed",
  "onboarding.art.takePayment": "Take payment",
  "onboarding.art.bought": "Bought",
  "onboarding.art.boughtFrom": "From Gulf Mobile Trading · 2 Nov",
  "onboarding.art.inStock": "In stock",
  "onboarding.art.mainShelf": "Main shelf",
  "onboarding.art.sold": "Sold",
  "onboarding.art.soldOn": "INV-1043 · 4 Nov",
  "onboarding.art.warranty": "Under warranty",
  "onboarding.art.warrantyUntil": "Until 4 Nov 2027",
  "onboarding.art.saleNumber": "Sale INV-1043",
  "onboarding.art.balanced": "Balanced",
  "onboarding.art.account": "Account",
  "onboarding.art.debit": "Debit",
  "onboarding.art.credit": "Credit",
  "onboarding.art.cardPayouts": "Card payouts due",
  "onboarding.art.sales": "Sales",
  "onboarding.art.costOfSales": "Cost of sales",
  "onboarding.art.stock": "Stock",
  "onboarding.art.posted": "Posted automatically",
  "onboarding.art.product": "Product",
  "onboarding.art.device": "Device",
  "onboarding.art.invoice": "Invoice",
  "onboarding.art.customer": "Customer",
  "onboarding.art.searchPlaceholder": "Search or jump to…",
  "onboarding.art.result": "{count} result",
  "onboarding.art.results": "{count} results",
  "onboarding.art.searchScope":
    "Invoices, quotes, people, products and devices",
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
  "onboarding.empty.catalog.1": "أضف منتجًا: علامته وطرازه وسعره.",
  "onboarding.empty.catalog.2":
    "اختر جهازًا لأرقام IMEI أو الأرقام التسلسلية، أو ملحقًا للأصناف المعدودة.",
  "onboarding.empty.catalog.3": "سجّل شراءً أو مخزونًا افتتاحيًا لتتمكن من بيعه.",
  "onboarding.empty.customers.1": "أضف اسمًا ورقم هاتف.",
  "onboarding.empty.customers.2": "أو أضف العميل أثناء البيع.",
  "onboarding.empty.devices.1": "تصل الأجهزة عند تسجيل شراء أو استبدال.",
  "onboarding.empty.devices.2":
    "يُتتبَّع كل جهاز برقم IMEI أو رقمه التسلسلي من ذلك الحين.",

  "onboarding.help.title": "تعلّم Kawave",
  "onboarding.help.guide": "دليل البدء",
  "onboarding.help.openGuide": "فتح",
  "onboarding.help.tour": "جولة في الشاشة",
  "onboarding.help.startTour": "ابدأ",
  "onboarding.help.welcome": "الترحيب",
  "onboarding.help.showWelcome": "عرض",
  "onboarding.help.tips": "النصائح",
  "onboarding.help.showTips": "أظهر النصائح مجددًا",
  "onboarding.help.tipsShown": "ستظهر النصائح مجددًا",
  "onboarding.help.tipsFailed": "تعذّرت إعادة ضبط النصائح",

  "onboarding.done.access": "كيف يُفتح متجرك",
  "onboarding.done.next": "الخطوات التالية",
  "onboarding.done.now": "الآن",
  "onboarding.done.check.title": "تراجع Khanect متجرك",
  "onboarding.done.check.text": "يُراجَع كل متجر جديد قبل فتحه.",
  "onboarding.done.open.title": "يُفتح متجرك",
  "onboarding.done.open.text":
    "أدخل رمز الوصول الذي حصلت عليه، أو انتظر. تفتح الصفحة الرئيسية تلقائيًا بعد الموافقة على متجرك.",
  "onboarding.done.products.title": "أضف منتجاتك",
  "onboarding.done.products.text": "أسماء وأسعار ومخزون ما تبيعه.",
  "onboarding.done.staff.title": "ادعُ موظفيك",
  "onboarding.done.staff.text": "لكل شخص تسجيل دخول خاص به.",
  "onboarding.done.sale.title": "أتمم أول عملية بيع",
  "onboarding.done.sale.text":
    "تفتح الصفحة الرئيسية بترحيب قصير وقائمة إعداد ترشدك خطوة بخطوة.",

  "onboarding.art.newSale": "بيع جديد",
  "onboarding.art.item": "{count} صنف",
  "onboarding.art.items": "{count} أصناف",
  "onboarding.art.cable": "كابل USB-C بطول 1 م",
  "onboarding.art.case": "غطاء شفاف",
  "onboarding.art.total": "الإجمالي",
  "onboarding.art.paid": "دُفع بالبطاقة · طُبع الإيصال",
  "onboarding.art.takePayment": "استلام الدفع",
  "onboarding.art.bought": "اشتُري",
  "onboarding.art.boughtFrom": "من Gulf Mobile Trading · 2 نوفمبر",
  "onboarding.art.inStock": "في المخزون",
  "onboarding.art.mainShelf": "الرف الرئيسي",
  "onboarding.art.sold": "بيع",
  "onboarding.art.soldOn": "INV-1043 · 4 نوفمبر",
  "onboarding.art.warranty": "ضمن الضمان",
  "onboarding.art.warrantyUntil": "حتى 4 نوفمبر 2027",
  "onboarding.art.saleNumber": "بيع INV-1043",
  "onboarding.art.balanced": "متوازن",
  "onboarding.art.account": "الحساب",
  "onboarding.art.debit": "مدين",
  "onboarding.art.credit": "دائن",
  "onboarding.art.cardPayouts": "مستحقات البطاقات",
  "onboarding.art.sales": "المبيعات",
  "onboarding.art.costOfSales": "تكلفة المبيعات",
  "onboarding.art.stock": "المخزون",
  "onboarding.art.posted": "قُيّد تلقائيًا",
  "onboarding.art.product": "منتج",
  "onboarding.art.device": "جهاز",
  "onboarding.art.invoice": "فاتورة",
  "onboarding.art.customer": "عميل",
  "onboarding.art.searchPlaceholder": "ابحث أو انتقل إلى…",
  "onboarding.art.result": "{count} نتيجة",
  "onboarding.art.results": "{count} نتائج",
  "onboarding.art.searchScope":
    "الفواتير وعروض الأسعار والأشخاص والمنتجات والأجهزة",
}
