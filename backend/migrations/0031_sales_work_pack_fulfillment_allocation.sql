-- Immutable accepted-order monetary entitlements and fulfillment allocations.
-- Existing sales work predates structured packs. Derive its prior fulfillment
-- entitlement from immutable posted document lines; do not charge it again.
ALTER TABLE sales_work_lines
    ADD COLUMN line_amount NUMERIC(20,2) CHECK (line_amount > 0);

ALTER TABLE sales_work_fulfillment_lines
    ADD COLUMN line_amount NUMERIC(20,2) CHECK (line_amount >= 0);

UPDATE sales_work_fulfillment_lines swfl
SET line_amount = dl.line_amount
FROM sales_work_fulfillments swf,
     sales_work_lines swl,
     document_lines dl
WHERE swfl.fulfillment_id = swf.id
  AND swl.id = swfl.work_line_id
  AND dl.document_id = swf.sale_document_id
  AND dl.line_kind = swl.kind
  AND dl.variant_id IS NOT DISTINCT FROM swl.variant_id
  AND dl.device_id IS NOT DISTINCT FROM swl.device_id
  AND dl.service_id IS NOT DISTINCT FROM swl.service_id;
