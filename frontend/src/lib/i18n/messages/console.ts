/** The product owner's Console: its pages, the approval dialog and labels. */
export const consoleEn = {
  // Frame and shared words
  "console.title": "Console",
  "console.backToApp": "Back to app",
  "console.opening": "Opening the Console",
  "console.allShops": "All shops",
  "console.approveShop": "Approve shop",
  "console.cancel": "Cancel",

  // Waiting page link
  "console.access.note": "Your Console stays open while this shop waits.",
  "console.access.open": "Open Console",

  // Console home
  "console.home.description":
    "Shops that use Kawave, and the ones waiting for you.",
  "console.home.loading": "Loading shops",
  "console.home.loadFailed": "We couldn’t load the shops",
  "console.home.refreshFailed": "We couldn’t refresh the shops",
  "console.home.unavailable": "The Console isn’t available",
  "console.home.unavailableNote":
    "This account no longer has the Console. Sign in with the product owner’s account to use it.",
  "console.home.waiting": "Waiting for approval",
  "console.home.waitingNoteOne":
    "{count} shop has finished setup and needs you.",
  "console.home.waitingNoteMany":
    "{count} shops have finished setup and need you.",
  "console.home.noneWaiting": "No shops are waiting.",
  "console.home.shopCountOne": "{count} shop",
  "console.home.shopCountMany": "{count} shops",
  "console.home.noShops": "No shops have signed up yet.",
  "console.home.review": "Review",
  "console.home.reviewShop": "Review {name}",
  "console.home.view": "View",
  "console.home.viewShop": "View {name}",
  "console.home.finishedSetup": "Finished setup {when}",
  "console.home.created": "Created {date}",
  "console.userCountOne": "{count} user",
  "console.userCountMany": "{count} users",
  "console.activeUsers": "{count} active",

  // Times
  "console.justNow": "just now",
  "console.onDate": "on {date}",
  "console.lastActive": "Last active {when}",
  "console.notOpenedYet": "Not opened yet",

  // Where a shop stands
  "console.badge.failed": "Failed",
  "console.badge.suspended": "Suspended",
  "console.badge.settingUp": "Still setting up",
  "console.badge.approved": "Approved",
  "console.badge.waiting": "Waiting",

  // Users of a shop
  "console.role.admin": "Owner",
  "console.role.accountant": "Accountant",
  "console.role.cashier": "Cashier",
  "console.member.active": "Active",
  "console.member.suspended": "Suspended",
  "console.member.revoked": "Removed",

  // Setup values
  "console.businessType.electronics": "Phones and electronics",
  "console.businessType.generalRetail": "General retail",
  "console.approvedVia.code": "Access code",
  "console.approvedVia.link": "Emailed link",
  "console.approvedVia.command": "Direct approval",
  "console.tax.notConfigured": "Not configured",

  // One shop
  "console.detail.loading": "Loading shop",
  "console.detail.notFound": "We couldn’t find that shop.",
  "console.detail.loadFailed": "We couldn’t load this shop",
  "console.detail.refreshFailed": "We couldn’t refresh this shop",
  "console.detail.approved":
    "{name} is approved. They can open their shop now.",
  "console.detail.alreadyApproved": "This shop was already approved.",
  "console.detail.shop": "Shop",
  "console.detail.owner": "Owner",
  "console.detail.users": "Users",
  "console.detail.usersActive": "{active} active of {total}",
  "console.detail.created": "Created",
  "console.detail.finishedSetup": "Finished setup",
  "console.detail.approvedFact": "Approved",
  "console.detail.yes": "Yes",
  "console.detail.notYet": "Not yet",
  "console.detail.lastActive": "Last active",
  "console.detail.setup": "Setup details",
  "console.detail.businessType": "Business type",
  "console.detail.currency": "Currency",
  "console.detail.taxStatus": "Tax status",
  "console.detail.address": "Address",
  "console.detail.phone": "Phone",
  "console.detail.email": "Email",
  "console.detail.notGiven": "Not given",
  "console.detail.setupMissing": "Setup details aren’t available yet.",
  "console.detail.noUsers": "No users yet.",
  "console.detail.joined": "Joined {date}",

  // Approve dialog
  "console.approve.title": "Approve {name}?",
  "console.approve.description":
    "{owner} can open their shop as soon as you approve it.",
  "console.approve.signedOut":
    "You were signed out. Sign in again to approve this shop.",
  "console.approve.failed": "We couldn’t approve this shop",
  "console.approve.approving": "Approving",
}

