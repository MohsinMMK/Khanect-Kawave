import type { settingsTeamEn } from "./settings-team"

/** Settings › Team. */
export const settingsTeamAr: Record<keyof typeof settingsTeamEn, string> = {
  // Shared controls
  "settings.team.cancel": "إلغاء",
  "settings.team.back": "رجوع",
  "settings.team.done": "تم",
  "settings.team.step": "الخطوة {step} من 2",
  "settings.team.hiddenPassword": "مخفية · تستوفي شرط 12 إلى 200 حرف",

  // TeamSection (staff accounts)
  "settings.team.members.add": "إضافة موظف",
  "settings.team.members.addShort": "إضافة",
  "settings.team.members.ownerOnly":
    "يمكن للمالك فقط عرض حسابات الموظفين وإدارتها.",
  "settings.team.members.searchLabel": "البحث في الموظفين",
  "settings.team.members.searchPlaceholder": "ابحث في الموظفين…",
  "settings.team.members.clearSearch": "مسح البحث في الموظفين",
  "settings.team.members.role": "الدور",
  "settings.team.members.allRoles": "كل الأدوار",
  "settings.team.members.status": "الحالة",
  "settings.team.members.allStatuses": "كل الحالات",
  "settings.team.members.active": "نشط",
  "settings.team.members.resetFilters": "إعادة ضبط عوامل التصفية",
  "settings.team.members.unavailable": "حسابات الموظفين غير متاحة",
  "settings.team.members.shown": "عرض {shown} من {total} موظف",
  "settings.team.members.caption": "حسابات الموظفين",
  "settings.team.members.emptyFiltered": "لا يوجد موظفون مطابقون",
  "settings.team.members.empty": "لا يوجد موظفون",
  "settings.team.members.username": "اسم المستخدم",
  "settings.team.members.protected": "محمي",

  // UserActions
  "settings.team.actions.menuFor": "إجراءات {username}",
  "settings.team.actions.resetPassword": "إعادة تعيين كلمة المرور",
  "settings.team.actions.disable": "تعطيل الحساب",
  "settings.team.actions.enable": "تفعيل الحساب",
  "settings.team.actions.disabledToast": "تم تعطيل الموظف",
  "settings.team.actions.enabledToast": "تم تفعيل الموظف",
  "settings.team.actions.disableTitle": "تعطيل {username}؟",
  "settings.team.actions.enableTitle": "تفعيل {username}؟",
  "settings.team.actions.disableDescription":
    "يوقف هذا تسجيل الدخول ويسجّل خروجه الآن. يمكنك تفعيل الحساب لاحقًا.",
  "settings.team.actions.enableDescription":
    "يعيد هذا تسجيل الدخول بكلمة المرور الحالية للحساب.",
  "settings.team.actions.updating": "جارٍ التحديث…",

  // PasswordInput
  "settings.team.password.hide": "إخفاء كلمة المرور",
  "settings.team.password.show": "إظهار كلمة المرور",

  // ResetPasswordSheet
  "settings.team.reset.title": "إعادة تعيين كلمة المرور · {username}",
  "settings.team.reset.reviewTitle":
    "مراجعة إعادة تعيين كلمة المرور · {username}",
  "settings.team.reset.complete": "تمت إعادة تعيين كلمة المرور",
  "settings.team.reset.loggedOut": "تم تسجيل خروجه.",
  "settings.team.reset.review": "مراجعة إعادة التعيين",
  "settings.team.reset.toast": "تمت إعادة تعيين كلمة المرور. تم تسجيل خروجه.",
  "settings.team.reset.resetting": "جارٍ إعادة التعيين…",
  "settings.team.reset.newPassword": "كلمة المرور الجديدة",
  "settings.team.reset.help":
    "استخدم من 12 إلى 200 حرف. إعادة التعيين تسجّل خروجه من كل الأجهزة.",
  "settings.team.reset.confirmHeading": "تأكيد إعادة تعيين كلمة المرور",
  "settings.team.reset.account": "الحساب",
  "settings.team.reset.sessions": "الأجهزة المسجّل دخولها",
  "settings.team.reset.revoke": "إنهاء الجلسات بعد إعادة التعيين",
  "settings.team.reset.failed": "لم تتم إعادة تعيين كلمة المرور",
  "settings.team.reset.successDescription":
    "يجب على {username} تسجيل الدخول مجددًا بكلمة المرور الجديدة.",

  // CreateUserSheet
  "settings.team.create.reviewTitle": "مراجعة الموظف",
  "settings.team.create.added": "تمت إضافة الموظف",
  "settings.team.create.ready": "الحساب نشط وجاهز لتسجيل الدخول.",
  "settings.team.create.stepDetail": "الخطوة {step} من 2 · {stage}",
  "settings.team.create.accountDetails": "بيانات الحساب",
  "settings.team.create.confirmAccess": "تأكيد الصلاحيات",
  "settings.team.create.adding": "جارٍ الإضافة…",
  "settings.team.create.usernameHelp":
    "من 3 إلى 32 حرفًا أو رقمًا أو شرطة سفلية.",
  "settings.team.create.password": "كلمة المرور",
  "settings.team.create.passwordHelp": "استخدم من 12 إلى 200 حرف.",
  "settings.team.create.confirmHeading": "تأكيد حساب الموظف",
  "settings.team.create.failed": "لم تتم إضافة الموظف",
  "settings.team.create.successDescription":
    "يمكن لـ {username} تسجيل الدخول ببيانات الدخول الجديدة. لن تظهر كلمة المرور مرة أخرى.",

  // TeamDiscardDialog
  "settings.team.discard.title": "تجاهل تغييرات الفريق؟",
  "settings.team.discard.description": "لم تُحفظ تغييرات الفريق المقترحة.",
  "settings.team.discard.keep": "متابعة التعديل",
  "settings.team.discard.confirm": "تجاهل التغييرات",

  // BusinessTeamSection
  "settings.team.business.reload": "إعادة تحميل الفريق",
  "settings.team.business.changeRoleFor": "تغيير دور {name} ({role})",
  "settings.team.business.invite": "دعوة زميل",
  "settings.team.business.inviteShort": "دعوة",
  "settings.team.business.ownerOnly": "يمكن للمالك فقط عرض هذا الفريق وإدارته.",
  "settings.team.business.loadFailed":
    "تعذّر تحميل الفريق الحالي. أعد التحميل وحاول مرة أخرى.",
  "settings.team.business.savedInvitation":
    "تم حفظ الدعوة. يُرسل البريد الإلكتروني بشكل منفصل.",
  "settings.team.business.savedLeave":
    "غادرت هذا المتجر. سجّل الدخول مجددًا للمتابعة.",
  "settings.team.business.savedAccess":
    "تم تحديث الصلاحيات. تم تسجيل خروج هذا الشخص من كل الأجهزة.",
  "settings.team.business.unavailable": "الفريق غير متاح",
  "settings.team.business.membersList": "الموظفون",
  "settings.team.business.noStaff": "لم يُعثر على موظفين.",
  "settings.team.business.summary":
    "{people} أشخاص · {waiting} بانتظار القبول. وظيفة كل شخص تحدد ما يمكنه فعله.",
  "settings.team.business.members": "الأعضاء",
  "settings.team.business.show": "عرض",
  "settings.team.business.show.all": "الكل",
  "settings.team.business.show.active": "النشطون",
  "settings.team.business.show.invited": "المدعوون",
  "settings.team.business.invited": "مدعو",
  "settings.team.business.searchLabel": "ابحث عن الأشخاص",
  "settings.team.business.searchPlaceholder": "ابحث عن الأشخاص",
  "settings.team.business.noMatch": "لا أحد يطابق هذا البحث.",
  "settings.team.business.noInvites": "لا توجد دعوات بانتظار القبول.",
  "settings.team.jobs.title": "الوظائف",
  "settings.team.jobs.help":
    "ما يمكن لكل وظيفة فعله. غيّر التفاصيل من الأدوار والصلاحيات.",
  "settings.team.jobs.open": "{job}، {count} أشخاص. افتح الأدوار والصلاحيات",
  "settings.team.business.seats": "{used} من {allowed} أشخاص",
  "settings.team.business.seatsFull":
    "{used} من {allowed} أشخاص. تواصل مع Kawave للمزيد.",
  "settings.team.business.leave": "مغادرة المتجر",
  "settings.team.business.resendTo": "إعادة إرسال الدعوة إلى {email}",
  "settings.team.business.cancelTo": "إلغاء الدعوة إلى {email}",
  "settings.team.business.unknown": "غير معروف",
  "settings.team.business.member.active": "نشط",
  "settings.team.business.member.suspended": "موقوف",
  "settings.team.business.member.revoked": "أُزيلت الصلاحية",

  // TeamChangeForm
  "settings.team.change.badTeam":
    "تعذّر تحميل الفريق بشكل صحيح. أعد التحميل وحاول مرة أخرى.",
  "settings.team.change.memberUnavailable":
    "هذا الموظف غير متاح لهذا التغيير. أعد التحميل وحاول مرة أخرى، أو أغلق هذه المراجعة.",
  "settings.team.change.invitationUnavailable":
    "هذه الدعوة غير موجودة أو لم تعد بانتظار القبول. أعد التحميل وحاول مرة أخرى، أو أغلق هذه المراجعة.",
  "settings.team.change.loaded":
    "تم تحميل الصلاحيات الحالية. راجع تغييرك قبل التأكيد.",
  "settings.team.change.hint.resend": "سيتوقف الرابط السابق عن العمل.",
  "settings.team.change.hint.revoke": "سيتوقف الرابط عن العمل.",
  "settings.team.change.hint.member": "سيُسجَّل خروجه. يجب أن يبقى مالك نشط واحد.",
  "settings.team.change.email": "البريد الإلكتروني",
  "settings.team.change.roleHelp": "لكل مالك الصلاحيات الكاملة نفسها.",
  "settings.team.change.errorTitle": "تعذّر تأكيد تغيير الفريق",
  "settings.team.change.reload": "إعادة التحميل",
  "settings.team.change.conflict":
    "غيّر شخص آخر الفريق. أعد التحميل لعرض أحدث البيانات، ثم راجع تغييرك.",
  "settings.team.change.retryNote":
    "إعادة المحاولة ترسل التغيير نفسه مرة واحدة. أدخل كلمة المرور للتأكيد.",
  "settings.team.change.reloading": "جارٍ إعادة تحميل الفريق",
  "settings.team.change.reloadReview": "إعادة التحميل والمراجعة",
  "settings.team.change.reviewRequired": "المراجعة مطلوبة",
  "settings.team.change.saving": "جارٍ الحفظ",
  "settings.team.change.tryAgain": "إعادة المحاولة",
  "settings.team.change.send": "إرسال الدعوة",
  "settings.team.change.close": "إلغاء",
  // Team lists and row menus
  "settings.team.list.staff": "الموظفون",
  "settings.team.list.waiting": "بانتظار الانضمام",
  "settings.team.list.you": "أنت",
  "settings.team.list.invited": "تنتهي في {date}",
  "settings.team.list.disabled": "معطّل",
  "settings.team.menu.permissions": "الصلاحيات…",
  "settings.team.menu.changeRole": "تغيير الدور…",
  "settings.team.menu.suspend": "إيقاف…",
  "settings.team.menu.reactivate": "إعادة التفعيل…",
  "settings.team.menu.remove": "إزالة…",
  "settings.team.menu.leave": "مغادرة المتجر…",
  "settings.team.menu.resend": "إعادة إرسال الدعوة…",
  "settings.team.menu.cancelInvitation": "إلغاء الدعوة…",

  // Team task sheets
  "settings.team.sheet.roleTitle": "تغيير الدور",
  "settings.team.sheet.suspendTitle": "إيقاف موظف",
  "settings.team.sheet.reactivateTitle": "إعادة تفعيل موظف",
  "settings.team.sheet.removeTitle": "إزالة من الفريق",
  "settings.team.sheet.resendTitle": "إعادة إرسال الدعوة",
  "settings.team.sheet.revokeTitle": "إلغاء الدعوة",
  "settings.team.sheet.roleFor": "تغيير دور {email}",
  "settings.team.sheet.suspendFor": "إيقاف {email}",
  "settings.team.sheet.reactivateFor": "إعادة تفعيل {email}",
  "settings.team.sheet.removeFor": "إزالة {email} من الفريق",
  "settings.team.change.hint.roleReset": "يعيد هذا أيضًا ضبط صلاحياته المخصصة.",
  "settings.team.change.hint.suspend":
    "سيُسجَّل خروجه ولن يتمكن من الدخول حتى إعادة تفعيله.",
  "settings.team.change.hint.reactivate":
    "يمكنه تسجيل الدخول مجددًا بكلمة مروره.",
  "settings.team.change.hint.remove":
    "سيفقد الوصول الآن. يجب أن يبقى مالك نشط واحد.",
  "settings.team.change.hint.leave":
    "ستفقد الوصول الآن. يجب أن يبقى مالك نشط واحد.",
  "settings.team.change.sameRole": "اختر دورًا مختلفًا.",
  "settings.team.change.sameStatus":
    "لدى هذا الموظف هذه الصلاحية بالفعل. أغلق هذه النافذة وأعد تحميل الفريق.",
  "settings.team.change.submit.role": "تغيير الدور",
  "settings.team.change.submit.suspend": "إيقاف",
  "settings.team.change.submit.reactivate": "إعادة التفعيل",
  "settings.team.change.submit.remove": "إزالة",

  // Roles
  "settings.team.role.owner.description":
    "كل شيء، بما فيه الفريق والإعدادات والأسعار.",
  "settings.team.role.accountant.description":
    "المبيعات والمشتريات والمدفوعات والتقارير. دون الإعدادات أو الفريق.",
  "settings.team.role.manager.description":
    "يدير المتجر يوميًا. دون الإعدادات أو الفريق.",
  "settings.team.role.waiter.description":
    "يأخذ الطلبات ويرسلها إلى المطبخ. دون المدفوعات.",
  "settings.team.role.kitchen.description": "يرى شاشة المطبخ فقط.",
  "settings.team.role.housekeeping.description":
    "يرى الغرف التي تحتاج إلى تنظيف فقط.",
  "settings.team.role.cashier.description":
    "يبيع ويستلم المدفوعات ويرسل عروض الأسعار. دون التكاليف أو الدفاتر.",
  "settings.team.roles.title": "ما يمكن لكل دور فعله",
  "settings.team.roles.compare": "مقارنة الأدوار",
  "settings.team.roles.description": "يمكنك تغيير بعضها لشخص واحد.",
  "settings.team.roles.list": "الأدوار",
  "settings.team.roles.close": "إغلاق",
  "settings.team.roles.permission": "الصلاحية",
  "settings.team.roles.yes": "مسموح",
  "settings.team.roles.no": "غير مسموح",
  "settings.team.roles.seeDefaults": "عرض ما يمكن لهذا الدور فعله",
  "settings.team.roles.defaultsFor": "ما يمكن لدور {role} فعله",

  // StaffPermissionsSheet
  "settings.team.permissions.title": "الصلاحيات",
  "settings.team.permissions.formLabel": "صلاحيات {name}",
  "settings.team.permissions.description": "تُطبَّق التغييرات عند إجرائه التالي.",
  "settings.team.permissions.newSaleNote":
    "يبدأ أي بيع جديد غير محفوظ على جهازه من جديد.",
  "settings.team.permissions.ownerTitle": "يمكن للمالكين فعل كل شيء",
  "settings.team.permissions.ownerDescription": "لا يمكن تغيير هذا لشخص واحد.",
  "settings.team.permissions.unavailableTitle": "عرض الصلاحيات الافتراضية للدور",
  "settings.team.permissions.unavailable":
    "تغيير الصلاحيات لشخص بعينه غير متاح بعد. هذا ما يمكن لدور {role} فعله.",
  "settings.team.permissions.cashierNever":
    "لا يمكن منح هذه الصلاحية لأمناء الصندوق.",
  "settings.team.permissions.notForRole": "غير متاحة لهذا الدور.",
  "settings.team.permissions.alwaysOn": "مفعّلة دائمًا لهذا الدور.",
  "settings.team.permissions.defaultOn": "الافتراضي لدور {role}: مفعّلة.",
  "settings.team.permissions.defaultOff": "الافتراضي لدور {role}: غير مفعّلة.",
  "settings.team.permissions.changed": "تم التغيير",
  "settings.team.permissions.reset": "استعادة الإعدادات الافتراضية للدور",
  "settings.team.permissions.unsavedOne": "تغيير واحد غير محفوظ",
  "settings.team.permissions.unsaved": "{count} تغييرات غير محفوظة",
  "settings.team.permissions.save": "حفظ الصلاحيات",
  "settings.team.permissions.saving": "جارٍ الحفظ…",
  "settings.team.permissions.close": "إغلاق",
  "settings.team.permissions.errorTitle": "تعذّر حفظ الصلاحيات",
  "settings.team.uncertainOutcome":
    "تعذّر التأكد من الحفظ. أعد المحاولة، ولن يُحفظ مرتين.",
  "settings.team.permissions.noChanges": "غيّر صلاحية أولًا.",
  "settings.team.permissions.conflictTitle": "غيّر شخص آخر هذه الصلاحيات",
  "settings.team.permissions.conflict":
    "احتفظنا بتغييراتك. راجعها واحفظ مرة أخرى.",
  "settings.team.permissions.conflictItemOn": "{label}: أصبحت مفعّلة",
  "settings.team.permissions.conflictItemOff": "{label}: أصبحت غير مفعّلة",
  "settings.team.permissions.roleChanged":
    "أصبح دوره {role}، لذا عادت صلاحياته إلى الإعدادات الافتراضية لهذا الدور. راجعها واحفظ مرة أخرى.",
  "settings.team.permissions.loadFailed":
    "تعذّر تحميل أحدث الصلاحيات. أعد التحميل وحاول مرة أخرى.",
  "settings.team.permissions.reload": "إعادة التحميل",
  "settings.team.permissions.fieldNotAdjustable":
    "لا يمكن تغيير هذه الصلاحية لهذا الدور.",
  "settings.team.permissions.fieldInvalid":
    "تعذّر حفظ هذه الصلاحية. أعد التحميل وحاول مرة أخرى.",
  "settings.team.permissions.personUnavailable":
    "لم يعد هذا الموظف نشطًا في هذا المتجر. أغلق هذه النافذة وأعد تحميل الفريق.",
  "settings.team.permissions.saved":
    "تم حفظ صلاحيات {name}. تُطبَّق عند إجرائه التالي.",
}
