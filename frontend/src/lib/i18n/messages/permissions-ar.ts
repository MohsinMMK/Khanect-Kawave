import type { permissionsEn } from "./permissions"

export const permissionsAr: Record<keyof typeof permissionsEn, string> = {
  "permissions.group.sales": "المبيعات",
  "permissions.group.payments": "الدفعات",
  "permissions.group.stock": "المشتريات والمخزون",
  "permissions.group.contacts": "العملاء والموردون",
  "permissions.group.tables": "الجداول",
  "permissions.group.agents": "المساعدون",

  "permissions.sales_document_issue.label": "إتمام المبيعات وتشغيل الصندوق",
  "permissions.sales_document_issue.description":
    "استلام ثمن البيع وإصدار الفواتير وفتح الصندوق وإغلاقه.",
  "permissions.agents_manage.label": "إدارة المساعدين",
  "permissions.agents_manage.description":
    "إضافة المساعدين وتغييرهم وإيقافهم، واختيار من يمكنه التحدث معهم.",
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
