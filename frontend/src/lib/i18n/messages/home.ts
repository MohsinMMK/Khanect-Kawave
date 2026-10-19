/** Home page and its cards. */
export const homeEn = {
  // Shared words
  "home.accountingPeriod": "Books",
  "home.till": "Till",
  "home.unavailable": "Unavailable",
  "home.tryAgain": "Try again",
  "home.shopDetails": "Shop details",
  "home.addFirstProduct": "Add your first product",

  // Header and shop status
  "home.header.region": "Next action",
  "home.header.statusAndActions": "Shop status and actions",
  "home.status.trigger": "Shop status: {till}",
  "home.status.triggerWithBooks": "Shop status: {books}; {till}",
  "home.status.title": "Shop status",
  "home.status.askToOpenPeriod":
    "Ask an owner or accountant to open the books for today.",
  "home.period.checking": "Checking the books",
  "home.period.statusUnavailable": "Books status unavailable",
  "home.period.openNamed": "Open · {name}",
  "home.period.closedNamed": "Closed · {name}",
  "home.period.notOpen": "Not open for today",
  "home.period.explain":
    "Sales and other records can't be saved until the books are open for today.",
  "home.period.unavailableShort": "Books unavailable",
  "home.period.notOpenShort": "Books not open",
  "home.till.checking": "Checking till",
  "home.till.statusUnavailable": "Till status unavailable",
  "home.till.unavailableShort": "Till unavailable",
  "home.till.open": "Till is open",
  "home.till.closed": "Till is closed",
  "home.action.wait": "Wait",
  "home.action.retry": "Retry",
  "home.action.retryPeriod": "Retry books",
  "home.action.retryTill": "Retry till",
  "home.action.openPeriod": "Open the books for {year}",
  "home.action.reopenPeriod": "Reopen the books for {name}",
  "home.action.openPeriodShort": "Books",
  "home.action.askOwner": "Ask an owner or accountant",
  "home.action.openTill": "Open till",

  // Today's overview
  "home.overview.region": "Today's overview",
  "home.overview.salesToday": "Sales today",
  "home.overview.checking": "Checking…",
  "home.overview.salesNote": "Sales before returns · Qatar time",
  "home.overview.retry": "Retry figures",
  "home.overview.salesCount": "Number of sales",
  "home.overview.salesCountNote": "Sales made today",
  "home.overview.devices": "Devices in stock",
  "home.overview.devicesNote": "Available to sell",

  // Things to do
  "home.alerts.title": "Things to do",
  "home.alerts.note": "Items needing attention",
  "home.alerts.description": "What needs attention now",
  "home.alerts.checking": "Checking what needs attention.",
  "home.alerts.loadFailed": "Could not load this list. Try again.",
  "home.alerts.empty": "No current actions need attention.",

  // Sales & customers tasks
  "home.sales.heading": "Sales & customers",
  "home.sales.newSaleNote": "Add items and take payment",
  "home.sales.invoices": "Invoices and returns",
  "home.sales.invoicesNote": "View, print or return a sale",
  "home.sales.receipt": "Take customer payment",
  "home.sales.receiptNote": "Take money for unpaid invoices",
  "home.sales.addCustomers": "Add customers",
  "home.sales.addCustomersNote": "Add the people and businesses you sell to",
  "home.sales.customerBalances": "Customer balances",
  "home.sales.customerBalancesNote": "See what customers still owe",
  "home.sales.customersNote": "Find or update customer details",

  // Stock tasks
  "home.stock.headingBooks": "Stock & suppliers",
  "home.stock.headingDevices": "Stock & devices",
  "home.stock.purchase": "Record a purchase",
  "home.stock.purchaseNote":
    "Add stock you bought from a supplier, and what you paid",
  "home.stock.addItems": "Add items",
  "home.stock.browseCatalog": "Browse catalog",
  "home.stock.catalogNote": "Find products, accessories and services",
  "home.stock.devices": "View devices",
  "home.stock.devicesNote": "Find a device by its IMEI or serial number",

  // Shop details sheet
  "home.details.tillOpened": "Opened {date}",
  "home.details.currency": "Currency",
  "home.details.tax": "Tax",
  "home.details.checkingStatus": "Checking status",
  "home.details.taxNotConfigured": "not configured",

  // Setup checklist
  "home.setup.title": "Get ready to sell",
  "home.setup.loadFailed": "Setup steps could not be loaded.",
  "home.setup.stock": "Add your starting stock or record a purchase",
  "home.setup.done": "Done",
  "home.setup.toDo": "To do",
  "home.setup.open": "Open",
  "home.setup.openCatalog": "Open catalog",
  "home.setup.openPurchases": "Open purchases",
  "home.setup.openAccounting": "Open accounting",
  "home.setup.reviewAccounting": "Review accounting",
} satisfies Record<string, string>

