/**
 * The welcome and the screen tour. Most visits show neither, so their words
 * load with them (`OnboardingHost`), not with the first page.
 */
export const onboardingTourEn = {
  // Welcome
  "onboarding.welcome.title": "Welcome to Kawave, {name}",
  "onboarding.welcome.text":
    "Sales, stock and books for your shop in one place. Here is how it fits together.",
  "onboarding.welcome.first": "What to do first",
  "onboarding.welcome.first.owner":
    "Add your products, record the stock you have, then make a sale.",
  "onboarding.welcome.first.accountant":
    "Check the books are open, then record purchases and payments.",
  "onboarding.welcome.first.cashier": "Open the till, then sell from New sale.",
  "onboarding.sell.title": "Sell at the counter",
  "onboarding.sell.text":
    "Scan a barcode or type a name, check the lines, then take payment. The receipt, stock and books update together.",
  "onboarding.sell.do": "Open the till before you take cash.",
  "onboarding.sell.avoid":
    "Changing a finished sale. Start a return from its invoice instead.",
  "onboarding.stock.title": "Products first, then stock",
  "onboarding.stock.text":
    "Add each product once in Catalog. Stock arrives when you record a purchase or your starting stock.",
  "onboarding.stock.do":
    "Scan the barcode or IMEI when you add an item, so the till finds it.",
  "onboarding.stock.avoid":
    "Expecting a new product to have stock. Adding a product never adds stock.",
  "onboarding.books.title": "The books keep themselves",
  "onboarding.books.text":
    "Every sale, purchase and payment posts to the books as you save it, with the costs and what people owe.",
  "onboarding.books.do":
    "Keep the books open for today. Home warns you when they are not.",
  "onboarding.books.avoid":
    "Typing journal entries for sales or purchases. They post themselves.",
  "onboarding.find.title": "Find anything, start anything",
  "onboarding.find.text":
    "Press {shortcut} on any page to search records or start a task.",
  "onboarding.find.do": "Search before you add a customer or supplier.",
  "onboarding.find.avoid":
    "Adding the same person twice. One record can be a customer and a supplier.",
  "onboarding.takeTour": "Show me around",
  "onboarding.notNow": "Not now",

  // Screen tour
  "onboarding.tour": "Screen tour",
  "onboarding.tour.sections.title": "Every part of your shop",
  "onboarding.tour.sections.text":
    "Sales, Purchasing, Inventory and Money each have a section here. You see the pages your role can use.",
  "onboarding.tour.menu.text":
    "Open the menu to reach Sales, Purchasing, Inventory and Money. You see the pages your role can use.",
  "onboarding.tour.primary.title": "The next action",
  "onboarding.tour.primary.text":
    "The main button on each page starts its most common task. On Home it starts a sale, or opens the till first.",
  "onboarding.tour.search.title": "Search and actions",
  "onboarding.tour.search.text":
    "Find any record or start any task from here, or press {shortcut} on any page.",
  "onboarding.tour.setup.title": "Setup checklist",
  "onboarding.tour.setup.text":
    "Work down this list to get ready to sell. Each row opens its task and ticks itself when it is done.",
  "onboarding.tour.overview.title": "Today at a glance",
  "onboarding.tour.overview.text":
    "Today’s sales and what needs attention. It updates as you work.",
  "onboarding.tour.account.title": "You and Help",
  "onboarding.tour.account.text":
    "Your profile, picture and colours. Settings › Help has the guide, this tour and support.",

  // Shop setup › done (a shop started by signup)
  "onboarding.done.access": "How your shop opens",
  "onboarding.done.next": "Next steps",
  "onboarding.done.now": "Now",
  "onboarding.done.check.title": "Khanect checks your shop",
  "onboarding.done.check.text": "Every new shop is checked before it opens.",
  "onboarding.done.open.title": "Your shop opens",
  "onboarding.done.open.text":
    "Enter the access code you were given, or wait. The page opens Home by itself once your shop is approved.",
  "onboarding.done.products.title": "Add your products",
  "onboarding.done.products.text": "Names, prices and stock for what you sell.",
  "onboarding.done.staff.title": "Invite your staff",
  "onboarding.done.staff.text": "Each person gets their own sign-in.",
  "onboarding.done.sale.title": "Make your first sale",
  "onboarding.done.sale.text":
    "Home opens with a short welcome and a Setup checklist that walks you through it.",
} satisfies Record<string, string>

