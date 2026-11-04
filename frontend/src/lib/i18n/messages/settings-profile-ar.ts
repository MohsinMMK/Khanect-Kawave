import type { settingsProfileEn } from "./settings-profile"

/** Settings › Profile: the signed-in person's own name, sign-in and shops. */
export const settingsProfileAr: Record<keyof typeof settingsProfileEn, string> =
  {
    "settings.profile.you": "أنت",
    "settings.profile.nameRequired": "أدخل اسمك.",
    "settings.profile.nameTooLong": "استخدم {max} حرفًا على الأكثر.",
    "settings.profile.nameNotAllowed": "احذف الرموز الخاصة من اسمك.",
    "settings.profile.nameSaved": "تم حفظ الاسم",
    "settings.profile.nameNotSaved": "لم يُحفظ اسمك. {reason}",
    "settings.profile.username": "اسم المستخدم",
    "settings.profile.email": "البريد الإلكتروني",
    "settings.profile.verified": "موثّق",
    "settings.profile.notVerified": "غير موثّق",

    "settings.security.updatePassword": "تحديث كلمة المرور",
    "settings.security.google": "تسجيل الدخول عبر Google",
    "settings.profile.password": "كلمة المرور",
    "settings.profile.passwordHelp": "تغييرها يسجّل خروجك من كل الأجهزة.",
    "settings.profile.changePassword": "تغيير كلمة المرور",

    "settings.profile.google": "Google",
    "settings.profile.googleConnected": "مربوط",
    "settings.profile.googleConnectedHelp":
      "إلغاء الربط يسجّل خروجك من كل الأجهزة.",
    "settings.profile.googleOnlyHelp": "عيّن كلمة مرور قبل إلغاء الربط.",
    "settings.profile.googleConnect": "ربط Google",
    "settings.profile.googleDisconnect": "إلغاء الربط",
    "settings.profile.googleConnectDescription":
      "أدخل كلمة المرور. ثم اختر حساب Google في النافذة الصغيرة التي تفتح. يجب أن يكون بريده الإلكتروني موثّقًا.",
    "settings.profile.googleConnectSubmit": "المتابعة عبر Google",
    "settings.profile.googleWaiting": "بانتظار Google…",
    "settings.profile.googleConnectedToast": "تم ربط Google",
    "settings.profile.googleNotConnected": "لم يتم ربط Google",
    "settings.profile.googleDisconnectTitle": "إلغاء ربط Google؟",
    "settings.profile.googleDisconnectDescription":
      "ستسجّل الدخول بكلمة المرور فقط. سيُسجَّل خروجك من كل الأجهزة، ومنها هذا الجهاز.",
    "settings.profile.googleDisconnecting": "جارٍ إلغاء الربط…",
    "settings.profile.googleDisconnectedToast":
      "تم إلغاء ربط Google. سجّل الدخول بكلمة المرور.",
    "settings.profile.googleNotDisconnected": "لم يتم إلغاء ربط Google",
    "settings.profile.googleCancel": "إلغاء",

    "settings.profile.passwordDialog.current": "كلمة المرور الحالية",
    "settings.profile.passwordDialog.new": "كلمة المرور الجديدة",
    "settings.profile.passwordDialog.newHelp":
      "استخدم من {min} إلى {max} حرفًا.",
    "settings.profile.passwordDialog.confirm": "تأكيد كلمة المرور الجديدة",
    "settings.profile.passwordDialog.length": "استخدم من {min} إلى {max} حرفًا.",
    "settings.profile.passwordDialog.notAllowed":
      "تحتوي كلمة المرور هذه على أحرف غير مسموح بها.",
    "settings.profile.passwordDialog.mismatch": "كلمتا المرور غير متطابقتين.",
    "settings.profile.passwordDialog.notChanged": "لم تتغير كلمة المرور",
    "settings.profile.passwordDialog.unconfirmed":
      "تعذّر تأكيد التغيير. سجّل الدخول مجددًا لتعرف أي كلمة مرور تعمل.",
    "settings.profile.passwordDialog.pending": "جارٍ التغيير…",
    "settings.profile.passwordChanged":
      "تم تغيير كلمة المرور. سجّل الدخول بكلمة المرور الجديدة.",

    "settings.twoFactor.title": "التحقق بخطوتين",
    "settings.twoFactor.help": "يستخدم تطبيق مصادقة، مثل Google Authenticator.",
    "settings.twoFactor.switch": "اطلب رمزاً عند تسجيل الدخول",
    "settings.twoFactor.offHelp": "تسجيل الدخول عبر Google لا يطلب رمزاً.",
    "settings.twoFactor.onHelp": "تبقّى {count} من رموز الاسترداد.",
    "settings.twoFactor.loading": "جارٍ تحميل التحقق بخطوتين",
    "settings.twoFactor.unavailable": "تعذّر تحميل التحقق بخطوتين",
    "settings.twoFactor.failed": "لم ينجح ذلك. حاول مرة أخرى.",
    "settings.twoFactor.newCodes": "رموز استرداد جديدة",
    "settings.twoFactor.code": "رمز من 6 أرقام",
    "settings.twoFactor.codeOrRecovery": "رمز من 6 أرقام أو رمز استرداد",
    "settings.twoFactor.digit": "الرقم {number} من {count}",
    "settings.twoFactor.codeRequired": "أدخل الرمز من التطبيق.",
    "settings.twoFactor.codeInvalid":
      "لم ينجح هذا الرمز. تحقّق من وقت هاتفك وجرّب أحدث رمز.",
    "settings.twoFactor.setupMissing":
      "انتهت مهلة الإعداد. أغلق هذه النافذة وابدأ من جديد.",
    "settings.twoFactor.locked":
      "رموز خاطئة كثيرة. انتظر 15 دقيقة ثم حاول مرة أخرى.",
    "settings.twoFactor.setupTitle": "تفعيل التحقق بخطوتين",
    "settings.twoFactor.setupHelp":
      "امسح الرمز بتطبيق المصادقة، ثم أدخل الأرقام الستة التي يعرضها.",
    "settings.twoFactor.qrLabel": "رمز QR لتطبيق المصادقة",
    "settings.twoFactor.manualKey":
      "لا يمكنك المسح؟ اكتب هذا المفتاح في التطبيق:",
    "settings.twoFactor.turnOn": "تفعيل",
    "settings.twoFactor.cancel": "إلغاء",
    "settings.twoFactor.enabled": "تم تفعيل التحقق بخطوتين",
    "settings.twoFactor.saveCodesTitle": "احفظ رموز الاسترداد",
    "settings.twoFactor.saveCodesHelp":
      "كل رمز يسجّل دخولك مرة واحدة إن فقدت هاتفك. تظهر الآن فقط، فانسخها أو نزّلها واحفظها في مكان آمن.",
    "settings.twoFactor.newCodesSaved":
      "رموز الاسترداد القديمة لم تعد تعمل. تظهر هذه الرموز الآن فقط، فانسخها أو نزّلها.",
    "settings.twoFactor.recoveryCodes": "رموز الاسترداد",
    "settings.twoFactor.copy": "نسخ",
    "settings.twoFactor.copied": "تم نسخ رموز الاسترداد",
    "settings.twoFactor.copyFailed": "تعذّر النسخ. نزّل الرموز بدلاً من ذلك.",
    "settings.twoFactor.download": "تنزيل",
    "settings.twoFactor.done": "تم",
    "settings.twoFactor.disableTitle": "إيقاف التحقق بخطوتين",
    "settings.twoFactor.disableHelp":
      "أدخل رمزاً من التطبيق، أو رمز استرداد، لتأكيد هويتك.",
    "settings.twoFactor.turnOff": "إيقاف",
    "settings.twoFactor.disabled": "تم إيقاف التحقق بخطوتين",
    "settings.twoFactor.newCodesTitle": "إنشاء رموز استرداد جديدة",
    "settings.twoFactor.newCodesHelp":
      "أدخل رمزاً من التطبيق للتأكيد. ستتوقف رموز الاسترداد القديمة عن العمل.",
    "settings.twoFactor.makeCodes": "إنشاء رموز جديدة",

    "settings.profile.sessions": "الجلسات النشطة",
    "settings.profile.sessionsHelp":
      "الأوقات بتوقيت قطر. سجّل الخروج من أي جهاز لا تعرفه.",
    "settings.profile.sessionsLoading": "جارٍ تحميل الأجهزة المسجّل دخولها",
    "settings.profile.sessionsUnavailable": "تعذّر تحميل الأجهزة المسجّل دخولها",
    "settings.profile.sessionsEmpty": "لا توجد أجهزة أخرى مسجّل دخولها.",
    "settings.profile.signedIn": "سجّل الدخول {date}",
    "settings.profile.active": "نشط {time}",
    "settings.profile.activeWithShop": "نشط {time} · {shop}",
    "settings.profile.justNow": "الآن",
    "settings.profile.thisDevice": "هذا الجهاز",
    "settings.profile.signOut": "تسجيل الخروج",
    "settings.profile.signOutNamed": "تسجيل خروج {device}، دخل {date}",
    "settings.profile.signOutOthers": "تسجيل الخروج من كل الأجهزة الأخرى",
    "settings.security.device.mac": "Mac",
    "settings.security.device.windows": "حاسوب Windows",
    "settings.security.device.chromebook": "Chromebook",
    "settings.security.device.linux": "حاسوب Linux",
    "settings.security.device.iphone": "iPhone",
    "settings.security.device.ipad": "iPad",
    "settings.security.device.androidPhone": "هاتف Android",
    "settings.security.device.androidTablet": "جهاز Android لوحي",
    "settings.security.device.unknown": "جهاز غير معروف",
    "settings.profile.signingOut": "جارٍ تسجيل الخروج…",
    "settings.profile.signedOutOne": "تم تسجيل خروج الجهاز",
    "settings.profile.signedOutOthers": "تم تسجيل الخروج من الأجهزة الأخرى",
    "settings.profile.signOutFailed": "لم يُسجَّل الخروج من كل الأجهزة",

    "settings.profile.shops": "المتاجر",
    "settings.profile.shopsLoading": "جارٍ تحميل متاجرك",
    "settings.profile.shopsUnavailable": "تعذّر تحميل متاجرك",
    "settings.profile.unnamedShop": "متجر بلا اسم",
    "settings.profile.currentShop": "المتجر الحالي",
    "settings.profile.switch": "تبديل",
    "settings.profile.switchNamed": "التبديل إلى {shop}",
    "settings.profile.switchTitle": "التبديل إلى {shop}؟",
    "settings.profile.switchDescription":
      "تُغلق المسودات المفتوحة عند التبديل. تبقى المستندات المحفوظة مع متجرها.",
    "settings.profile.switchCancel": "إلغاء",
    "settings.profile.switchConfirm": "فتح {shop}",
    "settings.profile.switching": "جارٍ التبديل…",
    "settings.profile.switchFailed": "تعذّر تأكيد التبديل",
    "settings.profile.switchFailedHelp":
      "تم التحقق من الصلاحية مجددًا. المتجر الظاهر في الشريط الجانبي هو المتجر الذي سجّلت الدخول إليه.",

    "settings.profile.leave": "مغادرة هذا المتجر",
    "settings.profile.leaveHelp": "ستفقد الوصول إلى {shop}.",
    "settings.profile.leaveTitle": "مغادرة {shop}؟",
    "settings.profile.leaveDescription":
      "تفقد الوصول فورًا. يبقى عملك المحفوظ مع المتجر، ويمكن للمالك دعوتك مرة أخرى.",
    "settings.profile.leaveLastOwner":
      "أنت المالك الوحيد لهذا المتجر. اجعل موظفًا آخر مالكًا من الإعدادات › الفريق قبل المغادرة.",
    "settings.profile.leavePassword": "كلمة المرور الحالية",
    "settings.profile.leavePasswordRequired": "أدخل كلمة المرور الحالية.",
    "settings.profile.leaveCancel": "إلغاء",
    "settings.profile.leaveConfirm": "مغادرة المتجر",
    "settings.profile.leaving": "جارٍ المغادرة…",
    "settings.profile.leaveNotDone": "لم تغادر المتجر",
    "settings.profile.leaveUnconfirmed":
      "تعذّر تأكيد مغادرتك. حاول مرة أخرى بكلمة المرور.",
    "settings.profile.left": "غادرت {shop}",
    "settings.profile.photo": "الصورة الشخصية",
    "settings.profile.photoHelp": "PNG أو JPEG أو WebP.",
    "settings.profile.photoUpload": "رفع صورة",
    "settings.profile.photoChange": "تغيير الصورة",
    "settings.profile.photoRemove": "إزالة",
    "settings.profile.photoSaved": "تم حفظ الصورة",
    "settings.profile.photoRemoved": "تمت إزالة الصورة",
    "settings.profile.photoNotSaved": "لم تُحفظ صورتك. {reason}",
    "settings.profile.firstName": "الاسم الأول",
    "settings.profile.lastName": "اسم العائلة",

    "settings.preferences.title": "التفضيلات",
    "settings.preferences.help": "تنطبق على هذا الجهاز فقط.",
    "settings.preferences.timeZone": "المنطقة الزمنية",
    "settings.preferences.timeZoneValue": "قطر (GMT+3)",
    "settings.preferences.weekStart": "بداية الأسبوع",
    "settings.preferences.weekStart.sunday": "الأحد",
    "settings.preferences.weekStart.saturday": "السبت",
    "settings.preferences.weekStart.monday": "الاثنين",
    "settings.preferences.dateFormat": "صيغة التاريخ",
    "settings.preferences.dateFormat.medium": "14 Oct 2026",
    "settings.preferences.dateFormat.dmy": "DD/MM/YYYY",
    "settings.preferences.dateFormat.iso": "YYYY-MM-DD",
    "settings.preferences.clock": "نظام 24 ساعة",
    "settings.preferences.clockHelp": "مثال: {example}",
    "settings.communication.group": "إشعارات البريد",
    "settings.communication.sendTo": "تُرسل الرسائل إلى {email}.",
    "settings.communication.noEmail": "لا يوجد بريد للإرسال إليه",
    "settings.communication.noEmailHelp":
      "أضف بريدًا وأكّده في الملف الشخصي لتصلك هذه الرسائل.",
    "settings.communication.noSalesAccess":
      "تُرسل فقط ما دام دورك يتيح رؤية الفواتير وعروض الأسعار.",
    "settings.communication.payment_received": "استلام دفعة",
    "settings.communication.payment_receivedHelp":
      "عند تسجيل دفعة أو عربون من عميل",
    "settings.communication.invoice_overdue": "فاتورة متأخرة",
    "settings.communication.invoice_overdueHelp":
      "صباح اليوم التالي لتجاوز الفاتورة تاريخ استحقاقها",
    "settings.communication.quote_decided": "قبول عرض سعر أو رفضه",
    "settings.communication.quote_decidedHelp":
      "عندما يرد العميل على عرض السعر من رابطه",
    "settings.communication.weekly_summary": "الملخص الأسبوعي",
    "settings.communication.weekly_summaryHelp":
      "كل صباح أحد: مبيعات الأسبوع الماضي والدفعات وما هو متأخر",
    "settings.communication.loading": "جارٍ تحميل خيارات البريد",
    "settings.communication.unavailable": "تعذّر تحميل خيارات البريد",
    "settings.communication.saved": "تم حفظ خيار البريد",
    "settings.communication.notSaved": "لم يُحفظ خيار البريد: {reason}",
  }
