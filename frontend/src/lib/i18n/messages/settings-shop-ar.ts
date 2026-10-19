import type { settingsShopEn } from "./settings-shop"

/** Settings › Shop profile, Locations and Warranty. */
export const settingsShopAr: Record<keyof typeof settingsShopEn, string> = {
  // Shop profile page (legacy and managed shops)
  "settings.shop.description":
    "شعار متجرك واسمه وبيانات الاتصال به. تظهر على كل فاتورة وعرض سعر وإيصال.",
  "settings.shop.ownerOnly":
    "المالك وحده يمكنه تغيير ملف المتجر. يمكن لدورك عرض البيانات المحفوظة.",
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
  "settings.shop.identity.legend": "الشعار والاسم",
  "settings.shop.savedToast": "تم حفظ ملف المتجر",
  "settings.shop.savedReceipt":
    "تم حفظ ملف المتجر. ستعرض الفواتير وعروض الأسعار والإيصالات الجديدة هذه البيانات.",
  "settings.shop.notSaved": "لم يُحفظ ملف المتجر",
  "settings.shop.preview.fullLink": "عرض المعاينة الكاملة للفاتورة وعرض السعر",

  // Shop name card
  "settings.shop.name.title": "اسم المتجر",
  "settings.shop.name.description":
    "يراه الموظفون في التطبيق، ويراه العملاء على المستندات.",
  "settings.shop.name.hint": "حتى 120 حرفًا إنجليزيًا أو نحو 60 حرفًا عربيًا.",
  "settings.shop.name.required": "اسم المتجر مطلوب.",
  "settings.shop.name.tooLong":
    "استخدم اسمًا أقصر: حتى 120 حرفًا إنجليزيًا أو نحو 60 حرفًا عربيًا.",

  // Contact details card
  "settings.shop.contact.title": "بيانات الاتصال",
  "settings.shop.contact.description":
    "كيف يتواصل معك العملاء. كل بيان تُدخله يُطبع تحت اسم المتجر.",
  "settings.shop.contact.address": "العنوان",
  "settings.shop.contact.phone": "الهاتف",
  "settings.shop.contact.email": "البريد الإلكتروني",
  "settings.shop.contact.hint":
    "كلها اختيارية. اترك الحقل فارغًا كي لا يظهر على المستندات.",
  "settings.shop.contact.emailInvalid":
    "أدخل بريدًا إلكترونيًا صحيحًا أو اتركه فارغًا.",

  // Logo card
  "settings.shop.logo.title": "الشعار",
  "settings.shop.logo.description":
    "يظهر على الفواتير وعروض الأسعار الجديدة وملفات PDF الخاصة بها وصفحة عرض السعر للعميل. تحتفظ الفواتير وعروض الأسعار المحفوظة أو المرسلة سابقًا بشعارها الأصلي.",
  "settings.shop.logo.hint": "يُحفظ فور اختيار الملف.",
  "settings.shop.logo.current": "الشعار الحالي",
  "settings.shop.logo.newPreview": "معاينة الشعار الجديد",
  "settings.shop.logo.kilobytes": "{size} كيلوبايت",
  "settings.shop.logo.pixels": "{width} × {height} بكسل",
  "settings.shop.logo.notUploaded": "لم يُرفع بعد",
  "settings.shop.logo.uploadingFile": "جارٍ الرفع",
  "settings.shop.logo.none": "لا يوجد شعار. تعرض المستندات اسم المتجر فقط.",
  "settings.shop.logo.chooseImage": "اختر صورة",
  "settings.shop.logo.replaceImage": "استبدال بصورة أخرى",
  "settings.shop.logo.fileHelp":
    "PNG أو JPEG أو WebP، بحجم حتى 256 كيلوبايت. لا تُقبل صيغة SVG. يُطبع الشعار العريض على خلفية شفافة أو بيضاء بأفضل شكل.",
  "settings.shop.logo.upload": "رفع الشعار",
  "settings.shop.logo.replace": "استبدال الشعار",
  "settings.shop.logo.uploading": "جارٍ الرفع…",
  "settings.shop.logo.cancel": "إلغاء",
  "settings.shop.logo.remove": "إزالة الشعار",
  "settings.shop.logo.removeTitle": "إزالة الشعار؟",
  "settings.shop.logo.removeDescription":
    "ستعرض الفواتير وعروض الأسعار الجديدة وملفات PDF الخاصة بها وصفحة عرض السعر للعميل اسم المتجر دون شعار. تحتفظ الفواتير وعروض الأسعار المحفوظة أو المرسلة سابقًا بشعارها.",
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

  // Document preview card
  "settings.shop.preview.title": "كيف يظهر على المستندات",
  "settings.shop.preview.description":
    "تستخدم الفواتير وعروض الأسعار والإيصالات الجديدة هذه البيانات. أما الصادرة سابقًا فتحتفظ ببياناتها.",

  // LocationsSection
  "settings.locations.typeMain": "الموقع الرئيسي",
  "settings.locations.typeTransit": "مخزون قيد النقل",
  "settings.locations.typeStock": "موقع مخزون",
  "settings.locations.codeInvalid": "استخدم من 2 إلى 24 حرفًا أو رقمًا أو شرطة.",
  "settings.locations.nameRequired": "اسم الموقع مطلوب.",
  "settings.locations.nameTooLong": "يجب ألا يزيد اسم الموقع على 120 حرفًا.",
  "settings.locations.description": "الأماكن التي تحفظ فيها المخزون.",
  "settings.locations.add": "إضافة موقع",
  "settings.locations.addShort": "إضافة",
  "settings.locations.byLocationTitle": "المخزون حسب الموقع",
  "settings.locations.byLocationDescription":
    "انقل المخزون بين المواقع النشطة. يُحتسب المخزون قيد النقل منفصلًا حتى يصل أو يُعاد.",
  "settings.locations.viewOnly":
    "يمكن للكاشير عرض المواقع. المالكون والمحاسبون يمكنهم إنشاؤها أو إدارتها.",
  "settings.locations.notChanged": "لم يتغيّر الموقع",
  "settings.locations.unavailable": "المواقع غير متاحة",
  "settings.locations.caption": "مواقع المخزون",
  "settings.locations.emptyTitle": "لا توجد مواقع متاحة",
  "settings.locations.emptyDescription":
    "أعد المحاولة قبل نقل المخزون أو جرده.",
  "settings.locations.mainUpdated": "تم تحديث الموقع الرئيسي",
  "settings.locations.makeMain": "جعله الموقع الرئيسي",
  "settings.locations.deactivated": "تم إيقاف الموقع",
  "settings.locations.activated": "تم تفعيل الموقع",
  "settings.locations.deactivate": "إيقاف",
  "settings.locations.activate": "تفعيل",
  "settings.locations.mainReason":
    "اجعل موقعًا آخر رئيسيًا قبل إيقاف هذا الموقع.",
  "settings.locations.review": "مراجعة الموقع",
  "settings.locations.addedTitle": "تمت إضافة الموقع",
  "settings.locations.listUpToDate": "قائمة المواقع محدّثة.",
  "settings.locations.step": "الخطوة {step} من 2",
  "settings.locations.cancel": "إلغاء",
  "settings.locations.back": "رجوع",
  "settings.locations.added": "تمت إضافة الموقع.",
  "settings.locations.done": "تم",
  "settings.locations.edit": "تعديل",
  "settings.locations.editLabel": "تعديل {name}",
  "settings.locations.nameLabel": "اسم الموقع",
  "settings.locations.codeLabel": "رمز الموقع",
  "settings.locations.codeHelp": "رمز قصير من 2 إلى 24 حرفًا، مثل DOHA-2.",
  "settings.locations.confirmEmpty": "تأكيد الموقع الفارغ",
  "settings.locations.rowName": "الاسم",
  "settings.locations.rowCode": "الرمز",
  "settings.locations.rowStock": "المخزون",
  "settings.locations.new": "جديد",
  "settings.locations.noStock": "لا يوجد مخزون",
  "settings.locations.emptyStock": "موقع مخزون فارغ",
  "settings.locations.notAdded": "لم تتم إضافة الموقع",
  "settings.locations.readyForTransfers":
    "هذا الموقع جاهز للاستخدام في تحويلات المخزون.",

  // WarrantySection
  "settings.warranty.termsTooLong": "يجب ألا تزيد شروط الضمان على 4,000 حرف.",
  "settings.warranty.durationWhole":
    "يجب أن تكون مدة الضمان عددًا صحيحًا من الأيام.",
  "settings.warranty.durationRange": "يجب أن تكون مدة الضمان بين 0 و{max}.",
  "settings.warranty.savedToast": "تم حفظ شروط الضمان",
  "settings.warranty.description":
    "شروط الضمان الافتراضية للمبيعات الجديدة. الضمانات المبيعة سابقًا تحتفظ بشروطها الأصلية.",
  "settings.warranty.daysLabel": "المدة الافتراضية بالأيام",
  "settings.warranty.daysHelp":
    "اتركها فارغة إن لم تكن هناك مدة محددة. استخدم عددًا صحيحًا من 0 إلى 2,147,483,647.",
  "settings.warranty.termsLabel": "الشروط الافتراضية",
  "settings.warranty.termsCount": "{count} من 4,000 حرف. ليست استشارة قانونية.",
  "settings.warranty.savedReceipt":
    "تم حفظ شروط الضمان. ستستخدم المبيعات الجديدة هذه الشروط الافتراضية.",
  "settings.warranty.save": "حفظ الشروط",
  "settings.warranty.policiesBefore": "شروط الضمان للمنتجات الفردية موجودة في",
  "settings.warranty.policiesLink": "إدارة شروط الضمان",
  "settings.warranty.policiesAfter":
    ". تحتفظ هذه الصفحة بالشروط الافتراضية للمبيعات الجديدة.",
  "settings.warranty.ownerOnly":
    "المالك وحده يمكنه تغيير إعدادات المتجر الافتراضية هذه. يمكنك إدارة شروط الضمان.",
}
