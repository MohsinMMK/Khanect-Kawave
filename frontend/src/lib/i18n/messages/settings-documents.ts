/** Settings › Invoices & quotes. */
export const settingsDocumentsEn = {
  // Section frame and save flow
  "settings.documents.description":
    "Look, defaults, payment details, receipt text and numbering for new invoices and quotes.",
  "settings.documents.shopProfileBefore":
    "Logo, name and contact details come from",
  "settings.documents.shopProfileLink": "Shop profile",
  "settings.documents.shopProfileAfter": ".",
  "settings.documents.permission":
    "Only the owner or an accountant can change invoice and quote settings. Your role can still view the saved values.",
  "settings.documents.loadFailedTitle": "Could not load invoice settings",
  "settings.documents.loadFailedDescription":
    "The settings did not load completely, so they cannot be saved safely. Reload Settings and try again.",
  "settings.documents.conflictRecovery":
    "Someone saved these settings after you opened them. Your changes are kept: load the latest settings, compare, then save again.",
  "settings.documents.notSavedTitle":
    "Invoices & quotes settings were not saved",
  "settings.documents.uncertain":
    "We couldn't confirm the save. Save again: if it was already saved, you'll be asked to load the latest settings.",
  "settings.documents.loadLatest": "Load latest settings",
  "settings.documents.latestLoaded":
    "Latest saved settings loaded. Your changes are kept; fields that differ show the saved value. Check them, then save again.",
  "settings.documents.savedNotice":
    "Invoices & quotes settings saved. New invoices and quotes use them; invoices and quotes already saved or sent keep their old details.",
  "settings.documents.savedToast": "Invoices & quotes settings saved",
  "settings.documents.formLabel": "Invoice and quote settings",
  "settings.documents.characterCount": "{count} of {limit} characters.",
  "settings.documents.currentlySaved": "Currently saved: {value}",
  "settings.documents.notSet": "Not set",
  "settings.documents.tabs.label": "Settings or preview",
  "settings.documents.tabs.settings": "Settings",
  "settings.documents.tabs.preview": "Preview",

  // Look
  "settings.documents.look.legend": "Look",
  "settings.documents.look.description":
    "Defaults for Print / PDF. Staff can still choose another style or paper for each document, and their browser may remember it.",
  "settings.documents.look.styleLabel": "Default style",
  "settings.documents.look.styleHelp":
    "Simple receipts leave out contact details, payment terms and notes. Detailed invoices show everything recorded.",
  "settings.documents.look.simple": "Simple receipt",
  "settings.documents.look.detailed": "Detailed invoice",
  "settings.documents.look.paperLabel": "Default paper",
  "settings.documents.look.paperHelp":
    "A4 or A5 sheets, or an 80 mm receipt roll.",
  "settings.documents.paper.a4": "A4",
  "settings.documents.paper.a5": "A5",
  "settings.documents.paper.thermal": "80 mm",

  // Quotes and invoices
  "settings.documents.quotes.legend": "Quotes",
  "settings.documents.quoteValidity.label": "Quote validity (days)",
  "settings.documents.quoteValidity.help":
    "“Valid until” is filled in to the end of that Qatar day when a quote is sent. 1 to {max}; leave blank to keep the seven-day default.",
  "settings.documents.quoteTerms.label": "Default quote terms",
  "settings.documents.quoteTerms.help":
    "Fills in the terms when a quote is sent.",
  "settings.documents.invoices.legend": "Invoices",
  "settings.documents.invoiceNotes.label":
    "Default invoice notes (shown to customer)",
  "settings.documents.invoiceNotes.help":
    "Fills in the notes shown to the customer on a new invoice.",

  // Payment details and receipt
  "settings.documents.payment.title": "Payment details",
  "settings.documents.payment.label": "Bank and payment details",
  "settings.documents.payment.help":
    "One per line. Printed on each invoice and quote; ones already saved or sent keep their original text.",
  "settings.documents.receipt.title": "Receipt",
  "settings.documents.receipt.description":
    "Printed at the end of invoices, receipts and quotes.",
  "settings.documents.footer.label": "Footer message",
  "settings.documents.footer.help":
    "A short closing line, for example a thank-you.",
  "settings.documents.returnPolicy.label": "Return policy",
  "settings.documents.returnPolicy.help":
    "Printed on invoices, receipts and quotes. Not legal guidance.",
  "settings.documents.referenceNotes.label":
    "Show customer order number and notes on simple receipts",
  "settings.documents.referenceNotes.help":
    "The Simple receipt then also prints the customer reference and notes. Detailed invoices always show them.",

  // Document numbers
  "settings.documents.numbers.title": "Document numbers",
  "settings.documents.numbers.description":
    "Applies to new invoices and quotes only. Existing numbers never change, and returns, credit notes and other documents keep their usual numbers.",
  "settings.documents.numbers.invoiceLabel": "Invoice number start",
  "settings.documents.numbers.quoteLabel": "Quote number start",
  "settings.documents.numbers.invoiceExample": "New invoices look like",
  "settings.documents.numbers.quoteExample": "New quotes look like",
  "settings.documents.numbers.exampleNote":
    "(example; the sequence continues from the last number).",
  "settings.documents.numbers.blankKeeps": "Blank keeps the standard prefix.",

  // Example preview (document-settings-preview)
  "settings.documents.preview.paneLabel": "Example documents",
  "settings.documents.preview.badge": "Example",
  "settings.documents.preview.description":
    "Shows how new invoices and quotes will look. Issued documents keep the look they were issued with.",
  "settings.documents.preview.kindLabel": "Document",
  "settings.documents.preview.invoice": "Invoice",
  "settings.documents.preview.quote": "Quote",
  "settings.documents.preview.styleLabel": "Style",
  "settings.documents.preview.simple": "Simple",
  "settings.documents.preview.detailed": "Detailed",
  "settings.documents.preview.paperLabel": "Paper",
  "settings.documents.preview.quoteStyleReason":
    "Quotes have one style; Simple and Detailed apply to invoices.",
  "settings.documents.preview.invoicePaperLabel": "Example invoice",
  "settings.documents.preview.quotePaperLabel": "Example quote",

  // Validation (document-settings-model)
  "settings.documents.field.invoiceNotes": "Default invoice notes",
  "settings.documents.field.quoteTerms": "Default quote terms",
  "settings.documents.field.paymentDetails": "Payment details",
  "settings.documents.field.footer": "Footer message",
  "settings.documents.field.returnPolicy": "Return policy",
  "settings.documents.error.textTooLong":
    "{label} must be {limit} characters or fewer.",
  "settings.documents.error.textControl":
    "{label} can contain line breaks and tabs but no other control characters.",
  "settings.documents.error.validityWhole":
    "Quote validity must be a whole number of days.",
  "settings.documents.error.validityRange":
    "Quote validity must be between 1 and {max} days.",
  "settings.documents.error.prefixLength": "Use at most {max} characters.",
  "settings.documents.error.prefixPattern":
    "Use letters A–Z, digits and single hyphens, starting and ending with a letter or digit.",
} satisfies Record<string, string>