export const onboardingTourAr: Record<keyof typeof onboardingTourEn, string> = {
  "onboarding.welcome.title": "مرحبًا بك في Kawave، {name}",
  "onboarding.welcome.text":
    "المبيعات والمخزون والدفاتر لمتجرك في مكان واحد. إليك كيف يترابط كل شيء.",
  "onboarding.welcome.first": "ما تفعله أولًا",
  "onboarding.welcome.first.owner":
    "أضف منتجاتك، وسجّل المخزون الموجود لديك، ثم أتمم عملية بيع.",
  "onboarding.welcome.first.accountant":
    "تأكد أن الدفاتر مفتوحة، ثم سجّل المشتريات والمدفوعات.",
  "onboarding.welcome.first.cashier": "افتح الصندوق، ثم بِع من بيع جديد.",
  "onboarding.sell.title": "البيع عند الكاونتر",
  "onboarding.sell.text":
    "امسح الباركود أو اكتب الاسم، وراجع البنود، ثم استلم الدفع. يتحدث الإيصال والمخزون والدفاتر معًا.",
  "onboarding.sell.do": "افتح الصندوق قبل استلام النقد.",
  "onboarding.sell.avoid":
    "تعديل بيع مكتمل. ابدأ إرجاعًا من فاتورته بدلًا من ذلك.",
  "onboarding.stock.title": "المنتجات أولًا، ثم المخزون",
  "onboarding.stock.text":
    "أضف كل منتج مرة واحدة في الكتالوج. يصل المخزون عند تسجيل شراء أو مخزونك الافتتاحي.",
  "onboarding.stock.do":
    "امسح الباركود أو رقم IMEI عند إضافة صنف، ليجده الصندوق.",
  "onboarding.stock.avoid":
    "توقّع وجود مخزون لمنتج جديد. إضافة منتج لا تضيف مخزونًا أبدًا.",
  "onboarding.books.title": "الدفاتر تُسجَّل وحدها",
  "onboarding.books.text":
    "كل بيع وشراء ودفعة يُرحَّل إلى الدفاتر عند حفظه، مع التكاليف وما يدين به الآخرون.",
  "onboarding.books.do":
    "أبقِ الدفاتر مفتوحة لليوم. تنبّهك الرئيسية عندما لا تكون كذلك.",
  "onboarding.books.avoid":
    "كتابة قيود يومية للمبيعات أو المشتريات. فهي تُرحَّل وحدها.",
  "onboarding.find.title": "ابحث عن أي شيء، وابدأ أي مهمة",
  "onboarding.find.text":
    "اضغط {shortcut} في أي صفحة للبحث في السجلات أو بدء مهمة.",
  "onboarding.find.do": "ابحث قبل إضافة عميل أو مورّد.",
  "onboarding.find.avoid":
    "إضافة الشخص نفسه مرتين. يمكن لسجل واحد أن يكون عميلًا ومورّدًا.",
  "onboarding.takeTour": "عرّفني على الشاشة",
  "onboarding.notNow": "ليس الآن",

  "onboarding.tour": "جولة في الشاشة",
  "onboarding.tour.sections.title": "كل أقسام متجرك",
  "onboarding.tour.sections.text":
    "للمبيعات والمشتريات والمخزون والمال قسم لكلٍّ منها هنا. تظهر لك الصفحات التي يسمح بها دورك.",
  "onboarding.tour.menu.text":
    "افتح القائمة للوصول إلى المبيعات والمشتريات والمخزون والمال. تظهر لك الصفحات التي يسمح بها دورك.",
  "onboarding.tour.primary.title": "الإجراء التالي",
  "onboarding.tour.primary.text":
    "الزر الرئيسي في كل صفحة يبدأ مهمتها الأكثر شيوعًا. في الرئيسية يبدأ بيعًا، أو يفتح الصندوق أولًا.",
  "onboarding.tour.search.title": "البحث والإجراءات",
  "onboarding.tour.search.text":
    "ابحث عن أي سجل أو ابدأ أي مهمة من هنا، أو اضغط {shortcut} في أي صفحة.",
  "onboarding.tour.setup.title": "قائمة الإعداد",
  "onboarding.tour.setup.text":
    "اتبع هذه القائمة لتجهيز متجرك للبيع. كل صف يفتح مهمته ويُعلَّم وحده عند إنجازه.",
  "onboarding.tour.overview.title": "اليوم في لمحة",
  "onboarding.tour.overview.text":
    "مبيعات اليوم وما يحتاج إلى انتباهك. تتحدث أثناء عملك.",
  "onboarding.tour.account.title": "أنت والمساعدة",
  "onboarding.tour.account.text":
    "ملفك الشخصي وصورتك وألوانك. في الإعدادات › المساعدة تجد الدليل وهذه الجولة والدعم.",
  "onboarding.done.access": "كيف يُفتح متجرك",
  "onboarding.done.next": "الخطوات التالية",
  "onboarding.done.now": "الآن",
  "onboarding.done.check.title": "تراجع Khanect متجرك",
  "onboarding.done.check.text": "يُراجَع كل متجر جديد قبل فتحه.",
  "onboarding.done.open.title": "يُفتح متجرك",
  "onboarding.done.open.text":
    "أدخل رمز الوصول الذي حصلت عليه، أو انتظر. تفتح الصفحة الرئيسية تلقائيًا بعد الموافقة على متجرك.",
  "onboarding.done.products.title": "أضف منتجاتك",
  "onboarding.done.products.text": "أسماء وأسعار ومخزون ما تبيعه.",
  "onboarding.done.staff.title": "ادعُ موظفيك",
  "onboarding.done.staff.text": "لكل شخص تسجيل دخول خاص به.",
  "onboarding.done.sale.title": "أتمم أول عملية بيع",
  "onboarding.done.sale.text":
    "تفتح الصفحة الرئيسية بترحيب قصير وقائمة إعداد ترشدك خطوة بخطوة.",
}
