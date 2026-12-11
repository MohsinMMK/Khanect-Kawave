import type { settingsDocumentsEn } from "./settings-documents"

/** Settings › Invoices & quotes. */
export const settingsDocumentsAr: Record<
  keyof typeof settingsDocumentsEn,
  string
> = {
  // Section frame and save flow
  "settings.documents.shopProfileLink": "الشعار وبيانات المتجر",
  "settings.documents.permission":
    "يمكن للمالك والمحاسب فقط تغيير هذه الإعدادات.",
  "settings.documents.loadFailedTitle": "تعذّر تحميل إعدادات الفواتير",
  "settings.documents.loadFailedDescription":
    "لم تُحمَّل الإعدادات بالكامل، لذا لا يمكن حفظها بأمان. أعد تحميل الإعدادات وحاول مرة أخرى.",
  "settings.documents.conflictRecovery":
    "حفظ شخص آخر هذه الإعدادات بعد أن فتحتها. تغييراتك باقية: حمّل أحدث الإعدادات، وقارن، ثم احفظ مرة أخرى.",
  "settings.documents.notSavedTitle": "لم تُحفظ إعدادات الفواتير وعروض الأسعار",
  "settings.documents.uncertain":
    "تعذّر التأكد من الحفظ. احفظ مرة أخرى: إن كان قد حُفظ بالفعل فسيُطلب منك تحميل أحدث الإعدادات.",
  "settings.documents.loadLatest": "تحميل أحدث الإعدادات",
  "settings.documents.latestLoaded":
    "تم تحميل أحدث الإعدادات المحفوظة. تغييراتك باقية، والحقول المختلفة تعرض القيمة المحفوظة. راجعها ثم احفظ مرة أخرى.",
  "settings.documents.savedNotice":
    "تم حفظ إعدادات الفواتير وعروض الأسعار. تحتفظ المستندات الصادرة ببياناتها.",
  "settings.documents.savedToast": "تم حفظ إعدادات الفواتير وعروض الأسعار",
  "settings.documents.formLabel": "إعدادات الفواتير وعروض الأسعار",
  "settings.documents.currentlySaved": "المحفوظ حاليًا: {value}",
  "settings.documents.notSet": "غير محدد",
  "settings.documents.tabs.label": "الإعدادات أو المعاينة",
  "settings.documents.tabs.settings": "الإعدادات",
  "settings.documents.tabs.preview": "المعاينة",

  // Look
  "settings.documents.look.legend": "المظهر",
  "settings.documents.look.styleLabel": "النمط الافتراضي",
  "settings.documents.look.simple": "إيصال بسيط",
  "settings.documents.look.detailed": "فاتورة مفصلة",
  "settings.documents.look.paperLabel": "الورق الافتراضي",
  "settings.documents.look.layout": "التخطيط",
  "settings.documents.look.layout.classic": "كلاسيكي",
  "settings.documents.look.layout.split": "مقسوم",
  "settings.documents.look.layout.ledger": "دفتر",
  "settings.documents.look.accent": "اللون المميز",
  "settings.documents.look.accent.ink": "حبر",
  "settings.documents.look.accent.cyan": "سماوي",
  "settings.documents.look.accent.blue": "أزرق",
  "settings.documents.look.accent.green": "أخضر",
  "settings.documents.look.accent.rose": "وردي",
  "settings.documents.look.accent.saved": "اللون المحفوظ",
  "settings.documents.look.spacing": "المسافات",
  "settings.documents.look.spacing.roomy": "مريحة",
  "settings.documents.look.spacing.tight": "متقاربة",
  "settings.documents.look.show": "إظهار",
  "settings.documents.look.show_logo": "الشعار",
  "settings.documents.look.show_line_details": "تفاصيل البنود",
  "settings.documents.look.show_discount": "الخصم",
  "settings.documents.look.show_terms": "الشروط",
  "settings.documents.paper.a4": "A4",
  "settings.documents.paper.a5": "A5",
  "settings.documents.paper.thermal": "80 مم",

  // Quotes and invoices
  "settings.documents.quotes.legend": "عروض الأسعار",
  "settings.documents.quoteValidity.label": "مدة صلاحية عرض السعر (بالأيام)",
  "settings.documents.quoteValidity.help":
    "من 1 إلى {max} يومًا. الفارغ يعني 7 أيام.",
  "settings.documents.quoteTerms.label": "شروط عرض السعر الافتراضية",
  "settings.documents.invoices.legend": "الفواتير",
  "settings.documents.invoiceNotes.label":
    "ملاحظات الفاتورة الافتراضية (تظهر للعميل)",

  // Payment details and receipt
  "settings.documents.payment.title": "بيانات الدفع",
  "settings.documents.payment.label": "بيانات البنك والدفع",
  "settings.documents.payment.help": "كل منها في سطر.",
  "settings.documents.receipt.title": "الإيصال",
  "settings.documents.footer.label": "رسالة التذييل",
  "settings.documents.returnPolicy.label": "سياسة الإرجاع",
  "settings.documents.referenceNotes.label":
    "إظهار رقم طلب العميل والملاحظات في الإيصالات البسيطة",
  "settings.documents.referenceNotes.help": "الفواتير المفصلة تعرضها دائمًا.",

  // Document numbers
  "settings.documents.numbers.title": "أرقام المستندات",
  "settings.documents.numbers.invoiceLabel": "بداية رقم الفاتورة",
  "settings.documents.numbers.quoteLabel": "بداية رقم عرض السعر",
  "settings.documents.numbers.example": "مثال:",
  "settings.documents.numbers.existingKept": "لا تتغير الأرقام الحالية.",

  // Example preview (document-settings-preview)
  "settings.documents.preview.paneLabel": "مستندات للمثال",
  "settings.documents.preview.badge": "مثال",
  "settings.documents.preview.description":
    "تحتفظ المستندات الصادرة بالشكل الذي صدرت به.",
  "settings.documents.preview.kindLabel": "المستند",
  "settings.documents.preview.invoice": "فاتورة",
  "settings.documents.preview.quote": "عرض سعر",
  "settings.documents.preview.styleLabel": "النمط",
  "settings.documents.preview.simple": "بسيط",
  "settings.documents.preview.detailed": "مفصل",
  "settings.documents.preview.paperLabel": "الورق",
  "settings.documents.preview.quoteStyleReason": "لعروض الأسعار نمط واحد.",
  "settings.documents.preview.invoicePaperLabel": "فاتورة للمثال",
  "settings.documents.preview.quotePaperLabel": "عرض سعر للمثال",

  // Validation (document-settings-model)
  "settings.documents.field.invoiceNotes": "ملاحظات الفاتورة الافتراضية",
  "settings.documents.field.quoteTerms": "شروط عرض السعر الافتراضية",
  "settings.documents.field.paymentDetails": "بيانات الدفع",
  "settings.documents.field.footer": "رسالة التذييل",
  "settings.documents.field.returnPolicy": "سياسة الإرجاع",
  "settings.documents.error.textTooLong":
    "يجب ألا يتجاوز حقل «{label}» {limit} حرف.",
  "settings.documents.error.textControl":
    "يمكن أن يحتوي حقل «{label}» على فواصل أسطر وعلامات جدولة فقط، دون أحرف تحكم أخرى.",
  "settings.documents.error.validityWhole":
    "يجب أن تكون مدة صلاحية عرض السعر عددًا صحيحًا من الأيام.",
  "settings.documents.error.validityRange":
    "يجب أن تكون مدة صلاحية عرض السعر بين 1 و{max} يومًا.",
  "settings.documents.error.prefixLength": "استخدم {max} حرفًا كحد أقصى.",
  "settings.documents.error.prefixPattern":
    "استخدم الأحرف A–Z والأرقام وشرطات مفردة، على أن تبدأ وتنتهي بحرف أو رقم.",
}
