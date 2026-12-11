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
  "settings.appearance.theme.light": "فاتح",
  "settings.appearance.theme.dark": "داكن",
  "settings.appearance.theme.system": "النظام",
  "settings.appearance.themeHelp": "يتبع جهازك عند اختيار النظام.",
  "settings.appearance.look": "الشكل",
  "settings.appearance.formats": "الصيغ",
  "settings.appearance.accent": "اللون المميز",
  "settings.appearance.accentHelp": "الأزرار والروابط والرسوم البيانية.",
  "settings.appearance.accent.cyan": "سماوي",
  "settings.appearance.accent.blue": "أزرق",
  "settings.appearance.accent.violet": "بنفسجي",
  "settings.appearance.accent.green": "أخضر",
  "settings.appearance.accent.orange": "برتقالي",
  "settings.appearance.accent.rose": "وردي",
  "settings.appearance.preview.title": "تمت الموافقة على عرض السعر KW-QT-00012",
  "settings.appearance.preview.line": "النور للتجارة · 4,899 ر.ق",
  "settings.appearance.preview.primary": "إنشاء فاتورة",
  "settings.appearance.preview.later": "لاحقًا",
  "settings.appearance.preview.chart": "المحصّل",
  "settings.appearance.textSize.default": "افتراضي",
  "settings.appearance.textSize.larger": "كبير",
  "settings.appearance.density.roomy": "مريح",
  "settings.appearance.density.compact": "مضغوط",
  "settings.appearance.density": "الكثافة",
  "settings.appearance.densityHelp": "المضغوط يعرض صفوفًا أكثر على الشاشة.",
  "settings.appearance.textSize": "حجم النص",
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
  "settings.system.averageCostHelpItems":
    "متوسط السعر المدفوع للمخزون في كل موقع.",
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
  "settings.capabilities.profile.restaurant": "مطعم",
  "settings.capabilities.profile.cafe": "مقهى",
  "settings.capabilities.profile.clothing": "ملابس",
  "settings.capabilities.profile.hotel": "فندق",
  "settings.capabilities.profile.hotelHelp":
    "غرف ونزلاء، مع الطعام والخدمات الإضافية.",
  "settings.capabilities.hotelNoDevices":
    "الفنادق لا تتتبع أرقام IMEI أو الأرقام التسلسلية.",
  "settings.capabilities.rooms": "الغرف والنزلاء",
  "settings.capabilities.roomsHelp":
    "احجز الغرف وسجّل وصول النزلاء ومغادرتهم وتابع النظافة.",
  "settings.starter.rooms": "الغرف",
  "settings.starter.roomPrice": "سعر الليلة بعملة {currency} (اختياري)",
  "settings.capabilities.profile.electronicsHelp":
    "هواتف وأجهزة بأرقام IMEI أو أرقام تسلسلية.",
  "settings.capabilities.profile.generalRetailHelp": "أصناف تُحسب بالكمية.",
  "settings.capabilities.profile.restaurantHelp":
    "أطباق ومشروبات، مع الطاولات وتذاكر المطبخ.",
  "settings.capabilities.profile.cafeHelp": "مشروبات ومأكولات تُحضّر عند الطلب.",
  "settings.capabilities.profile.clothingHelp":
    "ملابس وأحذية حسب المقاس واللون.",
  "settings.capabilities.shopTypeHelp":
    "اختيار النوع يضبط ميزاته المعتادة، وتبقى التغييرات المحفوظة.",
  "settings.capabilities.features": "الميزات",
  "settings.capabilities.group.selling": "البيع",
  "settings.capabilities.group.devices": "الهواتف والأجهزة",
  "settings.capabilities.lockedOn": "مفعّل لنوع {type}",
  "settings.capabilities.lockedOff": "متوقف لنوع {type}",
  "settings.starter.title": "جاهز للبدء",
  "settings.starter.help": "تُضاف عند انتهاء الإعداد. أوقف ما لا تريده.",
  "settings.starter.sections": "الفئات",
  "settings.starter.tables": "الطاولات",
  "settings.starter.tableRange": "من {first} إلى {last}",
  "settings.starter.options": "مجموعات الخيارات",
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
  "settings.capabilities.tableService": "الطاولات وتذاكر المطبخ",
  "settings.capabilities.tableServiceHelp":
    "احفظ الطلبات المفتوحة حسب الطاولة واطبع تذاكر للمطبخ.",
  "settings.capabilities.restaurantNoDevices":
    "المطاعم لا تتتبع أرقام IMEI أو الأرقام التسلسلية.",
  "settings.capabilities.cafeNoDevices":
    "المقاهي لا تتتبع أرقام IMEI أو الأرقام التسلسلية.",
  "settings.capabilities.clothingNoDevices":
    "متاجر الملابس لا تتتبع أرقام IMEI أو الأرقام التسلسلية.",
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
  "settings.devices.scannerGroup": "ماسح الباركود",
  "settings.devices.printerGroup": "طابعة الملصقات",
  "settings.system.aboutGroup": "عن هذا المتجر",
  "settings.capabilities.notSavedReason": "لم تُحفظ الميزات. {reason}",
  "settings.warranty.defaultsGroup": "الافتراضي للمتجر",
  "settings.warranty.notSavedReason": "لم تُحفظ شروط الضمان. {reason}",
  "settings.devices.labelPrinters.add": "إضافة طابعة",
  "settings.devices.labelPrinters.addTitle": "إضافة طابعة ملصقات",
  "settings.devices.labelPrinters.editTitle": "تعديل طابعة الملصقات",
  "settings.devices.labelPrinters.listLabel": "طابعات الملصقات",
  "settings.devices.labelPrinters.emptyTitle": "لا توجد طابعات ملصقات",
  "settings.devices.labelPrinters.emptyDescription":
    "أضف طابعتك ولفاتها لتختارها عند طباعة الملصقات.",
  "settings.devices.labelPrinters.unavailable": "تعذّر تحميل طابعات الملصقات",
  "settings.devices.labelPrinters.brand": "العلامة التجارية",
  "settings.devices.labelPrinters.model": "الطراز",
  "settings.devices.labelPrinters.printWidth": "عرض الطباعة",
  "settings.devices.labelPrinters.printWidthUnknown": "غير متأكد",
  "settings.devices.labelPrinters.printWidthOption": "{inches} بوصة · {mm} مم",
  "settings.devices.labelPrinters.printWidthMm": "{mm} مم",
  "settings.devices.labelPrinters.rolls": "لفات الملصقات",
  "settings.devices.labelPrinters.roll": "اللفة {number}",
  "settings.devices.labelPrinters.width": "العرض مم",
  "settings.devices.labelPrinters.height": "الارتفاع مم",
  "settings.devices.labelPrinters.gap": "الفاصل مم",
  "settings.devices.labelPrinters.across": "بالعرض",
  "settings.devices.labelPrinters.addRoll": "إضافة لفة",
  "settings.devices.labelPrinters.customRoll": "مقاس مخصص",
  "settings.devices.labelPrinters.removeRoll": "إزالة اللفة {number}",
  "settings.devices.labelPrinters.rollSize": "{width} × {height} مم",
  "settings.devices.labelPrinters.rollSizeAcross":
    "{width} × {height} مم، {across} بالعرض",
  "settings.devices.labelPrinters.save": "حفظ",
  "settings.devices.labelPrinters.cancel": "إلغاء",
  "settings.devices.labelPrinters.saved": "حُفظت الطابعة",
  "settings.devices.labelPrinters.added": "أُضيفت الطابعة",
  "settings.devices.labelPrinters.notSaved": "لم تُحفظ الطابعة",
  "settings.devices.labelPrinters.edit": "تعديل",
  "settings.devices.labelPrinters.remove": "إزالة",
  "settings.devices.labelPrinters.keep": "إبقاء",
  "settings.devices.labelPrinters.actionsFor": "إجراءات {name}",
  "settings.devices.labelPrinters.removeTitle": "إزالة {name}؟",
  "settings.devices.labelPrinters.removeDescription":
    "تُزال مقاسات لفاتها من خيارات طباعة الملصقات.",
  "settings.devices.labelPrinters.removed": "أُزيلت الطابعة",
  "settings.devices.labelPrinters.notRemoved": "لم تُزل الطابعة",
  "settings.devices.labelPrinters.brandRequired": "أدخل العلامة التجارية.",
  "settings.devices.labelPrinters.brandTooLong": "استخدم 60 حرفًا أو أقل.",
  "settings.devices.labelPrinters.modelTooLong": "استخدم 80 حرفًا أو أقل.",
  "settings.devices.labelPrinters.rollsRequired": "أضف لفة واحدة على الأقل.",
  "settings.devices.labelPrinters.widthRange":
    "العرض من 25 إلى 120 مم، بمنزلتين عشريتين كحد أقصى.",
  "settings.devices.labelPrinters.heightRange":
    "الارتفاع من 20 إلى 80 مم، بمنزلتين عشريتين كحد أقصى.",
  "settings.devices.labelPrinters.gapRange":
    "الفاصل من 0 إلى 20 مم، بمنزلتين عشريتين كحد أقصى.",
  "settings.devices.labelPrinters.acrossRange": "العدد بالعرض من 1 إلى 4.",
  "settings.devices.labelPrinters.rowTooWide":
    "عرض هذا الصف {row} مم؛ والطابعة تطبع حتى {max} مم.",
  "settings.devices.labelPrinters.duplicate": "هذه اللفة مضافة بالفعل.",
  "settings.devices.scaleGroup": "ملصقات الميزان",
  "settings.devices.scale.read": "قراءة ملصقات الميزان",
  "settings.devices.scale.prefix": "يبدأ الملصق بـ",
  "settings.devices.scale.prefixInvalid":
    "استخدم 2 أو من 20 إلى 29 أو 02 أو 04، وهي نطاقات باركود المتجر.",
  "settings.devices.scale.codeDigits": "عدد أرقام رمز الصنف",
  "settings.devices.scale.codeDigitsHelp":
    "احفظ الرمز نفسه باركودًا للصنف في الكتالوج.",
  "settings.devices.scale.value": "يحمل الملصق",
  "settings.devices.scale.weight": "الوزن",
  "settings.devices.scale.price": "السعر",
  "settings.devices.scale.weightDecimals": "منازل الوزن العشرية",
  "settings.devices.scale.testLabel": "تجربة ملصق",
  "settings.devices.scale.readLabel": "قراءة الملصق",
  "settings.devices.scale.readWeight": "رمز الصنف {code} · الوزن {amount}",
  "settings.devices.scale.readPrice": "رمز الصنف {code} · السعر {amount}",
  "settings.devices.scale.notLabel":
    "ليس ملصق ميزان بهذه الإعدادات. تحقق من الأرقام الأولى ورقم التحقق.",
}
