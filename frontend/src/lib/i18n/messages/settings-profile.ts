/** Settings › Profile: the signed-in person's own name, sign-in and shops. */
export const settingsProfileEn = {
  "settings.profile.description":
    "Your name, sign-in and the shops you work in.",

  // You
  "settings.profile.you": "You",
  "settings.profile.name": "Name",
  "settings.profile.nameHelp":
    "Shown to your team in every shop you belong to.",
  "settings.profile.nameRequired": "Enter your name.",
  "settings.profile.nameTooLong": "Use up to {max} characters.",
  "settings.profile.nameNotAllowed":
    "Remove the special characters from your name.",
  "settings.profile.nameSaved": "Name saved",
  "settings.profile.nameNotSaved": "Your name was not saved. {reason}",
  "settings.profile.username": "Username",
  "settings.profile.usernameHelp": "The name you sign in with.",
  "settings.profile.email": "Email",
  "settings.profile.emailHelp": "You sign in with this email address.",
  "settings.profile.verified": "Verified",
  "settings.profile.notVerified": "Not verified",
  "settings.profile.role": "Role in this shop",
  "settings.profile.roleHelp": "Your role in {shop} sets what you can do.",
  "settings.profile.roleHelpLegacy": "Your role sets what you can do.",
  "settings.profile.whatYouCanDo": "What you can do",

  // What you can do
  "settings.profile.permissions.description": "As {role} in {shop}.",
  "settings.profile.permissions.descriptionLegacy": "As {role}.",
  "settings.profile.permissions.owner":
    "Owners can do everything in this shop.",
  "settings.profile.permissions.setByOwner":
    "The owner chooses these in Settings › Team.",
  "settings.profile.permissions.allowed": "Allowed",
  "settings.profile.permissions.notAllowed": "Not allowed",
  "settings.profile.permissions.close": "Close",

  // Sign-in
  "settings.profile.signIn": "Sign-in",
  "settings.profile.password": "Password",
  "settings.profile.passwordHelp":
    "Changing it signs you out on every device, including this one.",
  "settings.profile.changePassword": "Change password",
  "settings.profile.setPassword": "Set a password",
  "settings.profile.passwordNoneHelp":
    "You sign in with Google. Set a password to sign in with your email too.",

  // Google
  "settings.profile.google": "Google",
  "settings.profile.googleConnected": "Connected",
  "settings.profile.googleConnectedHelp":
    "You can sign in with Google. Disconnecting signs you out on every device.",
  "settings.profile.googleOnlyHelp":
    "You sign in with Google. Set a password before you disconnect it.",
  "settings.profile.googleNotConnectedHelp":
    "Connect Google to sign in without typing your password.",
  "settings.profile.googleConnect": "Connect Google",
  "settings.profile.googleDisconnect": "Disconnect",
  "settings.profile.googleConnectDescription":
    "Enter your password. Then choose your Google account in the small window that opens. It must use a verified email.",
  "settings.profile.googleConnectSubmit": "Continue with Google",
  "settings.profile.googleWaiting": "Waiting for Google…",
  "settings.profile.googleConnectedToast": "Google connected",
  "settings.profile.googleNotConnected": "Google not connected",
  "settings.profile.googleDisconnectTitle": "Disconnect Google?",
  "settings.profile.googleDisconnectDescription":
    "You will sign in with your password only. This signs you out on every device, including this one.",
  "settings.profile.googleDisconnecting": "Disconnecting…",
  "settings.profile.googleDisconnectedToast":
    "Google disconnected. Sign in with your password.",
  "settings.profile.googleNotDisconnected": "Google not disconnected",
  "settings.profile.googleCancel": "Cancel",

  // Confirm with Google, for people with no password
  "settings.profile.stepUp.title": "Confirm with Google",
  "settings.profile.stepUp.description":
    "When you continue, a small Google window opens to check it’s you.",
  "settings.profile.stepUp.googleRefused":
    "The Google check didn’t go through. Try again.",
  "settings.profile.stepUp.googleCancelled": "The Google check was cancelled.",

  // Change password dialog
  "settings.profile.passwordDialog.description":
    "This signs you out on every device, including this one. Then sign in again with the new password.",
  "settings.profile.passwordDialog.current": "Current password",
  "settings.profile.passwordDialog.new": "New password",
  "settings.profile.passwordDialog.newHelp": "Use {min} to {max} characters.",
  "settings.profile.passwordDialog.confirm": "Confirm new password",
  "settings.profile.passwordDialog.currentRequired":
    "Enter your current password.",
  "settings.profile.passwordDialog.length": "Use {min} to {max} characters.",
  "settings.profile.passwordDialog.notAllowed":
    "This password has characters that are not allowed.",
  "settings.profile.passwordDialog.mismatch": "The passwords don’t match.",
  "settings.profile.passwordDialog.wrongCurrent":
    "Your current password is not right. Check it and try again.",
  "settings.profile.passwordDialog.notChanged": "Password not changed",
  "settings.profile.passwordDialog.unconfirmed":
    "We couldn’t confirm the change. Sign in again to check which password works.",
  "settings.profile.passwordDialog.cancel": "Cancel",
  "settings.profile.passwordDialog.submit": "Change password",
  "settings.profile.passwordDialog.pending": "Changing…",
  "settings.profile.passwordChanged":
    "Password changed. Sign in with your new password.",

  // Signed-in devices
  "settings.profile.sessions": "Signed-in devices",
  "settings.profile.sessionsHelp":
    "Where you are signed in now, in Qatar time. Sign out any you don’t recognise.",
  "settings.profile.sessionsLoading": "Loading signed-in devices",
  "settings.profile.sessionsUnavailable":
    "Signed-in devices could not be loaded",
  "settings.profile.sessionsEmpty": "No other signed-in devices.",
  "settings.profile.retry": "Try again",
  "settings.profile.signedIn": "Signed in {date}",
  "settings.profile.active": "Active {time}",
  "settings.profile.activeWithShop": "Active {time} · {shop}",
  "settings.profile.justNow": "just now",
  "settings.profile.thisDevice": "This device",
  "settings.profile.signOut": "Sign out",
  "settings.profile.signOutNamed": "Sign out the device signed in {date}",
  "settings.profile.signOutOthers": "Sign out other devices",
  "settings.profile.signingOut": "Signing out…",
  "settings.profile.signedOutOne": "Device signed out",
  "settings.profile.signedOutOthers": "Other devices signed out",
  "settings.profile.signOutFailed": "Not every device was signed out",

  // Shops
  "settings.profile.shops": "Shops",
  "settings.profile.shopsHelp":
    "The shops you belong to. Open drafts close when you switch; saved documents stay with their shop.",
  "settings.profile.shopsLoading": "Loading your shops",
  "settings.profile.shopsUnavailable": "Your shops could not be loaded",
  "settings.profile.unnamedShop": "Unnamed shop",
  "settings.profile.currentShop": "Current shop",
  "settings.profile.switch": "Switch",
  "settings.profile.switchNamed": "Switch to {shop}",
  "settings.profile.switchTitle": "Switch to {shop}?",
  "settings.profile.switchDescription":
    "Open drafts close when you switch. Saved documents stay with their shop.",
  "settings.profile.switchCancel": "Cancel",
  "settings.profile.switchConfirm": "Open {shop}",
  "settings.profile.switching": "Switching…",
  "settings.profile.switchFailed": "We couldn’t confirm the switch",
  "settings.profile.switchFailedHelp":
    "Access was checked again. The shop shown in the sidebar is the shop you are signed in to.",

  // Leave this shop
  "settings.profile.leave": "Leave this shop",
  "settings.profile.leaveHelp":
    "You stop having access to {shop}. Your saved work stays with the shop.",
  "settings.profile.leaveTitle": "Leave {shop}?",
  "settings.profile.leaveDescription":
    "You lose access straight away. Your saved work stays with the shop, and an owner can invite you again.",
  "settings.profile.leaveLastOwner":
    "You are the only owner of this shop. Make another staff member an owner in Settings › Team before you leave.",
  "settings.profile.leavePassword": "Current password",
  "settings.profile.leavePasswordRequired": "Enter your current password.",
  "settings.profile.leaveCancel": "Cancel",
  "settings.profile.leaveConfirm": "Leave shop",
  "settings.profile.leaving": "Leaving…",
  "settings.profile.leaveNotDone": "You did not leave the shop",
  "settings.profile.leaveUnconfirmed":
    "We couldn’t confirm that you left. Try again with your password.",
  "settings.profile.left": "You left {shop}",
} satisfies Record<string, string>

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

    "settings.profile.stepUp.title": "التأكيد عبر Google",
    "settings.profile.stepUp.description":
      "عند المتابعة، تفتح نافذة Google صغيرة للتحقق من هويتك.",
    "settings.profile.stepUp.googleRefused":
      "لم ينجح التحقق عبر Google. حاول مرة أخرى.",
    "settings.profile.stepUp.googleCancelled": "تم إلغاء التحقق عبر Google.",

    "settings.profile.passwordDialog.description":
      "سيُسجَّل خروجك من كل الأجهزة، ومنها هذا الجهاز. ثم سجّل الدخول مجددًا بكلمة المرور الجديدة.",
    "settings.profile.passwordDialog.current": "كلمة المرور الحالية",
    "settings.profile.passwordDialog.new": "كلمة المرور الجديدة",
    "settings.profile.passwordDialog.newHelp":
      "استخدم من {min} إلى {max} حرفًا.",
    "settings.profile.passwordDialog.confirm": "تأكيد كلمة المرور الجديدة",
    "settings.profile.passwordDialog.currentRequired":
      "أدخل كلمة المرور الحالية.",
    "settings.profile.passwordDialog.length": "استخدم من {min} إلى {max} حرفًا.",
    "settings.profile.passwordDialog.notAllowed":
      "تحتوي كلمة المرور هذه على أحرف غير مسموح بها.",
    "settings.profile.passwordDialog.mismatch": "كلمتا المرور غير متطابقتين.",
    "settings.profile.passwordDialog.wrongCurrent":
      "كلمة المرور الحالية غير صحيحة. تحقّق منها وحاول مرة أخرى.",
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
