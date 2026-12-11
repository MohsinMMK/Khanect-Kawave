/** Per-person permissions (`lib/permissions.ts`): group names, labels, help. */
export const permissionsEn = {
  "permissions.group.sales": "Sales",
  "permissions.group.payments": "Payments",
  "permissions.group.stock": "Purchases and stock",
  "permissions.group.contacts": "Customers and suppliers",
  "permissions.group.tables": "Tables",

  "permissions.sales_document_issue.label": "Complete sales and run the till",
  "permissions.sales_document_issue.description":
    "Take payment for a sale, issue invoices, and open and close the till.",
  "permissions.kitchen_update.label": "Update kitchen tickets",
  "permissions.kitchen_update.description":
    "Mark kitchen tickets ready and served.",
  "permissions.rooms_update.label": "Update room cleaning",
  "permissions.rooms_update.description":
    "Mark rooms clean, dirty or out of use.",
  "permissions.price_override.label": "Change item prices on a sale",
  "permissions.price_override.description":
    "Type a different price for an item while selling.",
  "permissions.backdate.label": "Record sales and payments on an earlier date",
  "permissions.backdate.description":
    "Choose a date before today when saving a sale or a payment.",
  "permissions.sale_return.label": "Take returns and refund customers",
  "permissions.sale_return.description":
    "Take items back and give the customer their money back or a credit.",
  "permissions.customer_payment_record.label":
    "Record customer payments and deposits",
  "permissions.customer_payment_record.description":
    "Take payments and deposits from customers against what they owe.",
  "permissions.delivery_request.label":
    "Email documents, send reminders and share links",
  "permissions.delivery_request.description":
    "Email invoices and quotes, send payment reminders and share customer links.",
  "permissions.correction_issue.label": "Issue credit notes",
  "permissions.correction_issue.description":
    "Give a customer a credit note that lowers what they owe.",
  "permissions.document_reverse.label": "Cancel saved documents",
  "permissions.document_reverse.description":
    "Cancel a saved invoice or other document. The books keep both entries.",
  "permissions.purchase_record.label": "Record purchases and supplier returns",
  "permissions.purchase_record.description":
    "Record goods bought from suppliers and goods sent back to them.",
  "permissions.supplier_payment_record.label":
    "Pay suppliers and record expenses",
  "permissions.supplier_payment_record.description":
    "Record money paid to suppliers and the shop's expenses.",
  "permissions.catalog_write.label": "Add and edit items and prices",
  "permissions.catalog_write.description":
    "Add items and change their details and selling prices.",
  "permissions.stock_manage.label": "Count stock and move it between locations",
  "permissions.stock_manage.description":
    "Run stock counts and transfer stock from one location to another.",
  "permissions.party_write.label": "Add and edit customers and suppliers",
  "permissions.party_write.description":
    "Add customers and suppliers and change their details.",
  "permissions.schema_manage.label": "Change table fields and shared views",
  "permissions.schema_manage.description":
    "Add, rename and remove fields, change their type, and save views for everyone.",
} satisfies Record<string, string>

export const permissionsAr: Record<keyof typeof permissionsEn, string> = {
  "permissions.group.sales": "المبيعات",
  "permissions.group.payments": "الدفعات",
  "permissions.group.stock": "المشتريات والمخزون",
  "permissions.group.contacts": "العملاء والموردون",
  "permissions.group.tables": "الجداول",

  "permissions.sales_document_issue.label": "إتمام المبيعات وتشغيل الصندوق",
  "permissions.sales_document_issue.description":
    "استلام ثمن البيع وإصدار الفواتير وفتح الصندوق وإغلاقه.",
  "permissions.rooms_update.label": "تحديث نظافة الغرف",
  "permissions.rooms_update.description":
    "تحديد الغرف كنظيفة أو غير نظيفة أو خارج الخدمة.",
  "permissions.kitchen_update.label": "تحديث طلبات المطبخ",
  "permissions.kitchen_update.description":
    "وضع علامة جاهز أو تم التقديم على طلبات المطبخ.",
  "permissions.price_override.label": "تغيير أسعار الأصناف أثناء البيع",
  "permissions.price_override.description":
    "إدخال سعر مختلف للصنف أثناء البيع.",
  "permissions.backdate.label": "تسجيل المبيعات والدفعات بتاريخ سابق",
  "permissions.backdate.description":
    "اختيار تاريخ قبل اليوم عند حفظ عملية بيع أو دفعة.",
  "permissions.sale_return.label": "استلام المرتجعات ورد المبالغ للعملاء",
  "permissions.sale_return.description":
    "استرجاع الأصناف وإعادة المبلغ للعميل أو منحه رصيدًا.",
  "permissions.customer_payment_record.label":
    "تسجيل دفعات العملاء والدفعات المقدمة",
  "permissions.customer_payment_record.description":
    "استلام الدفعات والدفعات المقدمة من العملاء مقابل المبالغ المستحقة عليهم.",
  "permissions.delivery_request.label":
    "إرسال المستندات بالبريد الإلكتروني والتذكيرات ومشاركة الروابط",
  "permissions.delivery_request.description":
    "إرسال الفواتير وعروض الأسعار بالبريد الإلكتروني، وإرسال تذكيرات الدفع، ومشاركة روابط العملاء.",
  "permissions.correction_issue.label": "إصدار إشعارات دائنة",
  "permissions.correction_issue.description":
    "منح العميل إشعارًا دائنًا يخفض المبلغ المستحق عليه.",
  "permissions.document_reverse.label": "إلغاء المستندات المحفوظة",
  "permissions.document_reverse.description":
    "إلغاء فاتورة أو مستند محفوظ آخر. تحتفظ الدفاتر بالقيدين.",
  "permissions.purchase_record.label":
    "تسجيل المشتريات والمرتجعات إلى الموردين",
  "permissions.purchase_record.description":
    "تسجيل البضائع المشتراة من الموردين والبضائع المعادة إليهم.",
  "permissions.supplier_payment_record.label":
    "الدفع للموردين وتسجيل المصروفات",
  "permissions.supplier_payment_record.description":
    "تسجيل المبالغ المدفوعة للموردين ومصروفات المتجر.",
  "permissions.catalog_write.label": "إضافة الأصناف وتعديلها وتعديل أسعارها",
  "permissions.catalog_write.description":
    "إضافة أصناف وتغيير تفاصيلها وأسعار بيعها.",
  "permissions.stock_manage.label": "جرد المخزون ونقله بين المواقع",
  "permissions.stock_manage.description":
    "إجراء جرد المخزون ونقل المخزون من موقع إلى آخر.",
  "permissions.party_write.label": "إضافة العملاء والموردين وتعديلهم",
  "permissions.party_write.description": "إضافة عملاء وموردين وتغيير تفاصيلهم.",
  "permissions.schema_manage.label": "تغيير حقول الجداول والعروض المشتركة",
  "permissions.schema_manage.description":
    "إضافة الحقول وإعادة تسميتها وحذفها وتغيير نوعها، وحفظ عروض للجميع.",
}
