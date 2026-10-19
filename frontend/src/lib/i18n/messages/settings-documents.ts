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
