/** Home page and its cards. */
export const homeEn = {
  // Shared words
  "home.accountingPeriod": "Books",
  "home.till": "Till",
  "home.unavailable": "Unavailable",
  "home.shopDetails": "Shop details",
  "home.addFirstProduct": "Add your first product",

  // Header and shop status
  "home.header.region": "Next action",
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
  "home.till.checking": "Checking till",
  "home.till.statusUnavailable": "Till status unavailable",
  "home.till.open": "Till is open",
  "home.till.closed": "Till is closed",
  "home.action.wait": "Wait",
  "home.action.retry": "Retry",
  "home.action.retryPeriod": "Retry books",
  "home.action.retryTill": "Retry till",
  "home.action.openPeriod": "Open the books for {year}",
  "home.action.reopenPeriod": "Reopen the books for {name}",
  "home.action.openPeriodShort": "Books",
  "home.action.openTill": "Open till",

  // Today's overview
  "home.overview.region": "Today's overview",
  "home.overview.salesToday": "Sales today",
  "home.overview.checking": "Checking…",
  "home.overview.salesNote": "Sales before returns · shop time",
  "home.overview.retry": "Retry figures",
  "home.overview.salesCount": "Number of sales",
  "home.overview.salesCountNote": "Sales made today",
  "home.overview.devices": "Devices in stock",
  "home.overview.devicesNote": "Available to sell",

  // Table service today
  "home.tables.region": "Table service today",
  "home.tables.open": "Open tables",
  "home.tables.openNote": "Tables with an order open",
  "home.tables.averageBill": "Average bill",
  "home.tables.averageBillNote": "Sales today per sale, before tips",
  "home.tables.topItems": "Top items today",
  "home.tables.noItems": "Nothing sold yet today",

  // Things to do
  "home.alerts.title": "Things to do",
  "home.alerts.note": "Items needing attention",
  "home.alerts.description": "What needs attention now",
  "home.alerts.checking": "Checking what needs attention.",
  "home.alerts.loadFailed": "Could not load this list. Try again.",
  "home.alerts.empty": "No current actions need attention.",
  "home.alerts.reload": "Reload alerts",

  // Sales & customers tasks
  "home.sales.heading": "Sales & customers",
  "home.sales.newSaleNote": "Add items and take payment",
  "home.sales.newInvoiceNote": "Bill a customer for a sale",
  "home.sales.newQuoteNote": "Send a customer a price before they buy",
  "home.sales.addCustomerNote": "Save a person or business you sell to",
  "home.sales.customersNote": "Find or update customer details",

  // Stock tasks
  "home.stock.headingBooks": "Stock & suppliers",
  "home.stock.headingDevices": "Stock & devices",
  "home.stock.purchaseNote":
    "Add stock you bought from a supplier, and what you paid",
  "home.stock.addItemNote": "Add a product, accessory or service to sell",
  "home.stock.addItemNoteGeneral": "Add a product or service to sell",
  "home.stock.addSupplierNote": "Save a business you buy stock from",
  "home.stock.browseCatalog": "Browse catalog",
  "home.stock.catalogNote": "Find products, accessories and services",
  "home.stock.devices": "View devices",
  "home.stock.devicesNote": "Find a device by its IMEI or serial number",

  // Shop details sheet
  "home.details.tillOpened": "Opened {date}",
  "home.details.currency": "Currency",
  "home.details.tax": "Tax",
  "home.details.checkingStatus": "Checking status",

  // Setup checklist
  "home.setup.title": "Setup checklist",
  "home.setup.progress": "{done} of {total} done",
  "home.setup.loadFailed": "Setup steps could not be loaded.",
  "home.setup.reload": "Reload checklist",
  "home.setup.product.text":
    "Brand, model and price. Scan its barcode so the till finds it.",
  "home.setup.stock": "Add your starting stock or record a purchase",
  "home.setup.stock.purchase":
    "Record what you bought with its cost. Saving adds the stock.",
  "home.setup.stock.opening": "Your stock is recorded.",
  "home.setup.sale": "Complete your first sale",
  "home.setup.sale.text": "Scan or search the items, then take payment.",
  "home.setup.team": "Add a staff member",
  "home.setup.team.text":
    "Optional. Cashiers and your accountant get their own sign-in.",
  "home.setup.done": "Done",
  "home.setup.toDo": "To do",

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

  // Dashboard: sales figures for a period, from the operational reports
  "dashboard.region": "Sales dashboard",
  "dashboard.figures": "Sales figures",
  "dashboard.period": "Period",
  "dashboard.period.today": "Today",
  "dashboard.period.last7": "Last 7 days",
  "dashboard.period.last30": "Last 30 days",
  "dashboard.netSales": "Net sales",
  "dashboard.salesCount": "Sales",
  "dashboard.averageSale": "Average sale",
  "dashboard.byHour": "Sales by hour of day",
  "dashboard.topItems": "Top items",
  "dashboard.bySection": "By section",
  "dashboard.byChannel": "By channel",
  "dashboard.byStaff": "By staff",
  "dashboard.hourValue": "{hour}: {amount}, {count} sales",
  "dashboard.empty": "No sales in this period.",
  "dashboard.unavailable": "This could not be loaded.",
  "dashboard.retry": "Try again",
  "dashboard.more": "{count} more in Reports",
  "dashboard.openReports": "Open Reports",
} satisfies Record<string, string>

export const homeAr: Record<keyof typeof homeEn, string> = {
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

  // Dashboard: sales figures for a period, from the operational reports
  "dashboard.region": "لوحة المبيعات",
  "dashboard.figures": "أرقام المبيعات",
  "dashboard.period": "الفترة",
  "dashboard.period.today": "اليوم",
  "dashboard.period.last7": "آخر 7 أيام",
  "dashboard.period.last30": "آخر 30 يومًا",
  "dashboard.netSales": "صافي المبيعات",
  "dashboard.salesCount": "المبيعات",
  "dashboard.averageSale": "متوسط البيع",
  "dashboard.byHour": "المبيعات حسب ساعة اليوم",
  "dashboard.topItems": "الأصناف الأكثر مبيعًا",
  "dashboard.bySection": "حسب القسم",
  "dashboard.byChannel": "حسب القناة",
  "dashboard.byStaff": "حسب الموظف",
  "dashboard.hourValue": "{hour}: {amount}، {count} مبيعات",
  "dashboard.empty": "لا توجد مبيعات في هذه الفترة.",
  "dashboard.unavailable": "تعذّر تحميل هذا.",
  "dashboard.retry": "حاول مرة أخرى",
  "dashboard.more": "{count} أخرى في التقارير",
  "dashboard.openReports": "فتح التقارير",
}
