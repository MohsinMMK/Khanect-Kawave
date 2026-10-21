/** Settings › Appearance, Printer and scanner, About & checks, Setup checklist, Features and shared Settings chrome. */
export const settingsDeviceEn = {
  // Shared Settings chrome
  "settings.chrome.viewOnly": "View only",
  "settings.chrome.setting": "Setting",
  "settings.chrome.saved": "Saved",
  "settings.chrome.proposed": "Proposed",

  // Appearance
  "settings.appearance.resetDefaults": "Reset defaults",
  "settings.appearance.storageUnavailable": "Device storage is unavailable",
  "settings.appearance.storageUnavailableHelp":
    "Changes apply now but are lost when you close the page.",
  "settings.appearance.theme": "Theme",
  "settings.appearance.themeHelp":
    "System follows this device’s light or dark setting.",
  "settings.appearance.theme.light": "Light",
  "settings.appearance.theme.dark": "Dark",
  "settings.appearance.theme.system": "System",
  "settings.appearance.density": "Compact lists and tables",
  "settings.appearance.densityHelp": "Fit more rows on screen.",
  "settings.appearance.textSize": "Larger text",
  "settings.appearance.textSizeHelp":
    "Bigger interface text; layouts still fit the screen.",
  "settings.appearance.motion": "Reduce motion",
  "settings.appearance.motionHelp":
    "Turns off animations. When off, your device decides.",
  "settings.appearance.sidebar": "Start with sidebar collapsed",
  "settings.appearance.sidebarHelp":
    "On a computer, the sidebar opens showing icons only.",

  // Printer and scanner
  "settings.devices.howToConnect": "How to connect",
  "settings.devices.phoneOrTablet": "Phone or tablet",
  "settings.devices.computer": "Computer",
  "settings.devices.scannerPhone1":
    "Scan the Bluetooth keyboard (HID) code in the scanner's manual.",
  "settings.devices.scannerPhone2":
    "Pair the scanner in this phone's Bluetooth settings.",
  "settings.devices.scannerComputer1":
    "Plug in the USB cable or receiver, or pair by Bluetooth.",
  "settings.devices.scannerComputer2":
    "Keep the scanner in keyboard (HID) mode, its usual setting.",
  "settings.devices.scannerTry": "Scan a saved barcode into Test scan.",
  "settings.devices.endingKey": "Ending key",
  "settings.devices.endingKeyHelp":
    "Most scanners press {key} after each scan.",
  "settings.devices.testScan": "Test scan",
  "settings.devices.testScanHelp": "Scan a barcode saved in Catalog.",
  "settings.devices.testScanner": "Test scanner",
  "settings.devices.checking": "Checking barcode",
  "settings.devices.sampleRequired": "Scan or type a barcode first.",
  "settings.devices.found": "Found: {name} · Item code {code}",
  "settings.devices.notFound":
    "Barcode not found. Check the barcode and the ending key.",
  "settings.devices.cameraGroup": "Camera",
  "settings.devices.cameraScan": "Camera scan",
  "settings.devices.cameraHelp": "Allow the camera when the browser asks.",
  "settings.devices.testCamera": "Test camera",
  "settings.devices.cameraDescription": "Hold a barcode inside the frame.",
  "settings.devices.cameraRead": "Camera read: {code}",
  "settings.devices.receiptGroup": "Receipt and document printer",
  "settings.devices.paper": "Paper on this device",
  "settings.devices.paperHelp": "Print / PDF opens with this paper.",
  "settings.devices.paperNotKept": "This browser can't keep this choice.",
  "settings.devices.paper.thermal": "80 mm receipt",
  "settings.devices.paper.a4": "A4",
  "settings.devices.paper.a5": "A5",
  "settings.devices.testPage": "Test page",
  "settings.devices.testPageHelp":
    "Check that both edges print and nothing is cut off.",
  "settings.devices.printTestPage": "Print test page",
  "settings.devices.iphone": "iPhone or iPad",
  "settings.devices.android": "Android phone or tablet",
  "settings.devices.desktop": "Windows or Mac",
  "settings.devices.printerIphone1":
    "Use an AirPrint printer on the same Wi-Fi.",
  "settings.devices.printerIphone2":
    "Bluetooth-only receipt printers can't print from iPhone or iPad.",
  "settings.devices.printerAndroid1":
    "Install the printer maker's print app, or Mopria.",
  "settings.devices.printerAndroid2":
    "Turn it on under Printing in Android settings.",
  "settings.devices.printerDesktop1":
    "Install the printer's driver and add the printer.",
  "settings.devices.printerDesktop2":
    "For receipts, choose 80 mm paper and no margins.",
  "settings.devices.printerDesktop3":
    "Turn off headers and footers, then print the test page.",
  "settings.devices.printerTry":
    "Choose Print test page, then pick the printer.",
  "settings.devices.testPage.title": "Test page",
  "settings.devices.testPage.paper": "Paper: {paper}",
  "settings.devices.testPage.edges": "Both ends of the box above should print.",
  "settings.devices.testPage.ready":
    "If this page is clear, the printer is ready.",
  "settings.devices.step1": "In Catalog, print one label at 100% size.",
  "settings.devices.step2":
    "Measure it. If the size is off, change the printer's paper size.",
  "settings.devices.step3": "Scan the label into Test scan above.",
  "settings.devices.openCatalog": "Open Catalog",

  // About & checks
  "settings.system.tax": "Tax",
  "settings.system.taxApplied": "Applied",
  "settings.system.taxNotApplied": "Not applied",
  "settings.system.taxAppliedHelp": "Sales currently use the tax setting.",
  "settings.system.taxConfiguredHelp":
    "Tax is set up, but sales are saved without tax.",
  "settings.system.taxNotSetUpHelp":
    "Tax is not set up. Sales are saved without tax.",
  "settings.system.viewDetails": "View details",
  "settings.system.certified": "This tax setup is marked as certified.",
  "settings.system.notCertificate": "This is not a tax certificate.",
  "settings.system.notLegalAdvice": "It is not legal advice.",
  "settings.system.checkAdviser": "Check the tax rules with your adviser.",
  "settings.system.costMethod": "Stock cost method",
  "settings.system.averageCost": "Average cost",
  "settings.system.averageCostHelp":
    "Average price paid for accessories at each location.",
  "settings.system.checks": "Technical checks",
  "settings.system.openChecks": "Open technical checks",

  // Setup checklist
  "settings.readiness.loadError": "The setup checklist could not be loaded",
  "settings.readiness.needsReview": "Some setup steps need your review",
  "settings.readiness.notFinished": "Some setup steps are not finished",
  "settings.readiness.steps": "Setup steps",
  "settings.readiness.step": "Step {number}",
  "settings.readiness.status.done": "Done",
  "settings.readiness.status.notDone": "Not done",
  "settings.readiness.status.review": "Needs your review",
  "settings.readiness.status.optionalDone": "Optional — done",
  "settings.readiness.status.optionalNotDone": "Optional — not done",
  "settings.readiness.progress":
    "{done} of {required} required steps are done.",
  "settings.readiness.progressWithExtras":
    "{progress} The list also has {extras}.",
  "settings.readiness.optionalStep": "{count} optional step",
  "settings.readiness.optionalSteps": "{count} optional steps",
  "settings.readiness.ownerCheck": "{count} check only you can do",
  "settings.readiness.ownerChecks": "{count} checks only you can do",
  "settings.readiness.extrasJoin": "{first} and {second}",

  // Features
  "settings.capabilities.shopType": "Shop type",
  "settings.capabilities.profile.electronics": "Electronics",
  "settings.capabilities.profile.generalRetail": "General retail",
  "settings.capabilities.profile.electronicsHelp":
    "Phones and devices with IMEI or serial numbers.",
  "settings.capabilities.profile.generalRetailHelp":
    "Items counted by quantity.",
  "settings.capabilities.shopTypeHelp":
    "Choosing a type turns on its suggested features.",
  "settings.capabilities.features": "Features",
  "settings.capabilities.deviceIdentity": "Track phones by IMEI",
  "settings.capabilities.deviceIdentityHelp":
    "Ask for an IMEI or serial number on each phone.",
  "settings.capabilities.tradeIns": "Trade-ins",
  "settings.capabilities.tradeInsHelp": "Let customers trade in old phones.",
  "settings.capabilities.warranties": "Warranties",
  "settings.capabilities.warrantiesHelp":
    "Track warranties and claims on sold devices.",
  "settings.capabilities.services": "Services",
  "settings.capabilities.servicesHelp": "Sell services that use no stock.",
  "settings.capabilities.delivery": "Delivery",
  "settings.capabilities.deliveryHelp": "Track deliveries your staff make.",
  "settings.capabilities.electronicsNeedsIdentity":
    "Electronics shops need Track phones by IMEI.",
  "settings.capabilities.needsIdentity":
    "Trade-ins and warranties need Track phones by IMEI.",
  "settings.capabilities.savedToast": "Features saved",
  "settings.capabilities.savedReceipt":
    "Features saved. Your shop type and features are updated.",
  "settings.capabilities.save": "Save features",
  "settings.capabilities.note": "Changes don't alter saved documents or stock.",
  "settings.capabilities.ownerOnly": "Only the owner can change features.",

  // Settings rows (12 Oct 2026): group names and save-bar errors for the
  // pages in this catalog, Warranty and Locations included.
  "settings.appearance.group": "Display",
  "settings.devices.scannerGroup": "Barcode scanner",
  "settings.devices.printerGroup": "Label printer",
  "settings.system.aboutGroup": "About this shop",
  "settings.capabilities.notSavedReason": "Features were not saved. {reason}",
  "settings.warranty.defaultsGroup": "Shop default",
  "settings.warranty.notSavedReason": "Warranty terms were not saved. {reason}",
} satisfies Record<string, string>
