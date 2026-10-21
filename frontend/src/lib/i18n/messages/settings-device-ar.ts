import type { settingsDeviceEn } from "./settings-device"

/** Settings › Appearance, Printer and scanner, About & checks, Setup checklist, Features and shared Settings chrome. */
export const settingsDeviceAr: Record<keyof typeof settingsDeviceEn, string> = {
  // Shared Settings chrome
  "settings.chrome.viewOnly": "للعرض فقط",
  "settings.chrome.setting": "الإعداد",
  "settings.chrome.saved": "المحفوظ",
  "settings.chrome.proposed": "المقترح",

  // Appearance
  "settings.appearance.resetDefaults": "استعادة الإعدادات الافتراضية",
  "settings.appearance.storageUnavailable": "تخزين الجهاز غير متاح",
  "settings.appearance.storageUnavailableHelp":
    "تُطبَّق التغييرات الآن لكنها تضيع عند إغلاق الصفحة.",
  "settings.appearance.theme": "السمة",
  "settings.appearance.themeHelp":
    "يتبع النظام إعداد الفاتح أو الداكن في هذا الجهاز.",
  "settings.appearance.theme.light": "فاتح",
  "settings.appearance.theme.dark": "داكن",
  "settings.appearance.theme.system": "النظام",
  "settings.appearance.density": "قوائم وجداول مضغوطة",
  "settings.appearance.densityHelp": "اعرض صفوفًا أكثر على الشاشة.",
  "settings.appearance.textSize": "نص أكبر",
  "settings.appearance.textSizeHelp":
    "نص واجهة أكبر، ويبقى التخطيط مناسبًا للشاشة.",
  "settings.appearance.motion": "تقليل الحركة",
  "settings.appearance.motionHelp": "يوقف الحركات. عند إيقافه يقرر جهازك.",
  "settings.appearance.sidebar": "ابدأ والشريط الجانبي مطويّ",
  "settings.appearance.sidebarHelp":
    "على الحاسوب، يفتح الشريط الجانبي بالأيقونات فقط.",

  // Printer and scanner
  "settings.devices.howToConnect": "طريقة التوصيل",
  "settings.devices.phoneOrTablet": "هاتف أو جهاز لوحي",
  "settings.devices.computer": "كمبيوتر",
  "settings.devices.scannerPhone1":
    "امسح رمز لوحة مفاتيح البلوتوث (HID) من دليل الماسح.",
  "settings.devices.scannerPhone2":
    "اقرن الماسح من إعدادات البلوتوث في هذا الهاتف.",
  "settings.devices.scannerComputer1":
    "وصّل كابل USB أو المستقبِل، أو اقرنه عبر البلوتوث.",
  "settings.devices.scannerComputer2":
    "أبقِ الماسح في وضع لوحة المفاتيح (HID)، وهو الوضع المعتاد.",
  "settings.devices.scannerTry": "امسح باركودًا محفوظًا في خانة المسح التجريبي.",
  "settings.devices.endingKey": "مفتاح الإنهاء",
  "settings.devices.endingKeyHelp": "تضغط معظم الماسحات {key} بعد كل مسح.",
  "settings.devices.testScan": "مسح تجريبي",
  "settings.devices.testScanHelp": "امسح باركودًا محفوظًا في الأصناف.",
  "settings.devices.testScanner": "اختبار الماسح",
  "settings.devices.checking": "جارٍ فحص الباركود",
  "settings.devices.sampleRequired": "امسح باركودًا أو اكتبه أولًا.",
  "settings.devices.found": "تم العثور على: {name} · رمز الصنف {code}",
  "settings.devices.notFound":
    "لم يُعثر على الباركود. تحقق من الباركود ومفتاح الإنهاء.",
  "settings.devices.cameraGroup": "الكاميرا",
  "settings.devices.cameraScan": "المسح بالكاميرا",
  "settings.devices.cameraHelp": "اسمح بالكاميرا عندما يطلب المتصفح ذلك.",
  "settings.devices.testCamera": "اختبار الكاميرا",
  "settings.devices.cameraDescription": "ضع الباركود داخل الإطار.",
  "settings.devices.cameraRead": "قرأت الكاميرا: {code}",
  "settings.devices.receiptGroup": "طابعة الإيصالات والمستندات",
  "settings.devices.paper": "الورق على هذا الجهاز",
  "settings.devices.paperHelp": "تفتح نافذة الطباعة بهذا الورق.",
  "settings.devices.paperNotKept": "لا يستطيع هذا المتصفح حفظ هذا الاختيار.",
  "settings.devices.paper.thermal": "إيصال 80 مم",
  "settings.devices.paper.a4": "A4",
  "settings.devices.paper.a5": "A5",
  "settings.devices.testPage": "صفحة تجريبية",
  "settings.devices.testPageHelp": "تأكد من طباعة الحافتين وعدم قص أي جزء.",
  "settings.devices.printTestPage": "طباعة صفحة تجريبية",
  "settings.devices.iphone": "iPhone أو iPad",
  "settings.devices.android": "هاتف أو جهاز لوحي Android",
  "settings.devices.desktop": "Windows أو Mac",
  "settings.devices.printerIphone1":
    "استخدم طابعة تدعم AirPrint على شبكة Wi-Fi نفسها.",
  "settings.devices.printerIphone2":
    "طابعات الإيصالات التي تعمل بالبلوتوث فقط لا تطبع من iPhone أو iPad.",
  "settings.devices.printerAndroid1":
    "ثبّت تطبيق الطباعة من الشركة المصنّعة للطابعة، أو Mopria.",
  "settings.devices.printerAndroid2": "فعّله من قسم الطباعة في إعدادات Android.",
  "settings.devices.printerDesktop1": "ثبّت برنامج تشغيل الطابعة وأضف الطابعة.",
  "settings.devices.printerDesktop2": "للإيصالات، اختر ورق 80 مم وبدون هوامش.",
  "settings.devices.printerDesktop3":
    "أوقف الرؤوس والتذييلات، ثم اطبع الصفحة التجريبية.",
  "settings.devices.printerTry": "اختر طباعة صفحة تجريبية، ثم اختر الطابعة.",
  "settings.devices.testPage.title": "صفحة تجريبية",
  "settings.devices.testPage.paper": "الورق: {paper}",
  "settings.devices.testPage.edges": "يجب أن يُطبع طرفا المربع أعلاه.",
  "settings.devices.testPage.ready":
    "إذا كانت هذه الصفحة واضحة فالطابعة جاهزة.",
  "settings.devices.step1": "في الأصناف، اطبع ملصقًا واحدًا بحجم 100%.",
  "settings.devices.step2":
    "قِسه. إذا كان المقاس غير صحيح فغيّر مقاس الورق في الطابعة.",
  "settings.devices.step3": "امسح الملصق في خانة المسح التجريبي أعلاه.",
  "settings.devices.openCatalog": "فتح الأصناف",

  // About & checks
  "settings.system.tax": "الضريبة",
  "settings.system.taxApplied": "مطبّقة",
  "settings.system.taxNotApplied": "غير مطبّقة",
  "settings.system.taxAppliedHelp": "تستخدم المبيعات حاليًا إعداد الضريبة.",
  "settings.system.taxConfiguredHelp":
    "الضريبة مُعدّة، لكن المبيعات تُحفظ دون ضريبة.",
  "settings.system.taxNotSetUpHelp":
    "الضريبة غير مُعدّة. تُحفظ المبيعات دون ضريبة.",
  "settings.system.viewDetails": "عرض التفاصيل",
  "settings.system.certified": "إعداد الضريبة هذا مُعلَّم بأنه معتمد.",
  "settings.system.notCertificate": "هذه ليست شهادة ضريبية.",
  "settings.system.notLegalAdvice": "وهو ليس استشارة قانونية.",
  "settings.system.checkAdviser": "راجع القواعد الضريبية مع مستشارك.",
  "settings.system.costMethod": "طريقة تكلفة المخزون",
  "settings.system.averageCost": "متوسط التكلفة",
  "settings.system.averageCostHelp":
    "متوسط السعر المدفوع للإكسسوارات في كل موقع.",
  "settings.system.checks": "الفحوصات الفنية",
  "settings.system.openChecks": "فتح الفحوصات الفنية",

  // Setup checklist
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
  "settings.capabilities.shopType": "نوع المتجر",
  "settings.capabilities.profile.electronics": "إلكترونيات",
  "settings.capabilities.profile.generalRetail": "بيع بالتجزئة عام",
  "settings.capabilities.profile.electronicsHelp":
    "هواتف وأجهزة بأرقام IMEI أو أرقام تسلسلية.",
  "settings.capabilities.profile.generalRetailHelp": "أصناف تُحسب بالكمية.",
  "settings.capabilities.shopTypeHelp": "اختيار النوع يفعّل ميزاته المقترحة.",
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
    "متاجر الإلكترونيات تحتاج إلى تتبع الهواتف برقم IMEI.",
  "settings.capabilities.needsIdentity":
    "الاستبدال والضمانات يحتاجان إلى تتبع الهواتف برقم IMEI.",
  "settings.capabilities.savedToast": "تم حفظ الميزات",
  "settings.capabilities.savedReceipt":
    "تم حفظ الميزات. تم تحديث نوع متجرك وميزاته.",
  "settings.capabilities.save": "حفظ الميزات",
  "settings.capabilities.note":
    "لا تغيّر التعديلات المستندات المحفوظة أو المخزون.",
  "settings.capabilities.ownerOnly": "يمكن للمالك فقط تغيير الميزات.",

  "settings.appearance.group": "العرض",
  "settings.devices.scannerGroup": "ماسح الباركود",
  "settings.devices.printerGroup": "طابعة الملصقات",
  "settings.system.aboutGroup": "عن هذا المتجر",
  "settings.capabilities.notSavedReason": "لم تُحفظ الميزات. {reason}",
  "settings.warranty.defaultsGroup": "الافتراضي للمتجر",
  "settings.warranty.notSavedReason": "لم تُحفظ شروط الضمان. {reason}",
}
