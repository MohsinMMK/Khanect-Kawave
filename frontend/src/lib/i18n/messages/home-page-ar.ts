import type { homePageEn } from "./home-page-en"

/** The Home page's words in Arabic; loads with the `/` route. */
export const homePageAr: Record<keyof typeof homePageEn, string> = {
  // Shared words
  "home.accountingPeriod": "الدفاتر",
  "home.till": "الصندوق",
  "home.unavailable": "غير متاح",
  "home.shopDetails": "تفاصيل المتجر",
  "home.addFirstProduct": "أضف أول صنف",

  // Header and shop status
  "home.header.region": "الإجراء التالي",
  "home.status.title": "حالة المتجر",
  "home.status.askToOpenPeriod": "اطلب من المالك أو المحاسب فتح الدفاتر لليوم.",
  "home.period.checking": "جارٍ التحقق من الدفاتر",
  "home.period.statusUnavailable": "حالة الدفاتر غير متاحة",
  "home.period.openNamed": "مفتوحة · {name}",
  "home.period.closedNamed": "مغلقة · {name}",
  "home.period.notOpen": "غير مفتوحة لليوم",
  "home.period.explain":
    "لا يمكن حفظ المبيعات والسجلات الأخرى حتى تُفتح الدفاتر لليوم.",
  "home.till.checking": "جارٍ التحقق من الصندوق",
  "home.till.statusUnavailable": "حالة الصندوق غير متاحة",
  "home.till.open": "الصندوق مفتوح",
  "home.till.closed": "الصندوق مغلق",
  "home.action.wait": "انتظر",
  "home.action.retry": "إعادة المحاولة",
  "home.action.retryPeriod": "إعادة تحميل الدفاتر",
  "home.action.retryTill": "إعادة تحميل الصندوق",
  "home.action.openPeriod": "افتح دفاتر {year}",
  "home.action.reopenPeriod": "أعد فتح دفاتر {name}",
  "home.action.openPeriodShort": "الدفاتر",
  "home.action.openTill": "فتح الصندوق",

  // Today's overview
  "home.overview.region": "ملخص اليوم",
  "home.overview.salesToday": "مبيعات اليوم",
  "home.overview.checking": "جارٍ التحقق…",
  "home.overview.salesNote": "المبيعات قبل المرتجعات · بتوقيت المتجر",
  "home.overview.retry": "إعادة تحميل الأرقام",
  "home.overview.salesCount": "عدد المبيعات",
  "home.overview.salesCountNote": "المبيعات المنجزة اليوم",
  "home.overview.devices": "الأجهزة في المخزون",
  "home.overview.devicesNote": "متاحة للبيع",

  // Table service today
  "home.tables.region": "خدمة الطاولات اليوم",
  "home.tables.open": "الطاولات المفتوحة",
  "home.tables.openNote": "طاولات لديها طلب مفتوح",
  "home.tables.averageBill": "متوسط الفاتورة",
  "home.tables.averageBillNote": "مبيعات اليوم لكل عملية بيع، قبل الإكراميات",
  "home.tables.topItems": "الأصناف الأكثر مبيعًا اليوم",
  "home.tables.noItems": "لم يُبع شيء بعد اليوم",

  // Things to do
  "home.alerts.title": "مهام مطلوبة",
  "home.alerts.note": "أمور تحتاج إلى متابعة",
  "home.alerts.description": "ما يحتاج إلى متابعة الآن",
  "home.alerts.checking": "جارٍ التحقق مما يحتاج إلى متابعة.",
  "home.alerts.loadFailed": "تعذّر تحميل هذه القائمة. حاول مرة أخرى.",
  "home.alerts.empty": "لا توجد إجراءات تحتاج إلى متابعة حاليًا.",
  "home.alerts.reload": "إعادة تحميل التنبيهات",

  // Sales & customers tasks
  "home.sales.heading": "المبيعات والعملاء",
  "home.sales.newSaleNote": "أضف الأصناف واستلم الدفعة",
  "home.sales.newInvoiceNote": "أصدر فاتورة لعميل عن عملية بيع",
  "home.sales.newQuoteNote": "أرسل للعميل سعرًا قبل الشراء",
  "home.sales.addCustomerNote": "احفظ شخصًا أو شركة تبيع لهم",
  "home.sales.customersNote": "ابحث عن بيانات العملاء أو حدّثها",

  // Stock tasks
  "home.stock.headingBooks": "المخزون والموردون",
  "home.stock.headingDevices": "المخزون والأجهزة",
  "home.stock.purchaseNote":
    "أضف المخزون الذي اشتريته من مورد والمبلغ الذي دفعته",
  "home.stock.addItemNote": "أضف منتجًا أو إكسسوارًا أو خدمة للبيع",
  "home.stock.addItemNoteGeneral": "أضف منتجًا أو خدمة للبيع",
  "home.stock.addSupplierNote": "احفظ شركة تشتري منها المخزون",
  "home.stock.browseCatalog": "تصفح الأصناف",
  "home.stock.catalogNote": "ابحث عن المنتجات والإكسسوارات والخدمات",
  "home.stock.devices": "عرض الأجهزة",
  "home.stock.devicesNote": "ابحث عن جهاز برقم IMEI أو الرقم التسلسلي",

  // Shop details sheet
  "home.details.tillOpened": "فُتح في {date}",
  "home.details.currency": "العملة",
  "home.details.tax": "الضريبة",
  "home.details.checkingStatus": "جارٍ التحقق من الحالة",

  // Setup checklist
  "home.setup.title": "قائمة الإعداد",
  "home.setup.progress": "تم {done} من {total}",
  "home.setup.loadFailed": "تعذّر تحميل خطوات الإعداد.",
  "home.setup.reload": "إعادة تحميل قائمة الإعداد",
  "home.setup.product.text":
    "العلامة والطراز والسعر. امسح الباركود ليجده الصندوق.",
  "home.setup.stock": "أضف مخزونك الافتتاحي أو سجّل عملية شراء",
  "home.setup.stock.purchase": "سجّل ما اشتريته مع تكلفته. الحفظ يضيف المخزون.",
  "home.setup.stock.opening": "تم تسجيل مخزونك.",
  "home.setup.sale": "أتمم أول عملية بيع",
  "home.setup.sale.text": "امسح الأصناف أو ابحث عنها، ثم استلم الدفع.",
  "home.setup.team": "أضف موظفًا",
  "home.setup.team.text":
    "اختياري. يحصل الكاشير والمحاسب على تسجيل دخول خاص بكلٍّ منهما.",
  "home.setup.done": "تم",
  "home.setup.toDo": "مطلوب",
}
