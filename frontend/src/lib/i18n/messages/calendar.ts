/** The shop Calendar. Its controls stay English and LTR (the kloq calendar); these are the app's own words. */
export const calendarEn = {
  "calendar.untitled": "Untitled",
  "calendar.date.invoiceDue": "Invoice {label} due",
  "calendar.date.billDue": "Bill {label} due",
  "calendar.date.quoteExpiry": "Quote {label} expires",
  "calendar.date.followUp": "Follow up: {label}",
  "calendar.date.warrantyEnd": "Warranty ends: {label}",
  "calendar.date.lotExpiry": "Batch expires: {label}",
  "calendar.date.withParty": "{title} · {party}",
  "calendar.lane.unassigned": "Unassigned",
  "calendar.datesTruncated":
    "Some record dates in this range aren't shown. Pick a shorter view to see them all.",
  "calendar.eventsTruncated":
    "Showing the first {count} events. Pick a shorter view for the rest.",
  "calendar.loadFailed": "We couldn't load the calendar.",
  "calendar.retry": "Try again",
  "calendar.error.changedElsewhere":
    "Someone else changed this event. The calendar now shows the latest version.",
  "calendar.error.removed":
    "This event was removed elsewhere. The calendar now shows the latest version.",
  "calendar.error.removeNotAllowed":
    "Only the owner or the person who added it can remove this event.",
  "calendar.error.readOnly": "Dates from other records can't be changed here.",
  "calendar.error.uncertain":
    "We couldn't confirm this change. The calendar has reloaded; check it before trying again.",
  "calendar.error.generic": "We couldn't save this change. Try again.",
} as const

export const calendarAr: Record<keyof typeof calendarEn, string> = {
  "calendar.untitled": "بدون عنوان",
  "calendar.date.invoiceDue": "استحقاق الفاتورة {label}",
  "calendar.date.billDue": "استحقاق فاتورة المورد {label}",
  "calendar.date.quoteExpiry": "انتهاء عرض السعر {label}",
  "calendar.date.followUp": "متابعة: {label}",
  "calendar.date.warrantyEnd": "انتهاء الضمان: {label}",
  "calendar.date.lotExpiry": "انتهاء الدفعة: {label}",
  "calendar.date.withParty": "{title} · {party}",
  "calendar.lane.unassigned": "غير مُسنَد",
  "calendar.datesTruncated":
    "بعض تواريخ السجلات في هذه الفترة غير معروضة. اختر عرضًا أقصر لرؤيتها كلها.",
  "calendar.eventsTruncated":
    "يظهر أول {count} حدث. اختر عرضًا أقصر لعرض الباقي.",
  "calendar.loadFailed": "تعذّر تحميل التقويم.",
  "calendar.retry": "حاول مرة أخرى",
  "calendar.error.changedElsewhere":
    "غيّر شخص آخر هذا الحدث. يعرض التقويم الآن أحدث نسخة.",
  "calendar.error.removed":
    "أُزيل هذا الحدث من مكان آخر. يعرض التقويم الآن أحدث نسخة.",
  "calendar.error.removeNotAllowed":
    "لا يمكن إزالة هذا الحدث إلا للمالك أو للشخص الذي أضافه.",
  "calendar.error.readOnly": "لا يمكن تغيير تواريخ السجلات الأخرى من هنا.",
  "calendar.error.uncertain":
    "تعذّر تأكيد هذا التغيير. أُعيد تحميل التقويم؛ تحقّق منه قبل المحاولة مرة أخرى.",
  "calendar.error.generic": "تعذّر حفظ هذا التغيير. حاول مرة أخرى.",
}
