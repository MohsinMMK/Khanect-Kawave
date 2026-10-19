/** Settings › Team. */
export const settingsTeamEn = {
  // Shared controls
  "settings.team.cancel": "Cancel",
  "settings.team.back": "Back",
  "settings.team.done": "Done",
  "settings.team.step": "Step {step} of 2",
  "settings.team.hiddenPassword": "Hidden · meets the 12–200 character rule",

  // TeamSection (staff accounts)
  "settings.team.members.description": "Manage staff accounts and access.",
  "settings.team.members.add": "Add staff member",
  "settings.team.members.addShort": "Add",
  "settings.team.members.ownerOnly":
    "Only the owner can list or manage staff accounts.",
  "settings.team.members.searchLabel": "Search staff",
  "settings.team.members.searchPlaceholder": "Search staff…",
  "settings.team.members.clearSearch": "Clear staff search",
  "settings.team.members.role": "Role",
  "settings.team.members.allRoles": "All roles",
  "settings.team.members.status": "Status",
  "settings.team.members.allStatuses": "All statuses",
  "settings.team.members.active": "Active",
  "settings.team.members.resetFilters": "Reset filters",
  "settings.team.members.unavailable": "Staff accounts are unavailable",
  "settings.team.members.shown": "{shown} of {total} staff shown",
  "settings.team.members.caption": "Staff accounts",
  "settings.team.members.emptyFiltered": "No matching staff",
  "settings.team.members.empty": "No staff members",
  "settings.team.members.emptyFilteredDescription":
    "Reset filters to show all staff accounts.",
  "settings.team.members.emptyDescription":
    "Create a cashier or accountant account.",
  "settings.team.members.username": "Username",
  "settings.team.members.protected": "Protected",
  "settings.team.members.protectedNote":
    "Owner account is protected. Resetting a password or disabling an account logs that staff member out everywhere.",

  // UserActions
  "settings.team.actions.menuFor": "Actions for {username}",
  "settings.team.actions.resetPassword": "Reset password",
  "settings.team.actions.disable": "Disable account",
  "settings.team.actions.enable": "Enable account",
  "settings.team.actions.disabledToast": "Staff member disabled",
  "settings.team.actions.enabledToast": "Staff member enabled",
  "settings.team.actions.disableTitle": "Disable {username}?",
  "settings.team.actions.enableTitle": "Enable {username}?",
  "settings.team.actions.disableDescription":
    "This stops sign-in and logs them out now. You can enable the account later.",
  "settings.team.actions.enableDescription":
    "This restores sign-in with the account’s current password.",
  "settings.team.actions.updating": "Updating…",

  // PasswordInput
  "settings.team.password.hide": "Hide password",
  "settings.team.password.show": "Show password",

  // ResetPasswordSheet
  "settings.team.reset.title": "Reset password · {username}",
  "settings.team.reset.reviewTitle": "Review password reset · {username}",
  "settings.team.reset.complete": "Password reset complete",
  "settings.team.reset.loggedOut": "They have been logged out.",
  "settings.team.reset.review": "Review reset",
  "settings.team.reset.toast": "Password reset. They have been logged out.",
  "settings.team.reset.resetting": "Resetting…",
  "settings.team.reset.newPassword": "New password",
  "settings.team.reset.help":
    "Use 12 to 200 characters. Resetting logs them out everywhere.",
  "settings.team.reset.confirmHeading": "Confirm password reset",
  "settings.team.reset.account": "Account",
  "settings.team.reset.sessions": "Signed-in devices",
  "settings.team.reset.revoke": "Revoke after reset",
  "settings.team.reset.failed": "Password was not reset",
  "settings.team.reset.successDescription":
    "{username} must sign in again with the new password.",

  // CreateUserSheet
  "settings.team.create.reviewTitle": "Review staff member",
  "settings.team.create.added": "Staff member added",
  "settings.team.create.ready": "The account is active and ready for sign-in.",
  "settings.team.create.stepDetail": "Step {step} of 2 · {stage}",
  "settings.team.create.accountDetails": "Account details",
  "settings.team.create.confirmAccess": "Confirm access",
  "settings.team.create.adding": "Adding…",
  "settings.team.create.usernameHelp":
    "3 to 32 letters, numbers, or underscores.",
  "settings.team.create.password": "Password",
  "settings.team.create.passwordHelp": "Use 12 to 200 characters.",
  "settings.team.create.noOwner":
    "Additional owner accounts cannot be created here.",
  "settings.team.create.confirmHeading": "Confirm the staff account",
  "settings.team.create.failed": "Staff member was not added",
  "settings.team.create.successDescription":
    "{username} can sign in with the new credentials. The password is not shown again.",

  // TeamDiscardDialog
  "settings.team.discard.title": "Discard team changes?",
  "settings.team.discard.description":
    "Your proposed team changes have not been saved.",
  "settings.team.discard.keep": "Keep editing",
  "settings.team.discard.confirm": "Discard changes",

  // BusinessTeamSection
  "settings.team.business.description": "Staff and invitations for this shop.",
  "settings.team.business.reload": "Reload team",
  "settings.team.business.invite": "Invite teammate",
  "settings.team.business.inviteShort": "Invite",
  "settings.team.business.ownerOnly":
    "Only an owner can view and manage this team.",
  "settings.team.business.loadFailed":
    "The current team could not be loaded. Reload and try again.",
  "settings.team.business.savedInvitation":
    "Invitation saved. The email is sent separately.",
  "settings.team.business.savedLeave":
    "You left this shop. Sign in again to continue.",
  "settings.team.business.savedAccess":
    "Access updated. That person is logged out everywhere.",
  "settings.team.business.unavailable": "Team is unavailable",
  "settings.team.business.membersList": "Staff",
  "settings.team.business.noStaff": "No staff were returned.",
  "settings.team.business.leave": "Leave shop",
  "settings.team.business.resendTo": "Resend invitation to {email}",
  "settings.team.business.cancelTo": "Cancel invitation to {email}",
  "settings.team.business.unknown": "Unknown",
  "settings.team.business.member.active": "Active",
  "settings.team.business.member.suspended": "Suspended",
  "settings.team.business.member.revoked": "Access removed",

  // TeamChangeForm
  "settings.team.change.badTeam":
    "The team could not be loaded properly. Reload and try again.",
  "settings.team.change.memberUnavailable":
    "This staff member is unavailable for this change. Reload and try again, or close this review.",
  "settings.team.change.invitationUnavailable":
    "This invitation is missing or is no longer pending. Reload and try again, or close this review.",
  "settings.team.change.loaded":
    "Current access loaded. Check your change and confirm it; nothing has been sent yet.",
  "settings.team.change.hint.invite":
    "The recipient must accept before joining with the selected role.",
  "settings.team.change.hint.resend":
    "Resending invalidates the previous link. The recipient must accept the new invitation before joining.",
  "settings.team.change.hint.revoke": "The invitation link will stop working.",
  "settings.team.change.hint.member":
    "Changing the role logs that person out. The shop must keep at least one active owner.",
  "settings.team.change.email": "Email address",
  "settings.team.change.roleHelp":
    "Owners have equal rights and can manage shop settings and team access.",
  "settings.team.change.currentPassword": "Your current password",
  "settings.team.change.errorTitle": "We couldn’t confirm the team change",
  "settings.team.change.reload": "Reload",
  "settings.team.change.conflict":
    "Someone else changed the team. Reload to see the latest, then check your change.",
  "settings.team.change.retryNote":
    "Trying again sends the same change once. Enter your password to confirm.",
  "settings.team.change.reloading": "Reloading team",
  "settings.team.change.reloadReview": "Reload and review",
  "settings.team.change.reviewRequired": "Review required",
  "settings.team.change.saving": "Saving",
  "settings.team.change.tryAgain": "Try again",
  "settings.team.change.send": "Send invitation",
  "settings.team.change.close": "Close review",
  // Team lists and row menus
  "settings.team.list.staff": "Staff",
  "settings.team.list.waiting": "Waiting to join",
  "settings.team.list.waitingDescription":
    "Invitations that haven’t been accepted yet.",
  "settings.team.list.you": "You",
  "settings.team.list.invited": "Invited · expires {date}",
  "settings.team.list.disabled": "Disabled",
  "settings.team.menu.permissions": "Permissions…",
  "settings.team.menu.changeRole": "Change role…",
  "settings.team.menu.suspend": "Suspend…",
  "settings.team.menu.reactivate": "Reactivate…",
  "settings.team.menu.remove": "Remove…",
  "settings.team.menu.leave": "Leave shop…",
  "settings.team.menu.resend": "Resend invitation…",
  "settings.team.menu.cancelInvitation": "Cancel invitation…",

  // Team task sheets
  "settings.team.sheet.roleTitle": "Change role",
  "settings.team.sheet.suspendTitle": "Suspend staff member",
  "settings.team.sheet.reactivateTitle": "Reactivate staff member",
  "settings.team.sheet.removeTitle": "Remove from team",
  "settings.team.sheet.resendTitle": "Resend invitation",
  "settings.team.sheet.revokeTitle": "Cancel invitation",
  "settings.team.sheet.roleFor": "Change role for {email}",
  "settings.team.sheet.suspendFor": "Suspend {email}",
  "settings.team.sheet.reactivateFor": "Reactivate {email}",
  "settings.team.sheet.removeFor": "Remove {email} from the team",
  "settings.team.change.hint.roleReset":
    "Changing the role also resets any permissions you changed for this person.",
  "settings.team.change.hint.suspend":
    "Suspending stops them signing in and logs them out now. You can reactivate them later.",
  "settings.team.change.hint.reactivate":
    "They can sign in again with their current password and keep their role.",
  "settings.team.change.hint.remove":
    "Removing takes away their access to this shop and logs them out now. The shop must keep at least one active owner.",
  "settings.team.change.hint.leave":
    "You lose access to this shop and are signed out. The shop must keep at least one active owner.",
  "settings.team.change.sameRole": "Choose a different role.",
  "settings.team.change.sameStatus":
    "This staff member already has that access. Close this and reload the team.",
  "settings.team.change.submit.role": "Change role",
  "settings.team.change.submit.suspend": "Suspend",
  "settings.team.change.submit.reactivate": "Reactivate",
  "settings.team.change.submit.remove": "Remove",

  // Roles
  "settings.team.role.owner.description":
    "Everything, including the team, settings and price overrides.",
  "settings.team.role.accountant.description":
    "Sales, purchases, supplier payments, corrections and reports. Can’t change settings or the team.",
  "settings.team.role.cashier.description":
    "Sells, takes payments, makes quotes and sends documents. Can’t see costs, purchases or the books.",
  "settings.team.roles.title": "Roles",
  "settings.team.roles.description":
    "What each role can do before you change anything for one person. You can turn some of these off for an accountant or cashier, and turn on price changes and earlier dates for a cashier.",
  "settings.team.roles.matrixCaption": "What each role can do",
  "settings.team.roles.permission": "Permission",
  "settings.team.roles.yes": "Allowed",
  "settings.team.roles.no": "Not allowed",
  "settings.team.roles.seeDefaults": "See what this role can do",
  "settings.team.roles.defaultsFor": "What a {role} can do",

  // StaffPermissionsSheet
  "settings.team.permissions.title": "Permissions",
  "settings.team.permissions.formLabel": "Permissions for {name}",
  "settings.team.permissions.description":
    "{role}. Changes apply on their next action; they stay signed in.",
  "settings.team.permissions.newSaleNote":
    "If they have an unsaved New sale open on their device, it starts over when you save.",
  "settings.team.permissions.ownerTitle": "Owners can do everything",
  "settings.team.permissions.ownerDescription":
    "Owners have every permission, including the team, settings and price changes. This can’t be changed for one person.",
  "settings.team.permissions.unavailableTitle": "Showing the role’s defaults",
  "settings.team.permissions.unavailable":
    "Changing permissions for one person isn’t available yet. This is what a {role} can do.",
  "settings.team.permissions.cashierNever": "Cashiers can’t be given this.",
  "settings.team.permissions.notForRole": "Not available for this role.",
  "settings.team.permissions.alwaysOn": "Always on for this role.",
  "settings.team.permissions.defaultOn": "Default for {role}: on.",
  "settings.team.permissions.defaultOff": "Default for {role}: off.",
  "settings.team.permissions.changed": "Changed",
  "settings.team.permissions.reset": "Reset to role defaults",
  "settings.team.permissions.unsavedOne": "1 change not saved",
  "settings.team.permissions.unsaved": "{count} changes not saved",
  "settings.team.permissions.passwordHelp":
    "Enter your password to save these permissions.",
  "settings.team.permissions.save": "Save permissions",
  "settings.team.permissions.saving": "Saving…",
  "settings.team.permissions.close": "Close",
  "settings.team.permissions.errorTitle": "We couldn’t save the permissions",
  "settings.team.uncertainOutcome":
    "We couldn't confirm this was saved. Try again — it won't be saved twice.",
  "settings.team.permissions.noChanges": "Change a permission first.",
  "settings.team.permissions.conflictTitle":
    "Someone else changed these permissions",
  "settings.team.permissions.conflict":
    "Your changes are kept. Check them and save again.",
  "settings.team.permissions.conflictItemOn": "{label}: now on",
  "settings.team.permissions.conflictItemOff": "{label}: now off",
  "settings.team.permissions.roleChanged":
    "Their role is now {role}, so their permissions went back to that role’s defaults. Check them and save again.",
  "settings.team.permissions.loadFailed":
    "The latest permissions could not be loaded. Reload and try again.",
  "settings.team.permissions.reload": "Reload",
  "settings.team.permissions.fieldNotAdjustable":
    "This can’t be changed for this role.",
  "settings.team.permissions.fieldInvalid":
    "This permission can’t be saved. Reload and try again.",
  "settings.team.permissions.personUnavailable":
    "This staff member is no longer active in this shop. Close this and reload the team.",
  "settings.team.permissions.saved":
    "Permissions saved for {name}. They apply on their next action.",
} satisfies Record<string, string>

