/** Settings pages: names, groups and the page frame. */
export const settingsEn = {
  "settings.title": "Settings",
  "settings.sectionsNav": "Settings sections",
  "settings.allSettings": "All settings",
  "settings.group.you": "You",
  "settings.group.shop": "Shop",
  "settings.group.help": "Help",
  "settings.section.profile": "Profile",
  "settings.section.appearance": "Appearance",
  "settings.section.devices": "Printer and scanner",
  "settings.section.shop": "Shop profile",
  "settings.section.locations": "Locations",
  "settings.section.documents": "Invoices & quotes",
  "settings.section.warranty": "Warranty",
  "settings.section.team": "Team",
  "settings.section.capabilities": "Features",
  "settings.section.system": "About & checks",
  "settings.section.readiness": "Setup checklist",
  "settings.unavailable": "Settings data is unavailable",
  "settings.unsaved.title": "Discard unsaved changes?",
  "settings.unsaved.description":
    "Your edits have not been saved. Leaving this page will lose them.",
  "settings.unsaved.keep": "Keep editing",
  "settings.unsaved.discard": "Discard changes",
  "settings.team.finishFirst":
    "Save or cancel your team change before leaving Settings.",
  "settings.team.lockReason":
    "Finish this team change, or try it again, before you leave Settings.",
  "settings.appearance.language": "Language",
  "settings.appearance.languageHelp":
    "Arabic also turns the layout right-to-left. Printed documents stay in English for now.",

  // SettingsSaveBar: one bar per page, shown while something is unsaved.
  "settings.saveBar.label": "Unsaved changes",
  "settings.saveBar.unsavedOne": "{count} unsaved change",
  "settings.saveBar.unsaved": "{count} unsaved changes",
  "settings.saveBar.save": "Save",
  "settings.saveBar.saving": "Saving…",
  "settings.saveBar.discard": "Discard",

  // SettingsRow and SettingsGroup: the info button beside a label is named
  // "About <label>" and opens the explanation in a tooltip.
  "settings.row.about": "About {label}",
  "settings.row.aboutSetting": "About this setting",
} satisfies Record<string, string>

export const settingsAr: Record<keyof typeof settingsEn, string> = {
  "settings.title": "الإعدادات",
  "settings.sectionsNav": "أقسام الإعدادات",
  "settings.allSettings": "كل الإعدادات",
  "settings.group.you": "أنت",
  "settings.group.shop": "المتجر",
  "settings.group.help": "المساعدة",
  "settings.section.profile": "الملف الشخصي",
  "settings.section.appearance": "المظهر",
  "settings.section.devices": "الطابعة والماسح",
  "settings.section.shop": "ملف المتجر",
  "settings.section.locations": "المواقع",
  "settings.section.documents": "الفواتير وعروض الأسعار",
  "settings.section.warranty": "الضمان",
  "settings.section.team": "الفريق",
  "settings.section.capabilities": "الميزات",
  "settings.section.system": "حول النظام والفحوصات",
  "settings.section.readiness": "قائمة الإعداد",
  "settings.unavailable": "بيانات الإعدادات غير متاحة",
  "settings.unsaved.title": "تجاهل التغييرات غير المحفوظة؟",
  "settings.unsaved.description":
    "لم تُحفظ تعديلاتك بعد. ستفقدها إذا غادرت هذه الصفحة.",
  "settings.unsaved.keep": "متابعة التعديل",
  "settings.unsaved.discard": "تجاهل التغييرات",
  "settings.team.finishFirst": "احفظ تغيير الفريق أو ألغِه قبل مغادرة الإعدادات.",
  "settings.team.lockReason":
    "أكمل تغيير الفريق هذا، أو أعد المحاولة، قبل مغادرة الإعدادات.",
  "settings.appearance.language": "اللغة",
  "settings.appearance.languageHelp":
    "العربية تجعل اتجاه الواجهة من اليمين إلى اليسار. تبقى المستندات المطبوعة بالإنجليزية حاليًا.",

  "settings.saveBar.label": "تغييرات غير محفوظة",
  "settings.saveBar.unsavedOne": "{count} تغيير غير محفوظ",
  "settings.saveBar.unsaved": "{count} تغييرات غير محفوظة",
  "settings.saveBar.save": "حفظ",
  "settings.saveBar.saving": "جارٍ الحفظ…",
  "settings.saveBar.discard": "تجاهل",
  "settings.row.about": "حول {label}",
  "settings.row.aboutSetting": "حول هذا الإعداد",
}