export const consoleAr: Record<keyof typeof consoleEn, string> = {
  // Frame and shared words
  "console.title": "وحدة التحكم",
  "console.backToApp": "العودة إلى التطبيق",
  "console.opening": "جارٍ فتح وحدة التحكم",
  "console.allShops": "كل المتاجر",
  "console.approveShop": "الموافقة على المتجر",
  "console.cancel": "إلغاء",

  // Waiting page link
  "console.access.note": "تبقى وحدة التحكم مفتوحة لك أثناء انتظار هذا المتجر.",
  "console.access.open": "فتح وحدة التحكم",

  // Console home
  "console.home.description":
    "المتاجر التي تستخدم Kawave، والمتاجر التي تنتظرك.",
  "console.home.loading": "جارٍ تحميل المتاجر",
  "console.home.loadFailed": "تعذّر تحميل المتاجر",
  "console.home.refreshFailed": "تعذّر تحديث المتاجر",
  "console.home.unavailable": "وحدة التحكم غير متاحة",
  "console.home.unavailableNote":
    "لم تعد وحدة التحكم متاحة لهذا الحساب. سجّل الدخول بحساب مالك المنتج لاستخدامها.",
  "console.home.waiting": "بانتظار الموافقة",
  "console.home.waitingNoteOne": "{count} متجر أكمل الإعداد وينتظر موافقتك.",
  "console.home.waitingNoteMany": "{count} متاجر أكملت الإعداد وتنتظر موافقتك.",
  "console.home.noneWaiting": "لا توجد متاجر بانتظار الموافقة.",
  "console.home.shopCountOne": "{count} متجر",
  "console.home.shopCountMany": "{count} متاجر",
  "console.home.noShops": "لم يسجّل أي متجر بعد.",
  "console.home.review": "مراجعة",
  "console.home.reviewShop": "مراجعة {name}",
  "console.home.view": "عرض",
  "console.home.viewShop": "عرض {name}",
  "console.home.finishedSetup": "أكمل الإعداد {when}",
  "console.home.created": "أُنشئ في {date}",
  "console.userCountOne": "{count} مستخدم",
  "console.userCountMany": "{count} مستخدمين",
  "console.activeUsers": "{count} نشط",

  // Times
  "console.justNow": "الآن",
  "console.onDate": "في {date}",
  "console.lastActive": "آخر نشاط {when}",
  "console.notOpenedYet": "لم يُفتح بعد",

  // Where a shop stands
  "console.badge.failed": "فشل",
  "console.badge.suspended": "موقوف",
  "console.badge.settingUp": "الإعداد جارٍ",
  "console.badge.approved": "تمت الموافقة",
  "console.badge.waiting": "بانتظار الموافقة",

  // Users of a shop
  "console.role.admin": "المالك",
  "console.role.accountant": "المحاسب",
  "console.role.cashier": "أمين الصندوق",
  "console.member.active": "نشط",
  "console.member.suspended": "موقوف",
  "console.member.revoked": "أُزيلت الصلاحية",

  // Setup values
  "console.businessType.electronics": "الهواتف والإلكترونيات",
  "console.businessType.generalRetail": "تجزئة عامة",
  "console.approvedVia.code": "رمز الوصول",
  "console.approvedVia.link": "رابط عبر البريد الإلكتروني",
  "console.approvedVia.command": "موافقة مباشرة",
  "console.tax.notConfigured": "غير مُعدّة",

  // One shop
  "console.detail.loading": "جارٍ تحميل المتجر",
  "console.detail.notFound": "تعذّر العثور على هذا المتجر.",
  "console.detail.loadFailed": "تعذّر تحميل هذا المتجر",
  "console.detail.refreshFailed": "تعذّر تحديث هذا المتجر",
  "console.detail.approved": "تمت الموافقة على {name}. يمكنهم فتح متجرهم الآن.",
  "console.detail.alreadyApproved": "تمت الموافقة على هذا المتجر من قبل.",
  "console.detail.shop": "المتجر",
  "console.detail.owner": "المالك",
  "console.detail.users": "المستخدمون",
  "console.detail.usersActive": "{active} نشط من {total}",
  "console.detail.created": "تاريخ الإنشاء",
  "console.detail.finishedSetup": "اكتمال الإعداد",
  "console.detail.approvedFact": "الموافقة",
  "console.detail.yes": "نعم",
  "console.detail.notYet": "ليس بعد",
  "console.detail.lastActive": "آخر نشاط",
  "console.detail.setup": "تفاصيل الإعداد",
  "console.detail.businessType": "نوع النشاط",
  "console.detail.currency": "العملة",
  "console.detail.taxStatus": "حالة الضريبة",
  "console.detail.address": "العنوان",
  "console.detail.phone": "الهاتف",
  "console.detail.email": "البريد الإلكتروني",
  "console.detail.notGiven": "غير مُدخل",
  "console.detail.setupMissing": "تفاصيل الإعداد غير متاحة بعد.",
  "console.detail.noUsers": "لا يوجد مستخدمون بعد.",
  "console.detail.joined": "انضم في {date}",

  // Approve dialog
  "console.approve.title": "الموافقة على {name}؟",
  "console.approve.description": "يمكن لـ {owner} فتح متجره فور موافقتك.",
  "console.approve.signedOut":
    "تم تسجيل خروجك. سجّل الدخول مرة أخرى للموافقة على هذا المتجر.",
  "console.approve.failed": "تعذّرت الموافقة على هذا المتجر",
  "console.approve.approving": "جارٍ الموافقة",
}
