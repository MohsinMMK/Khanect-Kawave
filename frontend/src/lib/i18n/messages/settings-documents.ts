/** Settings › Invoices & quotes. */
export const settingsDocumentsEn = {
  // Section frame and save flow
  "settings.documents.shopProfileLink": "Logo and shop details",
  "settings.documents.permission":
    "Only owners and accountants can change these settings.",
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
    "Invoices & quotes settings saved. Documents already issued keep their details.",
  "settings.documents.savedToast": "Invoices & quotes settings saved",
  "settings.documents.formLabel": "Invoice and quote settings",
  "settings.documents.currentlySaved": "Currently saved: {value}",
  "settings.documents.notSet": "Not set",
  "settings.documents.tabs.label": "Settings or preview",
  "settings.documents.tabs.settings": "Settings",
  "settings.documents.tabs.preview": "Preview",

  // Look
  "settings.documents.look.legend": "Look",
  "settings.documents.look.styleLabel": "Default style",
  "settings.documents.look.simple": "Simple receipt",
  "settings.documents.look.detailed": "Detailed invoice",
  "settings.documents.look.paperLabel": "Default paper",
  "settings.documents.look.layout": "Layout",
  "settings.documents.look.layout.classic": "Classic",
  "settings.documents.look.layout.split": "Split",
  "settings.documents.look.layout.ledger": "Ledger",
  "settings.documents.look.accent": "Accent",
  "settings.documents.look.accent.ink": "Ink",
  "settings.documents.look.accent.cyan": "Cyan",
  "settings.documents.look.accent.blue": "Blue",
  "settings.documents.look.accent.green": "Green",
  "settings.documents.look.accent.rose": "Rose",
  "settings.documents.look.accent.saved": "Saved colour",
  "settings.documents.look.spacing": "Spacing",
  "settings.documents.look.spacing.roomy": "Roomy",
  "settings.documents.look.spacing.tight": "Tight",
  "settings.documents.look.show": "Show",
  "settings.documents.look.show_logo": "Logo",
  "settings.documents.look.show_line_details": "Line details",
  "settings.documents.look.show_discount": "Discount",
  "settings.documents.look.show_terms": "Terms",
  "settings.documents.paper.a4": "A4",
  "settings.documents.paper.a5": "A5",
  "settings.documents.paper.thermal": "80 mm",

  // Quotes and invoices
  "settings.documents.quotes.legend": "Quotes",
  "settings.documents.quoteValidity.label": "Quote validity (days)",
  "settings.documents.quoteValidity.help": "1–{max} days. Blank means 7 days.",
  "settings.documents.quoteTerms.label": "Default quote terms",
  "settings.documents.invoices.legend": "Invoices",
  "settings.documents.invoiceNotes.label":
    "Default invoice notes (shown to customer)",

  // Payment details and receipt
  "settings.documents.payment.title": "Payment details",
  "settings.documents.payment.label": "Bank and payment details",
  "settings.documents.payment.help": "One per line.",
  "settings.documents.receipt.title": "Receipt",
  "settings.documents.footer.label": "Footer message",
  "settings.documents.returnPolicy.label": "Return policy",
  "settings.documents.referenceNotes.label":
    "Show customer order number and notes on simple receipts",
  "settings.documents.referenceNotes.help":
    "Detailed invoices always show them.",

  // Document numbers
  "settings.documents.numbers.title": "Document numbers",
  "settings.documents.numbers.invoiceLabel": "Invoice number start",
  "settings.documents.numbers.quoteLabel": "Quote number start",
  "settings.documents.numbers.example": "Example:",
  "settings.documents.numbers.existingKept": "Existing numbers don’t change.",

  // Example preview (document-settings-preview)
  "settings.documents.preview.paneLabel": "Example documents",
  "settings.documents.preview.badge": "Example",
  "settings.documents.preview.description":
    "Issued documents keep the look they were issued with.",
  "settings.documents.preview.kindLabel": "Document",
  "settings.documents.preview.invoice": "Invoice",
  "settings.documents.preview.quote": "Quote",
  "settings.documents.preview.styleLabel": "Style",
  "settings.documents.preview.simple": "Simple",
  "settings.documents.preview.detailed": "Detailed",
  "settings.documents.preview.paperLabel": "Paper",
  "settings.documents.preview.quoteStyleReason": "Quotes have one style.",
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