export const settingsDocumentsAr: Record<
  keyof typeof settingsDocumentsEn,
  string
> = {
  // Section frame and save flow
  "settings.documents.description":
    "المظهر والقيم الافتراضية وبيانات الدفع ونص الإيصال والترقيم للفواتير وعروض الأسعار الجديدة.",
  "settings.documents.shopProfileBefore": "يأتي الشعار والاسم وبيانات الاتصال من",
  "settings.documents.shopProfileLink": "ملف المتجر",
  "settings.documents.shopProfileAfter": ".",
  "settings.documents.permission":
    "يمكن للمالك أو المحاسب فقط تغيير إعدادات الفواتير وعروض الأسعار. ما زال بإمكان دورك عرض القيم المحفوظة.",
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
    "تم حفظ إعدادات الفواتير وعروض الأسعار. تستخدمها الفواتير وعروض الأسعار الجديدة، أما المحفوظة أو المرسلة سابقًا فتحتفظ ببياناتها القديمة.",
  "settings.documents.savedToast": "تم حفظ إعدادات الفواتير وعروض الأسعار",
  "settings.documents.formLabel": "إعدادات الفواتير وعروض الأسعار",
  "settings.documents.characterCount": "{count} من {limit} حرف.",
  "settings.documents.currentlySaved": "المحفوظ حاليًا: {value}",
  "settings.documents.notSet": "غير محدد",
  "settings.documents.tabs.label": "الإعدادات أو المعاينة",
  "settings.documents.tabs.settings": "الإعدادات",
  "settings.documents.tabs.preview": "المعاينة",

  // Look
  "settings.documents.look.legend": "المظهر",
  "settings.documents.look.description":
    "القيم الافتراضية للطباعة / PDF. يمكن للموظفين اختيار نمط أو ورق آخر لكل مستند، وقد يتذكره متصفحهم.",
  "settings.documents.look.styleLabel": "النمط الافتراضي",
  "settings.documents.look.styleHelp":
    "يُغفل الإيصال البسيط بيانات الاتصال وشروط الدفع والملاحظات. أما الفاتورة المفصلة فتعرض كل ما سُجّل.",
  "settings.documents.look.simple": "إيصال بسيط",
  "settings.documents.look.detailed": "فاتورة مفصلة",
  "settings.documents.look.paperLabel": "الورق الافتراضي",
  "settings.documents.look.paperHelp":
    "ورق A4 أو A5، أو لفافة إيصالات بعرض 80 مم.",
  "settings.documents.paper.a4": "A4",
  "settings.documents.paper.a5": "A5",
  "settings.documents.paper.thermal": "80 مم",

  // Quotes and invoices
  "settings.documents.quotes.legend": "عروض الأسعار",
  "settings.documents.quoteValidity.label": "مدة صلاحية عرض السعر (بالأيام)",
  "settings.documents.quoteValidity.help":
    "يُعبّأ حقل «صالح حتى» إلى نهاية ذلك اليوم بتوقيت قطر عند إرسال عرض السعر. من 1 إلى {max}، واتركه فارغًا للإبقاء على المدة الافتراضية البالغة سبعة أيام.",
  "settings.documents.quoteTerms.label": "شروط عرض السعر الافتراضية",
  "settings.documents.quoteTerms.help": "تُعبّئ الشروط عند إرسال عرض السعر.",
  "settings.documents.invoices.legend": "الفواتير",
  "settings.documents.invoiceNotes.label":
    "ملاحظات الفاتورة الافتراضية (تظهر للعميل)",
  "settings.documents.invoiceNotes.help":
    "تُعبّئ الملاحظات التي تظهر للعميل في الفاتورة الجديدة.",

  // Payment details and receipt
  "settings.documents.payment.title": "بيانات الدفع",
  "settings.documents.payment.label": "بيانات البنك والدفع",
  "settings.documents.payment.help":
    "كل منها في سطر. تُطبع على كل فاتورة وعرض سعر، وتحتفظ المحفوظة أو المرسلة سابقًا بنصها الأصلي.",
  "settings.documents.receipt.title": "الإيصال",
  "settings.documents.receipt.description":
    "تُطبع في نهاية الفواتير والإيصالات وعروض الأسعار.",
  "settings.documents.footer.label": "رسالة التذييل",
  "settings.documents.footer.help": "سطر ختامي قصير، مثل عبارة شكر.",
  "settings.documents.returnPolicy.label": "سياسة الإرجاع",
  "settings.documents.returnPolicy.help":
    "تُطبع على الفواتير والإيصالات وعروض الأسعار. ليست استشارة قانونية.",
  "settings.documents.referenceNotes.label":
    "إظهار رقم طلب العميل والملاحظات في الإيصالات البسيطة",
  "settings.documents.referenceNotes.help":
    "يطبع الإيصال البسيط عندها مرجع العميل والملاحظات أيضًا. الفواتير المفصلة تعرضها دائمًا.",

  // Document numbers
  "settings.documents.numbers.title": "أرقام المستندات",
  "settings.documents.numbers.description":
    "ينطبق على الفواتير وعروض الأسعار الجديدة فقط. لا تتغير الأرقام الحالية أبدًا، وتحتفظ المرتجعات والإشعارات الدائنة والمستندات الأخرى بأرقامها المعتادة.",
  "settings.documents.numbers.invoiceLabel": "بداية رقم الفاتورة",
  "settings.documents.numbers.quoteLabel": "بداية رقم عرض السعر",
  "settings.documents.numbers.invoiceExample": "ستظهر الفواتير الجديدة هكذا:",
  "settings.documents.numbers.quoteExample": "ستظهر عروض الأسعار الجديدة هكذا:",
  "settings.documents.numbers.exampleNote":
    "(مثال، ويستمر التسلسل من آخر رقم).",
  "settings.documents.numbers.blankKeeps":
    "تركه فارغًا يُبقي على البادئة القياسية.",

  // Example preview (document-settings-preview)
  "settings.documents.preview.paneLabel": "مستندات للمثال",
  "settings.documents.preview.badge": "مثال",
  "settings.documents.preview.description":
    "يعرض شكل الفواتير وعروض الأسعار الجديدة. تحتفظ المستندات الصادرة بالشكل الذي صدرت به.",
  "settings.documents.preview.kindLabel": "المستند",
  "settings.documents.preview.invoice": "فاتورة",
  "settings.documents.preview.quote": "عرض سعر",
  "settings.documents.preview.styleLabel": "النمط",
  "settings.documents.preview.simple": "بسيط",
  "settings.documents.preview.detailed": "مفصل",
  "settings.documents.preview.paperLabel": "الورق",
  "settings.documents.preview.quoteStyleReason":
    "لعروض الأسعار نمط واحد؛ ينطبق البسيط والمفصل على الفواتير.",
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
