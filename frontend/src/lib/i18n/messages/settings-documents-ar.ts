import type { settingsDocumentsEn } from "./settings-documents"

/** Settings › Invoices & quotes. */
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
