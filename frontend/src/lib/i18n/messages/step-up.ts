/**
 * Password and Google confirmation for sensitive changes. Settings, Console
 * and invoice correction all ask for it, so it loads with the shell.
 */
export const stepUpEn = {
  "settings.profile.stepUp.title": "Confirm with Google",
  "settings.profile.stepUp.description":
    "When you continue, a small Google window opens to check it’s you.",
  "settings.profile.stepUp.googleRefused":
    "The Google check didn’t go through. Try again.",
  "settings.profile.stepUp.googleCancelled": "The Google check was cancelled.",
  "settings.profile.passwordDialog.currentRequired":
    "Enter your current password.",
  "settings.profile.passwordDialog.wrongCurrent":
    "Your current password is not right. Check it and try again.",
  "settings.team.change.currentPassword": "Your current password",
} satisfies Record<string, string>

export const stepUpAr: Record<keyof typeof stepUpEn, string> = {
  "settings.profile.stepUp.title": "التأكيد عبر Google",
  "settings.profile.stepUp.description":
    "عند المتابعة، تفتح نافذة Google صغيرة للتحقق من هويتك.",
  "settings.profile.stepUp.googleRefused":
    "لم ينجح التحقق عبر Google. حاول مرة أخرى.",
  "settings.profile.stepUp.googleCancelled": "تم إلغاء التحقق عبر Google.",
  "settings.profile.passwordDialog.currentRequired":
    "أدخل كلمة المرور الحالية.",
  "settings.profile.passwordDialog.wrongCurrent":
    "كلمة المرور الحالية غير صحيحة. تحقّق منها وحاول مرة أخرى.",
  "settings.team.change.currentPassword": "كلمة المرور الحالية",
}
