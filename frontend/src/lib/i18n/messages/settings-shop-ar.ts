import type { settingsShopEn } from "./settings-shop"

/** Settings › Shop profile, Locations and Warranty. */
export const settingsShopAr: Record<keyof typeof settingsShopEn, string> = {
  // Shop profile page (legacy and managed shops)
  "settings.shop.ownerOnly": "المالك وحده يمكنه تغيير ملف المتجر.",
  "settings.shop.ownerNeededTitle": "يلزم وصول المالك",
  "settings.shop.ownerNeededDescription": "المالك وحده يمكنه تغيير ملف المتجر.",
  "settings.shop.loading": "جارٍ تحميل ملف المتجر",
  "settings.shop.unavailable": "ملف المتجر غير متاح",
  "settings.shop.unavailableError": "ملف المتجر غير متاح.",
  "settings.shop.otherShop":
    "هذه البيانات المحفوظة تخص متجرًا آخر. تحقّق من المتجر الذي سجّلت الدخول إليه.",
  "settings.shop.conflictTitle": "تغيّر ملف المتجر في مكان آخر",
  "settings.shop.conflictRecovery":
    "تغييراتك باقية. حمّل أحدث البيانات وراجعها، ثم احفظ مرة أخرى.",
  "settings.shop.uncertainOutcome":
    "تعذّر التأكد من الحفظ. أعد المحاولة، ولن يُحفظ مرتين.",
  "settings.shop.loadLatest": "تحميل أحدث البيانات",
  "settings.shop.reloadedNotice":
    "تم تحميل أحدث البيانات المحفوظة. تغييراتك باقية، فقارنها قبل الحفظ.",
  "settings.shop.currentlySaved": "المحفوظ حاليًا: {value}",
  "settings.shop.notProvided": "غير مُدخل",
  "settings.shop.tryAgain": "إعادة المحاولة",
  "settings.shop.formLabel": "ملف المتجر",
  "settings.shop.identity.legend": "بيانات المتجر",
  "settings.shop.savedToast": "تم حفظ ملف المتجر",
  "settings.shop.savedReceipt":
    "تم حفظ ملف المتجر. ستعرض الفواتير وعروض الأسعار والإيصالات الجديدة هذه البيانات.",
  "settings.shop.notSaved": "لم يُحفظ ملف المتجر",
  "settings.shop.preview.fullLink": "المعاينة على الفواتير وعروض الأسعار",

  // Shop name
  "settings.shop.name.title": "اسم المتجر",
  "settings.shop.name.required": "اسم المتجر مطلوب.",
  "settings.shop.name.tooLong":
    "استخدم اسمًا أقصر: حتى 120 حرفًا إنجليزيًا أو نحو 60 حرفًا عربيًا.",

  // Contact details
  "settings.shop.contact.address": "العنوان",
  "settings.shop.contact.phone": "الهاتف",
  "settings.shop.contact.email": "البريد الإلكتروني",
  "settings.shop.registration.title": "الموقع الإلكتروني والسجل",
  "settings.shop.registration.note": "لا تُطبع هذه البيانات على المستندات حاليًا.",
  "settings.shop.registration.website": "الموقع الإلكتروني",
  "settings.shop.registration.websiteInvalid":
    "أدخل الموقع مثل shop.qa دون مسافات.",
  "settings.shop.registration.cr": "السجل التجاري",
  "settings.shop.registration.tax": "الرقم الضريبي",
  "settings.shop.contact.emailInvalid":
    "أدخل بريدًا إلكترونيًا صحيحًا أو اتركه فارغًا.",

  // Logo
  "settings.shop.logo.title": "الشعار",
  "settings.shop.logo.current": "الشعار الحالي",
  "settings.shop.logo.newPreview": "معاينة الشعار الجديد",
  "settings.shop.logo.kilobytes": "{size} كيلوبايت",
  "settings.shop.logo.pixels": "{width} × {height} بكسل",
  "settings.shop.logo.notUploaded": "لم يُرفع بعد",
  "settings.shop.logo.uploadingFile": "جارٍ الرفع",
  "settings.shop.logo.none": "لا يوجد شعار",
  "settings.shop.logo.chooseImage": "اختر صورة",
  "settings.shop.logo.replaceImage": "استبدال بصورة أخرى",
  "settings.shop.logo.fileShort": "PNG أو JPEG أو WebP، حتى 256 كيلوبايت",
  "settings.shop.logo.upload": "رفع الشعار",
  "settings.shop.logo.replace": "استبدال الشعار",
  "settings.shop.logo.uploading": "جارٍ الرفع…",
  "settings.shop.logo.cancel": "إلغاء",
  "settings.shop.logo.remove": "إزالة الشعار",
  "settings.shop.logo.removeTitle": "إزالة الشعار؟",
  "settings.shop.logo.removeDescription":
    "ستعرض المستندات الجديدة اسم المتجر فقط. تحتفظ المستندات المحفوظة أو المرسلة سابقًا بشعارها.",
  "settings.shop.logo.keep": "الإبقاء على الشعار",
  "settings.shop.logo.notChanged": "لم يتغير الشعار",
  "settings.shop.logo.uploaded": "تم رفع الشعار",
  "settings.shop.logo.replaced": "تم استبدال الشعار",
  "settings.shop.logo.removed": "تمت إزالة الشعار",
  "settings.shop.logo.errorType":
    "اختر صورة PNG أو JPEG أو WebP. لا تُقبل صيغة SVG ولا الصيغ الأخرى.",
  "settings.shop.logo.errorSize":
    "يجب ألا يتجاوز حجم الشعار 256 كيلوبايت (حجم هذا الملف {size} كيلوبايت).",
  "settings.shop.logo.errorEmpty": "الملف المختار فارغ.",

  // LocationsSection
  "settings.locations.typeMain": "الموقع الرئيسي",
  "settings.locations.typeTransit": "مخزون قيد النقل",
  "settings.locations.actionsFor": "إجراءات {name}",
  "settings.locations.codeInvalid": "استخدم من 2 إلى 24 حرفًا أو رقمًا أو شرطة.",
  "settings.locations.nameRequired": "اسم الموقع مطلوب.",
  "settings.locations.nameTooLong": "يجب ألا يزيد اسم الموقع على 120 حرفًا.",
  "settings.locations.add": "إضافة موقع",
  "settings.locations.addShort": "إضافة",
  "settings.locations.byLocationTitle": "المخزون حسب الموقع",
  "settings.locations.viewOnly":
    "المالكون والمحاسبون فقط يمكنهم تغيير المواقع.",
  "settings.locations.notChanged": "لم يتغيّر الموقع",
  "settings.locations.unavailable": "المواقع غير متاحة",
  "settings.locations.caption": "مواقع المخزون",
  "settings.locations.emptyTitle": "لا توجد مواقع متاحة",
  "settings.locations.emptyDescription":
    "أعد المحاولة قبل نقل المخزون أو جرده.",
  "settings.locations.mainUpdated": "تم تحديث الموقع الرئيسي",
  "settings.locations.makeMain": "جعله الموقع الرئيسي",
  "settings.locations.deactivated": "تم إيقاف الموقع",
  "settings.locations.activated": "تمت إعادة تفعيل الموقع",
  "settings.locations.deactivate": "إيقاف",
  "settings.locations.activate": "إعادة تفعيل",
  "settings.locations.mainReason": "اجعل موقعًا آخر رئيسيًا أولًا.",
  "settings.locations.review": "مراجعة الموقع",
  "settings.locations.addedTitle": "تمت إضافة الموقع",
  "settings.locations.listUpToDate": "قائمة المواقع محدّثة.",
  "settings.locations.step": "الخطوة {step} من 2",
  "settings.locations.cancel": "إلغاء",
  "settings.locations.back": "رجوع",
  "settings.locations.added": "تمت إضافة الموقع.",
  "settings.locations.done": "تم",
  "settings.locations.edit": "تعديل",
  "settings.locations.nameLabel": "اسم الموقع",
  "settings.locations.codeLabel": "رمز الموقع",
  "settings.locations.codeHelp": "من 2 إلى 24 حرفًا، مثل DOHA-2.",
  "settings.locations.confirmEmpty": "تأكيد الموقع الفارغ",
  "settings.locations.rowName": "الاسم",
  "settings.locations.rowCode": "الرمز",
  "settings.locations.rowStock": "المخزون",
  "settings.locations.new": "جديد",
  "settings.locations.noStock": "لا يوجد مخزون",
  "settings.locations.emptyStock": "موقع مخزون فارغ",
  "settings.locations.notAdded": "لم تتم إضافة الموقع",
  "settings.locations.readyForTransfers": "جاهز للاستخدام في تحويلات المخزون.",

  // WarrantySection
  "settings.warranty.termsTooLong": "يجب ألا تزيد شروط الضمان على 4,000 حرف.",
  "settings.warranty.durationWhole":
    "يجب أن تكون مدة الضمان عددًا صحيحًا من الأيام.",
  "settings.warranty.durationRange": "مدة الضمان طويلة جدًا.",
  "settings.warranty.savedToast": "تم حفظ شروط الضمان",
  "settings.warranty.daysLabel": "المدة الافتراضية (بالأيام)",
  "settings.warranty.daysHelp": "الفارغ يعني بلا مدة محددة.",
  "settings.warranty.termsLabel": "الشروط الافتراضية",
  "settings.warranty.savedReceipt":
    "تم حفظ شروط الضمان. ستستخدم المبيعات الجديدة هذه الشروط الافتراضية.",
  "settings.warranty.save": "حفظ الشروط",
  "settings.warranty.policiesLink": "إدارة شروط الضمان",
  "settings.warranty.ownerOnly":
    "المالك وحده يمكنه تغيير إعدادات المتجر الافتراضية هذه. يمكنك إدارة شروط الضمان.",
  // Quick keys page
  "settings.quickKeys.addPage": "إضافة صفحة",
  "settings.quickKeys.newPage": "صفحة {number}",
  "settings.quickKeys.pageName": "اسم الصفحة",
  "settings.quickKeys.removePage": "إزالة الصفحة",
  "settings.quickKeys.addKey": "إضافة زر",
  "settings.quickKeys.addKeyPlaceholder": "صنف أو خدمة",
  "settings.quickKeys.showChoices": "عرض الأصناف والخدمات",
  "settings.quickKeys.noMatch": "لا يوجد صنف أو خدمة مطابقة",
  "settings.quickKeys.keysLabel": "أزرار {name}",
  "settings.quickKeys.noKeys": "لا توجد أزرار في هذه الصفحة بعد.",
  "settings.quickKeys.emptyTitle": "لا توجد أزرار سريعة بعد",
  "settings.quickKeys.emptyDescription":
    "أضف صفحة، ثم الأصناف الأكثر مبيعًا. تظهر أولًا في البيع.",
  "settings.quickKeys.service": "خدمة",
  "settings.quickKeys.notSelling": "غير معروض للبيع",
  "settings.quickKeys.moveUp": "نقل {name} لأعلى",
  "settings.quickKeys.moveDown": "نقل {name} لأسفل",
  "settings.quickKeys.remove": "إزالة {name}",
  "settings.quickKeys.nameLength": "استخدم من 1 إلى {max} حرفًا.",
  "settings.quickKeys.nameTaken": "صفحة أخرى تحمل هذا الاسم.",
  "settings.quickKeys.nameHidden": "احذف الأحرف المخفية.",
  "settings.quickKeys.pageFull": "تتسع الصفحة لـ {max} زرًا كحد أقصى.",
  "settings.quickKeys.viewOnly":
    "يمكن فقط لمن يدير الأصناف تغيير الأزرار السريعة.",
  "settings.quickKeys.save": "حفظ الأزرار السريعة",
  "settings.quickKeys.savedToast": "تم حفظ الأزرار السريعة",
  "settings.quickKeys.unavailable": "الأزرار السريعة غير متاحة",
  "settings.quickKeys.notSavedReason": "لم يُحفظ. {reason}",
}
