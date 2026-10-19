import type { settingsDeviceEn } from "./settings-device"

/** Settings › Appearance, Printer and scanner, About & checks, Setup checklist, Features and shared Settings chrome. */
export const settingsDeviceAr: Record<keyof typeof settingsDeviceEn, string> = {
  // Shared Settings chrome
  "settings.chrome.viewOnly": "للعرض فقط",
  "settings.chrome.setting": "الإعداد",
  "settings.chrome.saved": "المحفوظ",
  "settings.chrome.proposed": "المقترح",

  // Appearance
  "settings.appearance.description":
    "اضبط مساحة العمل هذه للجهاز الذي أمامك. تبقى هذه الخيارات على هذا الجهاز.",
  "settings.appearance.undo": "تراجع",
  "settings.appearance.resetDefaults": "استعادة الإعدادات الافتراضية",
  "settings.appearance.storageUnavailable": "تخزين الجهاز غير متاح",
  "settings.appearance.storageUnavailableHelp":
    "تُطبَّق التغييرات خلال هذه الزيارة، لكن المتصفح لا يستطيع الاحتفاظ بها بعد إغلاق الصفحة.",
  "settings.appearance.theme": "السمة",
  "settings.appearance.themeHelp":
    "خيار النظام يتبع تفضيل الوضع الفاتح أو الداكن في هذا الجهاز عند تغيّره.",
  "settings.appearance.theme.light": "فاتح",
  "settings.appearance.theme.lightHelp": "مساحة عمل ساطعة",
  "settings.appearance.theme.dark": "داكن",
  "settings.appearance.theme.darkHelp": "مساحة عمل للإضاءة الخافتة",
  "settings.appearance.theme.system": "النظام",
  "settings.appearance.theme.systemHelp": "مطابقة هذا الجهاز",
  "settings.appearance.density": "كثافة القوائم والجداول",
  "settings.appearance.densityHelp":
    "اعرض صفوفًا أكثر على الشاشة دون تصغير المحتوى.",
  "settings.appearance.density.comfortable": "مريحة",
  "settings.appearance.density.compact": "مضغوطة",
  "settings.appearance.textSize": "حجم النص",
  "settings.appearance.textSizeHelp": "كبّر نص الواجهة مع بقاء التخطيط متجاوبًا.",
  "settings.appearance.textSize.default": "افتراضي",
  "settings.appearance.textSize.larger": "أكبر",
  "settings.appearance.motion": "الحركة",
  "settings.appearance.motionHelp": "اتبع إعداد الجهاز أو قلّل الحركات دائمًا.",
  "settings.appearance.motion.system": "اتباع النظام",
  "settings.appearance.motion.reduce": "تقليل الحركات",
  "settings.appearance.sidebar": "الشريط الجانبي الافتراضي على سطح المكتب",
  "settings.appearance.sidebarHelp":
    "يحدد الحالة الأولى على هذا الجهاز. يمكنك طيّه من الشريط العلوي في أي وقت.",
  "settings.appearance.sidebar.expanded": "موسّع",
  "settings.appearance.sidebar.collapsed": "مطويّ",
  "settings.appearance.choose": "اختر {label}",
  "settings.appearance.preview.title": "معاينة مباشرة",
  "settings.appearance.preview.description":
    "تتغير الحقول والأزرار والشارات والصفوف حسب اختياراتك.",
  "settings.appearance.preview.addSample": "إضافة مثال",
  "settings.appearance.preview.removeSample": "إزالة المثال",
  "settings.appearance.preview.find": "البحث عن صنف",
  "settings.appearance.preview.searchPlaceholder": "ابحث في المخزون التجريبي",
  "settings.appearance.preview.ready": "جاهز",
  "settings.appearance.preview.shown": "المعروض: {count}",
  "settings.appearance.preview.item": "الصنف",
  "settings.appearance.preview.status": "الحالة",
  "settings.appearance.preview.amount": "المبلغ",
  "settings.appearance.preview.empty": "لا توجد أصناف تجريبية مطابقة.",
  "settings.appearance.preview.inStock": "متوفر",
  "settings.appearance.preview.reserved": "محجوز",
  "settings.appearance.preview.lowStock": "مخزون منخفض",
  "settings.appearance.preview.justAdded": "أضيف للتو",

  // Printer and scanner
  "settings.devices.description":
    "إعدادات لهذا الجهاز فقط. لا يغيّر شيء هنا الأصناف أو المخزون أو إعدادات المتجر.",
  "settings.devices.endingKey": "مفتاح إنهاء المسح",
  "settings.devices.endingKeyHelp":
    "اختر المفتاح الذي يضغطه الماسح بعد كل مسح. يبقى هذا الاختيار في هذا المتصفح فقط، والافتراضي هو {key}.",
  "settings.devices.testScan": "مسح تجريبي",
  "settings.devices.testScanHelp":
    "امسح باركود تعرف أنه محفوظ. إذا ظهر الصنف فالماسح يعمل. لا يتحقق هذا من وضوح طباعة الملصقات.",
  "settings.devices.testScanner": "اختبار الماسح",
  "settings.devices.checking": "جارٍ فحص الباركود",
  "settings.devices.sampleRequired": "امسح باركود أو أدخله قبل التحقق.",
  "settings.devices.found": "تم العثور على: {name} · رمز الصنف {code}",
  "settings.devices.notFound":
    "لم يُعثر على الباركود. تحقق من باركود المنتج ومفتاح إنهاء المسح ونوع الباركود في الماسح.",
  "settings.devices.step1":
    "في الأصناف، اختر مقاس الملصق الموجود في الطابعة واطبع ملصقًا تجريبيًا واحدًا بحجم 100%.",
  "settings.devices.step2":
    "قِس الملصق المطبوع بمسطرة. إذا كان المقاس خاطئًا فغيّر مقاس الورق أو نسبة التكبير في إعدادات الطابعة.",
  "settings.devices.step3":
    "امسح الملصق التجريبي هنا وتأكد أنه يجد الصنف الصحيح. أعد الاختبار بعد تغيير الطابعة أو الماسح.",
  "settings.devices.note":
    "لا يستطيع التطبيق رؤية الطابعة أو الماسح. إذا لم يعمل الماسح يمكنك كتابة الرمز يدويًا.",

  // About & checks
  "settings.system.description":
    "الضريبة وطريقة تكلفة المخزون والفحوصات الفنية.",
  "settings.system.tax": "الضريبة",
  "settings.system.taxApplied": "مطبّقة",
  "settings.system.taxNotApplied": "غير مطبّقة",
  "settings.system.taxAppliedHelp": "تستخدم المبيعات حاليًا إعداد الضريبة.",
  "settings.system.taxConfiguredHelp":
    "الضريبة مُعدّة، لكن المبيعات تُحفظ حاليًا دون ضريبة.",
  "settings.system.taxNotSetUpHelp":
    "الضريبة غير مُعدّة. تُحفظ المبيعات حاليًا دون ضريبة.",
  "settings.system.viewDetails": "عرض التفاصيل",
  "settings.system.certified": "إعداد الضريبة هذا مُعلَّم بأنه معتمد.",
  "settings.system.notCertificate":
    "يعرض هذا إعداد الضريبة لديك فقط، وليس شهادة ضريبية.",
  "settings.system.notLegalAdvice": "وهو ليس استشارة قانونية.",
  "settings.system.checkAdviser": "راجع القواعد الضريبية مع مستشارك.",
  "settings.system.costMethod": "طريقة تكلفة المخزون",
  "settings.system.averageCost": "متوسط التكلفة",
  "settings.system.averageCostHelp":
    "تُحسب تكلفة الإكسسوارات بمتوسط السعر المدفوع للمخزون المتوفر في كل موقع.",
  "settings.system.otherCostHelp": "تُحسب تكلفة الإكسسوارات بهذه الطريقة.",
  "settings.system.checks": "الفحوصات الفنية",
  "settings.system.checksHelp": "افتح الفحوصات التي تساعد في اكتشاف المشكلات.",
  "settings.system.openChecks": "فتح الفحوصات الفنية",

  // Setup checklist
  "settings.readiness.description":
    "إكمال هذه الخطوات لا يؤكد جاهزية الضريبة أو الأجهزة أو الخدمات الإلكترونية.",
  "settings.readiness.loadError": "تعذّر تحميل قائمة الإعداد",
  "settings.readiness.needsReview": "بعض خطوات الإعداد تحتاج إلى مراجعتك",
  "settings.readiness.notFinished": "بعض خطوات الإعداد لم تكتمل",
  "settings.readiness.steps": "خطوات الإعداد",
  "settings.readiness.step": "الخطوة {number}",
  "settings.readiness.status.done": "مكتملة",
  "settings.readiness.status.notDone": "غير مكتملة",
  "settings.readiness.status.review": "تحتاج إلى مراجعتك",
  "settings.readiness.status.optionalDone": "اختيارية — مكتملة",
  "settings.readiness.status.optionalNotDone": "اختيارية — غير مكتملة",
  "settings.readiness.progress": "اكتملت {done} من {required} خطوات مطلوبة.",
  "settings.readiness.progressWithExtras":
    "{progress} وتتضمن القائمة أيضًا {extras}.",
  "settings.readiness.optionalStep": "{count} خطوة اختيارية",
  "settings.readiness.optionalSteps": "{count} خطوات اختيارية",
  "settings.readiness.ownerCheck": "{count} فحص لا يقوم به غيرك",
  "settings.readiness.ownerChecks": "{count} فحوصات لا يقوم بها غيرك",
  "settings.readiness.extrasJoin": "{first} و{second}",

  // Features
  "settings.capabilities.description": "فعّل الميزات التي يستخدمها متجرك.",
  "settings.capabilities.shopType": "نوع المتجر",
  "settings.capabilities.profile.electronics": "إلكترونيات",
  "settings.capabilities.profile.generalRetail": "بيع بالتجزئة عام",
  "settings.capabilities.electronicsOption":
    "إلكترونيات — هواتف بأرقام IMEI أو أرقام تسلسلية، والاستبدال والضمانات والخدمات.",
  "settings.capabilities.generalRetailOption":
    "بيع بالتجزئة عام — أصناف تُحسب بالكمية، والخدمات.",
  "settings.capabilities.shopTypeHelp":
    "اختيار نوع المتجر يقترح الميزات المناسبة. يمكنك تغييرها أدناه قبل الحفظ.",
  "settings.capabilities.shopTypeSaved": "المحفوظ حاليًا: {profile}.",
  "settings.capabilities.features": "الميزات",
  "settings.capabilities.deviceIdentity": "تتبع الهواتف برقم IMEI",
  "settings.capabilities.deviceIdentityHelp":
    "اطلب رقم IMEI أو رقمًا تسلسليًا لكل هاتف.",
  "settings.capabilities.tradeIns": "الاستبدال",
  "settings.capabilities.tradeInsHelp": "اسمح للعملاء باستبدال هواتفهم القديمة.",
  "settings.capabilities.warranties": "الضمانات",
  "settings.capabilities.warrantiesHelp":
    "تتبع الضمانات والمطالبات على الأجهزة المبيعة.",
  "settings.capabilities.services": "الخدمات",
  "settings.capabilities.servicesHelp": "بيع خدمات لا تستخدم المخزون.",
  "settings.capabilities.delivery": "التوصيل",
  "settings.capabilities.deliveryHelp":
    "تتبع عمليات التوصيل التي يقوم بها موظفوك.",
  "settings.capabilities.electronicsNeedsIdentity":
    "نوع الإلكترونيات يتطلب تتبع هوية الأجهزة.",
  "settings.capabilities.needsIdentity":
    "الاستبدال والضمانات يتطلبان تتبع هوية الأجهزة.",
  "settings.capabilities.savedToast": "تم حفظ الميزات",
  "settings.capabilities.savedReceipt":
    "تم حفظ الميزات. تم تحديث نوع متجرك وميزاته.",
  "settings.capabilities.save": "حفظ الميزات",
  "settings.capabilities.note":
    "تغيير هذه الإعدادات لا يغيّر المستندات المحفوظة أو المخزون أو الأجهزة أو الأرصدة أو المحاسبة.",
  "settings.capabilities.ownerOnly":
    "يمكن للمالك فقط تغيير الميزات. لا يزال بإمكانك رؤية ما هو مفعّل.",

  "settings.appearance.group": "العرض",
  "settings.devices.scannerGroup": "ماسح الباركود",
  "settings.devices.printerGroup": "طابعة الملصقات",
  "settings.system.aboutGroup": "عن هذا المتجر",
  "settings.capabilities.shopTypeRow": "ما يبيعه متجرك",
  "settings.capabilities.notSavedReason": "لم تُحفظ الميزات. {reason}",
  "settings.warranty.defaultsGroup": "الافتراضي للمتجر",
  "settings.warranty.notSavedReason": "لم تُحفظ شروط الضمان. {reason}",
}
