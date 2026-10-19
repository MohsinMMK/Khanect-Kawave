/** Settings › Shop profile, Locations and Warranty. */
export const settingsShopEn = {
  // Shop profile page (legacy and managed shops)
  "settings.shop.description":
    "Your shop's logo, name and contact details. They print on every invoice, quote and receipt.",
  "settings.shop.ownerOnly":
    "Only the owner can change the shop profile. Your role can still view the saved details.",
  "settings.shop.ownerNeededTitle": "Owner access needed",
  "settings.shop.ownerNeededDescription":
    "Only an owner can change the shop profile.",
  "settings.shop.loading": "Loading shop profile",
  "settings.shop.unavailable": "Shop profile unavailable",
  "settings.shop.unavailableError": "Shop profile unavailable.",
  "settings.shop.otherShop":
    "These saved details belong to another shop. Check which shop you are signed in to.",
  "settings.shop.conflictTitle": "Shop profile changed elsewhere",
  "settings.shop.conflictRecovery":
    "Your changes are kept. Load the latest details, check them, then save again.",
  "settings.shop.uncertainOutcome":
    "We couldn't confirm this was saved. Try again — it won't be saved twice.",
  "settings.shop.loadLatest": "Load latest details",
  "settings.shop.reloadedNotice":
    "Latest saved details loaded. Your changes are kept; compare them before saving.",
  "settings.shop.currentlySaved": "Currently saved: {value}",
  "settings.shop.notProvided": "Not provided",
  "settings.shop.tryAgain": "Try again",
  "settings.shop.formLabel": "Shop profile",
  "settings.shop.identity.legend": "Logo and name",
  "settings.shop.savedToast": "Shop profile saved",
  "settings.shop.savedReceipt":
    "Shop profile saved. New invoices, quotes and receipts will show these details.",
  "settings.shop.notSaved": "Shop profile was not saved",
  "settings.shop.preview.fullLink": "See full invoice and quote preview",

  // Shop name card
  "settings.shop.name.title": "Shop name",
  "settings.shop.name.description":
    "Staff see it in the app; customers see it on documents.",
  "settings.shop.name.hint":
    "Up to 120 English letters or about 60 Arabic letters.",
  "settings.shop.name.required": "Shop name is required.",
  "settings.shop.name.tooLong":
    "Use a shorter name: up to 120 English letters or about 60 Arabic letters.",

  // Contact details card
  "settings.shop.contact.title": "Contact details",
  "settings.shop.contact.description":
    "How customers reach you. Each detail you fill in prints under the shop name.",
  "settings.shop.contact.address": "Address",
  "settings.shop.contact.phone": "Phone",
  "settings.shop.contact.email": "Email",
  "settings.shop.contact.hint":
    "All optional. Leave a field blank to keep it off documents.",
  "settings.shop.contact.emailInvalid":
    "Enter a valid email address or leave it blank.",

  // Logo card
  "settings.shop.logo.title": "Logo",
  "settings.shop.logo.description":
    "Appears on new invoices and quotes, their PDFs and the customer quote page. Invoices and quotes already saved or sent keep their original logo.",
  "settings.shop.logo.hint": "Saves as soon as you choose a file.",
  "settings.shop.logo.current": "Current logo",
  "settings.shop.logo.newPreview": "New logo preview",
  "settings.shop.logo.kilobytes": "{size} KB",
  "settings.shop.logo.pixels": "{width} × {height} px",
  "settings.shop.logo.notUploaded": "not uploaded yet",
  "settings.shop.logo.uploadingFile": "uploading",
  "settings.shop.logo.none": "No logo. Documents show the shop name only.",
  "settings.shop.logo.chooseImage": "Choose an image",
  "settings.shop.logo.replaceImage": "Replace with another image",
  "settings.shop.logo.fileHelp":
    "PNG, JPEG or WebP, up to 256 KB. SVG is not accepted. A wide logo on a transparent or white background prints best.",
  "settings.shop.logo.upload": "Upload logo",
  "settings.shop.logo.replace": "Replace logo",
  "settings.shop.logo.uploading": "Uploading…",
  "settings.shop.logo.cancel": "Cancel",
  "settings.shop.logo.remove": "Remove logo",
  "settings.shop.logo.removeTitle": "Remove the logo?",
  "settings.shop.logo.removeDescription":
    "New invoices, quotes, their PDFs and the customer quote page will show the shop name without a logo. Invoices and quotes already saved or sent keep their logo.",
  "settings.shop.logo.keep": "Keep logo",
  "settings.shop.logo.notChanged": "The logo was not changed",
  "settings.shop.logo.uploaded": "Logo uploaded",
  "settings.shop.logo.replaced": "Logo replaced",
  "settings.shop.logo.removed": "Logo removed",
  "settings.shop.logo.errorType":
    "Choose a PNG, JPEG or WebP image. SVG and other formats are not accepted.",
  "settings.shop.logo.errorSize":
    "The logo must be 256 KB or smaller (this file is {size} KB).",
  "settings.shop.logo.errorEmpty": "The chosen file is empty.",

  // Document preview card
  "settings.shop.preview.title": "How it looks on documents",
  "settings.shop.preview.description":
    "New invoices, quotes and receipts use these details. Ones already issued keep theirs.",

  // LocationsSection
  "settings.locations.typeMain": "Main location",
  "settings.locations.typeTransit": "Stock on the way",
  "settings.locations.typeStock": "Stock location",
  "settings.locations.codeInvalid": "Use 2 to 24 letters, numbers, or hyphens.",
  "settings.locations.nameRequired": "Location name is required.",
  "settings.locations.nameTooLong":
    "Location name must be 120 characters or fewer.",
  "settings.locations.description": "The places where you keep stock.",
  "settings.locations.add": "Add location",
  "settings.locations.addShort": "Add",
  "settings.locations.byLocationTitle": "Stock by location",
  "settings.locations.byLocationDescription":
    "Move stock between active locations. Stock on the way is counted separately until it arrives or is sent back.",
  "settings.locations.viewOnly":
    "Cashiers can view locations. Owners and accountants can create or manage them.",
  "settings.locations.notChanged": "Location was not changed",
  "settings.locations.unavailable": "Locations are unavailable",
  "settings.locations.caption": "Stock locations",
  "settings.locations.emptyTitle": "No locations available",
  "settings.locations.emptyDescription":
    "Try again before you move or count stock.",
  "settings.locations.mainUpdated": "Main location updated",
  "settings.locations.makeMain": "Make main location",
  "settings.locations.deactivated": "Location deactivated",
  "settings.locations.activated": "Location activated",
  "settings.locations.deactivate": "Deactivate",
  "settings.locations.activate": "Activate",
  "settings.locations.mainReason":
    "Make another location main before you deactivate this one.",
  "settings.locations.review": "Review location",
  "settings.locations.addedTitle": "Location added",
  "settings.locations.listUpToDate": "The location list is up to date.",
  "settings.locations.step": "Step {step} of 2",
  "settings.locations.cancel": "Cancel",
  "settings.locations.back": "Back",
  "settings.locations.added": "Location added",
  "settings.locations.done": "Done",
  "settings.locations.nameLabel": "Location name",
  "settings.locations.codeLabel": "Location code",
  "settings.locations.codeHelp":
    "A short code of 2–24 characters, such as DOHA-2.",
  "settings.locations.confirmEmpty": "Confirm the empty location",
  "settings.locations.rowName": "Name",
  "settings.locations.rowCode": "Code",
  "settings.locations.rowStock": "Stock",
  "settings.locations.new": "New",
  "settings.locations.noStock": "No stock",
  "settings.locations.emptyStock": "Empty stock location",
  "settings.locations.notAdded": "Location was not added",
  "settings.locations.readyForTransfers":
    "This location is ready to use for stock transfers.",

  // WarrantySection
  "settings.warranty.termsTooLong":
    "Warranty terms must be 4,000 characters or fewer.",
  "settings.warranty.durationWhole":
    "Warranty duration must be a whole number of days.",
  "settings.warranty.durationRange":
    "Warranty duration must be between 0 and {max}.",
  "settings.warranty.savedToast": "Warranty terms saved",
  "settings.warranty.description":
    "Default warranty terms for new sales. Warranties already sold keep their original terms.",
  "settings.warranty.daysLabel": "Default duration in days",
  "settings.warranty.daysHelp":
    "Leave blank for no fixed duration. Use a whole number from 0 to 2,147,483,647.",
  "settings.warranty.termsLabel": "Default terms",
  "settings.warranty.termsCount":
    "{count} of 4,000 characters. Not legal guidance.",
  "settings.warranty.savedReceipt":
    "Warranty terms saved. New sales will use these default terms.",
  "settings.warranty.save": "Save terms",
  "settings.warranty.policiesBefore":
    "Warranty terms for individual products live under",
  "settings.warranty.policiesLink": "Manage warranty terms",
  "settings.warranty.policiesAfter":
    ". This page keeps the default terms used for new sales.",
  "settings.warranty.ownerOnly":
    "Only the owner can change these shop defaults. You can manage warranty terms.",
} satisfies Record<string, string>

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
  "settings.locations.added": "تمت إضافة الموقع",
  "settings.locations.done": "تم",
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
