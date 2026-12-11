import type { settingsMoreEn } from "./settings-more"

/** Settings pages added with the 12 Dec 2026 designs. */
export const settingsMoreAr: Record<keyof typeof settingsMoreEn, string> = {
  "settings.states.notYet": "غير متاح بعد",
  "settings.states.notYetDescription":
    "تصل هذه الصفحة مع تحديث الخادم القادم. لن يضيع شيء في الأثناء.",
  "settings.states.forbidden": "وظيفتك لا تسمح بفتح هذه الصفحة. اسأل المالك.",
  "settings.states.loadFailed": "لم يتم تحميل هذه الصفحة",
  "settings.states.saved": "تم الحفظ",
  "settings.states.changedElsewhere":
    "غيّر شخص آخر هذه الصفحة. تظهر أحدث نسخة؛ أعد تغييرك.",
}
