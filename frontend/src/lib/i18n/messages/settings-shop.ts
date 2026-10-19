/** Settings › Shop profile, Locations and Warranty. */
export const settingsShopEn = {
  // Shop profile page (legacy and managed shops)
  "settings.shop.description":
    "Your shop's logo, name and contact details. They print on every invoice, quote and receipt.",
  "settings.shop.ownerOnly":
    "Only the owner can change the shop profile. Your role can still view the saved details.",
  "settings.shop.ownerNeededTitle": "Owner access needed",
  "settings.shop.ownerNeededDescription":
    "Only an owner can change the shop profile.",
  "settings.shop.loading": "Loading shop profile",
  "settings.shop.unavailable": "Shop profile unavailable",
  "settings.shop.unavailableError": "Shop profile unavailable.",
  "settings.shop.otherShop":
    "These saved details belong to another shop. Check which shop you are signed in to.",
  "settings.shop.conflictTitle": "Shop profile changed elsewhere",
  "settings.shop.conflictRecovery":
    "Your changes are kept. Load the latest details, check them, then save again.",
  "settings.shop.uncertainOutcome":
    "We couldn't confirm this was saved. Try again — it won't be saved twice.",
  "settings.shop.loadLatest": "Load latest details",
  "settings.shop.reloadedNotice":
    "Latest saved details loaded. Your changes are kept; compare them before saving.",
  "settings.shop.currentlySaved": "Currently saved: {value}",
  "settings.shop.notProvided": "Not provided",
  "settings.shop.tryAgain": "Try again",
  "settings.shop.formLabel": "Shop profile",
  "settings.shop.identity.legend": "Logo and name",
  "settings.shop.savedToast": "Shop profile saved",
  "settings.shop.savedReceipt":
    "Shop profile saved. New invoices, quotes and receipts will show these details.",
  "settings.shop.notSaved": "Shop profile was not saved",
  "settings.shop.preview.fullLink": "See full invoice and quote preview",

  // Shop name card
  "settings.shop.name.title": "Shop name",
  "settings.shop.name.description":
    "Staff see it in the app; customers see it on documents.",
  "settings.shop.name.hint":
    "Up to 120 English letters or about 60 Arabic letters.",
  "settings.shop.name.required": "Shop name is required.",
  "settings.shop.name.tooLong":
    "Use a shorter name: up to 120 English letters or about 60 Arabic letters.",

  // Contact details card
  "settings.shop.contact.title": "Contact details",
  "settings.shop.contact.description":
    "How customers reach you. Each detail you fill in prints under the shop name.",
  "settings.shop.contact.address": "Address",
  "settings.shop.contact.phone": "Phone",
  "settings.shop.contact.email": "Email",
  "settings.shop.contact.hint":
    "All optional. Leave a field blank to keep it off documents.",
  "settings.shop.contact.emailInvalid":
    "Enter a valid email address or leave it blank.",

  // Logo card
  "settings.shop.logo.title": "Logo",
  "settings.shop.logo.description":
    "Appears on new invoices and quotes, their PDFs and the customer quote page. Invoices and quotes already saved or sent keep their original logo.",
  "settings.shop.logo.hint": "Saves as soon as you choose a file.",
  "settings.shop.logo.current": "Current logo",
  "settings.shop.logo.newPreview": "New logo preview",
  "settings.shop.logo.kilobytes": "{size} KB",
  "settings.shop.logo.pixels": "{width} × {height} px",
  "settings.shop.logo.notUploaded": "not uploaded yet",
  "settings.shop.logo.uploadingFile": "uploading",
  "settings.shop.logo.none": "No logo. Documents show the shop name only.",
  "settings.shop.logo.chooseImage": "Choose an image",
  "settings.shop.logo.replaceImage": "Replace with another image",
  "settings.shop.logo.fileHelp":
    "PNG, JPEG or WebP, up to 256 KB. SVG is not accepted. A wide logo on a transparent or white background prints best.",
  "settings.shop.logo.upload": "Upload logo",
  "settings.shop.logo.replace": "Replace logo",
  "settings.shop.logo.uploading": "Uploading…",
  "settings.shop.logo.cancel": "Cancel",
  "settings.shop.logo.remove": "Remove logo",
  "settings.shop.logo.removeTitle": "Remove the logo?",
  "settings.shop.logo.removeDescription":
    "New invoices, quotes, their PDFs and the customer quote page will show the shop name without a logo. Invoices and quotes already saved or sent keep their logo.",
  "settings.shop.logo.keep": "Keep logo",
  "settings.shop.logo.notChanged": "The logo was not changed",
  "settings.shop.logo.uploaded": "Logo uploaded",
  "settings.shop.logo.replaced": "Logo replaced",
  "settings.shop.logo.removed": "Logo removed",
  "settings.shop.logo.errorType":
    "Choose a PNG, JPEG or WebP image. SVG and other formats are not accepted.",
  "settings.shop.logo.errorSize":
    "The logo must be 256 KB or smaller (this file is {size} KB).",
  "settings.shop.logo.errorEmpty": "The chosen file is empty.",

  // Document preview card
  "settings.shop.preview.title": "How it looks on documents",
  "settings.shop.preview.description":
    "New invoices, quotes and receipts use these details. Ones already issued keep theirs.",

  // LocationsSection
  "settings.locations.typeMain": "Main location",
  "settings.locations.typeTransit": "Stock on the way",
  "settings.locations.typeStock": "Stock location",
  "settings.locations.codeInvalid": "Use 2 to 24 letters, numbers, or hyphens.",
  "settings.locations.nameRequired": "Location name is required.",
  "settings.locations.nameTooLong":
    "Location name must be 120 characters or fewer.",
  "settings.locations.description": "The places where you keep stock.",
  "settings.locations.add": "Add location",
  "settings.locations.addShort": "Add",
  "settings.locations.byLocationTitle": "Stock by location",
  "settings.locations.byLocationDescription":
    "Move stock between active locations. Stock on the way is counted separately until it arrives or is sent back.",
  "settings.locations.viewOnly":
    "Cashiers can view locations. Owners and accountants can create or manage them.",
  "settings.locations.notChanged": "Location was not changed",
  "settings.locations.unavailable": "Locations are unavailable",
  "settings.locations.caption": "Stock locations",
  "settings.locations.emptyTitle": "No locations available",
  "settings.locations.emptyDescription":
    "Try again before you move or count stock.",
  "settings.locations.mainUpdated": "Main location updated",
  "settings.locations.makeMain": "Make main location",
  "settings.locations.deactivated": "Location deactivated",
  "settings.locations.activated": "Location activated",
  "settings.locations.deactivate": "Deactivate",
  "settings.locations.activate": "Activate",
  "settings.locations.mainReason":
    "Make another location main before you deactivate this one.",
  "settings.locations.review": "Review location",
  "settings.locations.addedTitle": "Location added",
  "settings.locations.listUpToDate": "The location list is up to date.",
  "settings.locations.step": "Step {step} of 2",
  "settings.locations.cancel": "Cancel",
  "settings.locations.back": "Back",
  "settings.locations.added": "Location added.",
  "settings.locations.done": "Done",
  "settings.locations.edit": "Edit",
  "settings.locations.editLabel": "Edit {name}",
  "settings.locations.nameLabel": "Location name",
  "settings.locations.codeLabel": "Location code",
  "settings.locations.codeHelp":
    "A short code of 2–24 characters, such as DOHA-2.",
  "settings.locations.confirmEmpty": "Confirm the empty location",
  "settings.locations.rowName": "Name",
  "settings.locations.rowCode": "Code",
  "settings.locations.rowStock": "Stock",
  "settings.locations.new": "New",
  "settings.locations.noStock": "No stock",
  "settings.locations.emptyStock": "Empty stock location",
  "settings.locations.notAdded": "Location was not added",
  "settings.locations.readyForTransfers":
    "This location is ready to use for stock transfers.",

  // WarrantySection
  "settings.warranty.termsTooLong":
    "Warranty terms must be 4,000 characters or fewer.",
  "settings.warranty.durationWhole":
    "Warranty duration must be a whole number of days.",
  "settings.warranty.durationRange":
    "Warranty duration must be between 0 and {max}.",
  "settings.warranty.savedToast": "Warranty terms saved",
  "settings.warranty.description":
    "Default warranty terms for new sales. Warranties already sold keep their original terms.",
  "settings.warranty.daysLabel": "Default duration in days",
  "settings.warranty.daysHelp":
    "Leave blank for no fixed duration. Use a whole number from 0 to 2,147,483,647.",
  "settings.warranty.termsLabel": "Default terms",
  "settings.warranty.termsCount":
    "{count} of 4,000 characters. Not legal guidance.",
  "settings.warranty.savedReceipt":
    "Warranty terms saved. New sales will use these default terms.",
  "settings.warranty.save": "Save terms",
  "settings.warranty.policiesBefore":
    "Warranty terms for individual products live under",
  "settings.warranty.policiesLink": "Manage warranty terms",
  "settings.warranty.policiesAfter":
    ". This page keeps the default terms used for new sales.",
  "settings.warranty.ownerOnly":
    "Only the owner can change these shop defaults. You can manage warranty terms.",
} satisfies Record<string, string>