export const homeAr: Record<keyof typeof homeEn, string> = {
  // Shared words
  "home.accountingPeriod": "الدفاتر",
  "home.till": "الصندوق",
  "home.unavailable": "غير متاح",
  "home.tryAgain": "حاول مرة أخرى",
  "home.shopDetails": "تفاصيل المتجر",
  "home.addFirstProduct": "أضف أول صنف",

  // Header and shop status
  "home.header.region": "الإجراء التالي",
  "home.header.statusAndActions": "حالة المتجر والإجراءات",
  "home.status.trigger": "حالة المتجر: {till}",
  "home.status.triggerWithBooks": "حالة المتجر: {books}؛ {till}",
  "home.status.title": "حالة المتجر",
  "home.status.askToOpenPeriod": "اطلب من المالك أو المحاسب فتح الدفاتر لليوم.",
  "home.period.checking": "جارٍ التحقق من الدفاتر",
  "home.period.statusUnavailable": "حالة الدفاتر غير متاحة",
  "home.period.openNamed": "مفتوحة · {name}",
  "home.period.closedNamed": "مغلقة · {name}",
  "home.period.notOpen": "غير مفتوحة لليوم",
  "home.period.explain":
    "لا يمكن حفظ المبيعات والسجلات الأخرى حتى تُفتح الدفاتر لليوم.",
  "home.period.unavailableShort": "الدفاتر غير متاحة",
  "home.period.notOpenShort": "الدفاتر غير مفتوحة",
  "home.till.checking": "جارٍ التحقق من الصندوق",
  "home.till.statusUnavailable": "حالة الصندوق غير متاحة",
  "home.till.unavailableShort": "الصندوق غير متاح",
  "home.till.open": "الصندوق مفتوح",
  "home.till.closed": "الصندوق مغلق",
  "home.action.wait": "انتظر",
  "home.action.retry": "إعادة المحاولة",
  "home.action.retryPeriod": "إعادة تحميل الدفاتر",
  "home.action.retryTill": "إعادة تحميل الصندوق",
  "home.action.openPeriod": "افتح دفاتر {year}",
  "home.action.reopenPeriod": "أعد فتح دفاتر {name}",
  "home.action.openPeriodShort": "الدفاتر",
  "home.action.askOwner": "اطلب من المالك أو المحاسب",
  "home.action.openTill": "فتح الصندوق",

  // Today's overview
  "home.overview.region": "ملخص اليوم",
  "home.overview.salesToday": "مبيعات اليوم",
  "home.overview.checking": "جارٍ التحقق…",
  "home.overview.salesNote": "المبيعات قبل المرتجعات · بتوقيت قطر",
  "home.overview.retry": "إعادة تحميل الأرقام",
  "home.overview.salesCount": "عدد المبيعات",
  "home.overview.salesCountNote": "المبيعات المنجزة اليوم",
  "home.overview.devices": "الأجهزة في المخزون",
  "home.overview.devicesNote": "متاحة للبيع",

  // Things to do
  "home.alerts.title": "مهام مطلوبة",
  "home.alerts.note": "أمور تحتاج إلى متابعة",
  "home.alerts.description": "ما يحتاج إلى متابعة الآن",
  "home.alerts.checking": "جارٍ التحقق مما يحتاج إلى متابعة.",
  "home.alerts.loadFailed": "تعذّر تحميل هذه القائمة. حاول مرة أخرى.",
  "home.alerts.empty": "لا توجد إجراءات تحتاج إلى متابعة حاليًا.",

  // Sales & customers tasks
  "home.sales.heading": "المبيعات والعملاء",
  "home.sales.newSaleNote": "أضف الأصناف واستلم الدفعة",
  "home.sales.invoices": "الفواتير والمرتجعات",
  "home.sales.invoicesNote": "اعرض عملية بيع أو اطبعها أو أرجعها",
  "home.sales.receipt": "استلام دفعة من عميل",
  "home.sales.receiptNote": "استلم المبالغ عن الفواتير غير المدفوعة",
  "home.sales.addCustomers": "إضافة عملاء",
  "home.sales.addCustomersNote": "أضف الأشخاص والشركات الذين تبيع لهم",
  "home.sales.customerBalances": "أرصدة العملاء",
  "home.sales.customerBalancesNote": "اعرف المبالغ المستحقة على العملاء",
  "home.sales.customersNote": "ابحث عن بيانات العملاء أو حدّثها",

  // Stock tasks
  "home.stock.headingBooks": "المخزون والموردون",
  "home.stock.headingDevices": "المخزون والأجهزة",
  "home.stock.purchase": "تسجيل عملية شراء",
  "home.stock.purchaseNote":
    "أضف المخزون الذي اشتريته من مورد والمبلغ الذي دفعته",
  "home.stock.addItems": "إضافة أصناف",
  "home.stock.browseCatalog": "تصفح الأصناف",
  "home.stock.catalogNote": "ابحث عن المنتجات والإكسسوارات والخدمات",
  "home.stock.devices": "عرض الأجهزة",
  "home.stock.devicesNote": "ابحث عن جهاز برقم IMEI أو الرقم التسلسلي",

  // Shop details sheet
  "home.details.tillOpened": "فُتح في {date}",
  "home.details.currency": "العملة",
  "home.details.tax": "الضريبة",
  "home.details.checkingStatus": "جارٍ التحقق من الحالة",
  "home.details.taxNotConfigured": "غير مُعدّة",

  // Setup checklist
  "home.setup.title": "استعد للبيع",
  "home.setup.loadFailed": "تعذّر تحميل خطوات الإعداد.",
  "home.setup.stock": "أضف مخزونك الافتتاحي أو سجّل عملية شراء",
  "home.setup.done": "تم",
  "home.setup.toDo": "مطلوب",
  "home.setup.open": "فتح",
  "home.setup.openCatalog": "فتح الأصناف",
  "home.setup.openPurchases": "فتح المشتريات",
  "home.setup.openAccounting": "فتح المحاسبة",
  "home.setup.reviewAccounting": "مراجعة المحاسبة",
}