export const settingsTeamAr: Record<keyof typeof settingsTeamEn, string> = {
  // Shared controls
  "settings.team.cancel": "إلغاء",
  "settings.team.back": "رجوع",
  "settings.team.done": "تم",
  "settings.team.step": "الخطوة {step} من 2",
  "settings.team.hiddenPassword": "مخفية · تستوفي شرط 12 إلى 200 حرف",

  // TeamSection (staff accounts)
  "settings.team.members.description": "إدارة حسابات الموظفين وصلاحياتهم.",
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
  "settings.team.members.emptyFilteredDescription":
    "أعد ضبط عوامل التصفية لعرض كل حسابات الموظفين.",
  "settings.team.members.emptyDescription": "أنشئ حساب أمين صندوق أو محاسب.",
  "settings.team.members.username": "اسم المستخدم",
  "settings.team.members.protected": "محمي",
  "settings.team.members.protectedNote":
    "حساب المالك محمي. إعادة تعيين كلمة المرور أو تعطيل الحساب يسجّل خروج الموظف من كل الأجهزة.",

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
  "settings.team.create.noOwner": "لا يمكن إنشاء حسابات مالك إضافية من هنا.",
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
  "settings.team.business.description": "الموظفون والدعوات لهذا المتجر.",
  "settings.team.business.reload": "إعادة تحميل الفريق",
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
    "تم تحميل الصلاحيات الحالية. راجع تغييرك وأكّده؛ لم يُرسل شيء بعد.",
  "settings.team.change.hint.invite":
    "يجب أن يقبل المستلم الدعوة قبل الانضمام بالدور المحدد.",
  "settings.team.change.hint.resend":
    "إعادة الإرسال تُبطل الرابط السابق. يجب أن يقبل المستلم الدعوة الجديدة قبل الانضمام.",
  "settings.team.change.hint.revoke": "سيتوقف رابط الدعوة عن العمل.",
  "settings.team.change.hint.member":
    "تغيير الدور يسجّل خروج هذا الشخص. يجب أن يبقى للمتجر مالك نشط واحد على الأقل.",
  "settings.team.change.email": "البريد الإلكتروني",
  "settings.team.change.roleHelp":
    "للمالكين صلاحيات متساوية، ويمكنهم إدارة إعدادات المتجر وصلاحيات الفريق.",
  "settings.team.change.currentPassword": "كلمة المرور الحالية",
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
  "settings.team.change.close": "إغلاق المراجعة",
  // Team lists and row menus
  "settings.team.list.staff": "الموظفون",
  "settings.team.list.waiting": "بانتظار الانضمام",
  "settings.team.list.waitingDescription": "دعوات لم تُقبل بعد.",
  "settings.team.list.you": "أنت",
  "settings.team.list.invited": "مدعو · تنتهي في {date}",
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
  "settings.team.change.hint.roleReset":
    "تغيير الدور يعيد أيضًا أي صلاحيات غيّرتها لهذا الشخص.",
  "settings.team.change.hint.suspend":
    "الإيقاف يمنعه من تسجيل الدخول ويسجّل خروجه الآن. يمكنك إعادة تفعيله لاحقًا.",
  "settings.team.change.hint.reactivate":
    "يمكنه تسجيل الدخول مجددًا بكلمة مروره الحالية ويحتفظ بدوره.",
  "settings.team.change.hint.remove":
    "الإزالة تلغي وصوله إلى هذا المتجر وتسجّل خروجه الآن. يجب أن يبقى للمتجر مالك نشط واحد على الأقل.",
  "settings.team.change.hint.leave":
    "ستفقد الوصول إلى هذا المتجر وسيُسجَّل خروجك. يجب أن يبقى للمتجر مالك نشط واحد على الأقل.",
  "settings.team.change.sameRole": "اختر دورًا مختلفًا.",
  "settings.team.change.sameStatus":
    "لدى هذا الموظف هذه الصلاحية بالفعل. أغلق هذه النافذة وأعد تحميل الفريق.",
  "settings.team.change.submit.role": "تغيير الدور",
  "settings.team.change.submit.suspend": "إيقاف",
  "settings.team.change.submit.reactivate": "إعادة التفعيل",
  "settings.team.change.submit.remove": "إزالة",

  // Roles
  "settings.team.role.owner.description":
    "كل شيء، بما في ذلك الفريق والإعدادات وتغيير الأسعار.",
  "settings.team.role.accountant.description":
    "المبيعات والمشتريات والدفع للموردين والتصحيحات والتقارير. لا يمكنه تغيير الإعدادات أو الفريق.",
  "settings.team.role.cashier.description":
    "يبيع ويستلم الدفعات ويُعدّ عروض الأسعار ويرسل المستندات. لا يرى التكاليف أو المشتريات أو الدفاتر.",
  "settings.team.roles.title": "الأدوار",
  "settings.team.roles.description":
    "ما يمكن لكل دور فعله قبل أي تغيير لشخص بعينه. يمكنك إيقاف بعض هذه الصلاحيات لمحاسب أو أمين صندوق، وتفعيل تغيير الأسعار والتواريخ السابقة لأمين الصندوق.",
  "settings.team.roles.matrixCaption": "ما يمكن لكل دور فعله",
  "settings.team.roles.permission": "الصلاحية",
  "settings.team.roles.yes": "مسموح",
  "settings.team.roles.no": "غير مسموح",
  "settings.team.roles.seeDefaults": "عرض ما يمكن لهذا الدور فعله",
  "settings.team.roles.defaultsFor": "ما يمكن لدور {role} فعله",

  // StaffPermissionsSheet
  "settings.team.permissions.title": "الصلاحيات",
  "settings.team.permissions.formLabel": "صلاحيات {name}",
  "settings.team.permissions.description":
    "{role}. تُطبَّق التغييرات عند إجرائه التالي، ويبقى مسجّل الدخول.",
  "settings.team.permissions.newSaleNote":
    "إذا كانت لديه عملية بيع جديدة غير محفوظة على جهازه، فستبدأ من جديد عند الحفظ.",
  "settings.team.permissions.ownerTitle": "يمكن للمالكين فعل كل شيء",
  "settings.team.permissions.ownerDescription":
    "للمالكين كل الصلاحيات، بما في ذلك الفريق والإعدادات وتغيير الأسعار. لا يمكن تغيير ذلك لشخص بعينه.",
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
  "settings.team.permissions.passwordHelp":
    "أدخل كلمة المرور لحفظ هذه الصلاحيات.",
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
