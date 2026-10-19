import type { settingsProfileEn } from "./settings-profile"

/** Settings › Profile: the signed-in person's own name, sign-in and shops. */
export const settingsProfileAr: Record<keyof typeof settingsProfileEn, string> =
  {
    "settings.profile.description":
      "اسمك وتسجيل الدخول والمتاجر التي تعمل فيها.",

    "settings.profile.you": "أنت",
    "settings.profile.name": "الاسم",
    "settings.profile.nameHelp": "يظهر لفريقك في كل متجر تنتمي إليه.",
    "settings.profile.nameRequired": "أدخل اسمك.",
    "settings.profile.nameTooLong": "استخدم {max} حرفًا على الأكثر.",
    "settings.profile.nameNotAllowed": "احذف الرموز الخاصة من اسمك.",
    "settings.profile.nameSaved": "تم حفظ الاسم",
    "settings.profile.nameNotSaved": "لم يُحفظ اسمك. {reason}",
    "settings.profile.username": "اسم المستخدم",
    "settings.profile.usernameHelp": "الاسم الذي تسجّل الدخول به.",
    "settings.profile.email": "البريد الإلكتروني",
    "settings.profile.emailHelp": "تسجّل الدخول بهذا البريد الإلكتروني.",
    "settings.profile.verified": "موثّق",
    "settings.profile.notVerified": "غير موثّق",
    "settings.profile.role": "دورك في هذا المتجر",
    "settings.profile.roleHelp": "دورك في {shop} يحدد ما يمكنك فعله.",
    "settings.profile.roleHelpLegacy": "دورك يحدد ما يمكنك فعله.",
    "settings.profile.whatYouCanDo": "ما يمكنك فعله",

    "settings.profile.permissions.description": "بصفتك {role} في {shop}.",
    "settings.profile.permissions.descriptionLegacy": "بصفتك {role}.",
    "settings.profile.permissions.owner":
      "يستطيع المالك فعل كل شيء في هذا المتجر.",
    "settings.profile.permissions.setByOwner":
      "يحدد المالك هذه الصلاحيات من الإعدادات › الفريق.",
    "settings.profile.permissions.allowed": "مسموح",
    "settings.profile.permissions.notAllowed": "غير مسموح",
    "settings.profile.permissions.close": "إغلاق",

    "settings.profile.signIn": "تسجيل الدخول",
    "settings.profile.password": "كلمة المرور",
    "settings.profile.passwordHelp":
      "تغييرها يسجّل خروجك من كل الأجهزة، ومنها هذا الجهاز.",
    "settings.profile.changePassword": "تغيير كلمة المرور",
    "settings.profile.setPassword": "تعيين كلمة مرور",
    "settings.profile.passwordNoneHelp":
      "تسجّل الدخول عبر Google. عيّن كلمة مرور لتسجّل الدخول ببريدك الإلكتروني أيضًا.",

    "settings.profile.google": "Google",
    "settings.profile.googleConnected": "مربوط",
    "settings.profile.googleConnectedHelp":
      "يمكنك تسجيل الدخول عبر Google. إلغاء الربط يسجّل خروجك من كل الأجهزة.",
    "settings.profile.googleOnlyHelp":
      "تسجّل الدخول عبر Google. عيّن كلمة مرور قبل إلغاء الربط.",
    "settings.profile.googleNotConnectedHelp":
      "اربط Google لتسجّل الدخول دون كتابة كلمة المرور.",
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

    "settings.profile.passwordDialog.description":
      "سيُسجَّل خروجك من كل الأجهزة، ومنها هذا الجهاز. ثم سجّل الدخول مجددًا بكلمة المرور الجديدة.",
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
    "settings.profile.passwordDialog.cancel": "إلغاء",
    "settings.profile.passwordDialog.submit": "تغيير كلمة المرور",
    "settings.profile.passwordDialog.pending": "جارٍ التغيير…",
    "settings.profile.passwordChanged":
      "تم تغيير كلمة المرور. سجّل الدخول بكلمة المرور الجديدة.",

    "settings.profile.sessions": "الأجهزة المسجّل دخولها",
    "settings.profile.sessionsHelp":
      "الأجهزة التي سجّلت الدخول منها الآن، بتوقيت قطر. سجّل الخروج من أي جهاز لا تعرفه.",
    "settings.profile.sessionsLoading": "جارٍ تحميل الأجهزة المسجّل دخولها",
    "settings.profile.sessionsUnavailable": "تعذّر تحميل الأجهزة المسجّل دخولها",
    "settings.profile.sessionsEmpty": "لا توجد أجهزة أخرى مسجّل دخولها.",
    "settings.profile.retry": "حاول مرة أخرى",
    "settings.profile.signedIn": "سجّل الدخول {date}",
    "settings.profile.active": "نشط {time}",
    "settings.profile.activeWithShop": "نشط {time} · {shop}",
    "settings.profile.justNow": "الآن",
    "settings.profile.thisDevice": "هذا الجهاز",
    "settings.profile.signOut": "تسجيل الخروج",
    "settings.profile.signOutNamed": "تسجيل خروج الجهاز الذي دخل {date}",
    "settings.profile.signOutOthers": "تسجيل الخروج من الأجهزة الأخرى",
    "settings.profile.signingOut": "جارٍ تسجيل الخروج…",
    "settings.profile.signedOutOne": "تم تسجيل خروج الجهاز",
    "settings.profile.signedOutOthers": "تم تسجيل الخروج من الأجهزة الأخرى",
    "settings.profile.signOutFailed": "لم يُسجَّل الخروج من كل الأجهزة",

    "settings.profile.shops": "المتاجر",
    "settings.profile.shopsHelp":
      "المتاجر التي تنتمي إليها. تُغلق المسودات المفتوحة عند التبديل، وتبقى المستندات المحفوظة مع متجرها.",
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
    "settings.profile.leaveHelp":
      "لن تتمكن من الوصول إلى {shop} بعد الآن. يبقى عملك المحفوظ مع المتجر.",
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
  }
