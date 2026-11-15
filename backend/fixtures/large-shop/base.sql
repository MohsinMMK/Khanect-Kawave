-- The first rows of the large fictional shop used by the speed checks
-- (docs/development.md, "Speed checks"). Run it on a disposable database that
-- already has an owner. The caller then posts the model documents through the
-- product and calls grow.sql to copy them.
--
-- One open period covers the three years the shop's history spreads over.
INSERT INTO accounting_periods (id, name, starts_on, ends_on, status, created_by_user_id)
VALUES (
    'large-period', 'Large shop',
    (date_trunc('year', now() - interval '3 years'))::date,
    (date_trunc('year', now()) + interval '1 year' - interval '1 day')::date,
    'open',
    (SELECT id FROM users WHERE role = 'owner' ORDER BY created_at LIMIT 1)
);
INSERT INTO parties (id, display_name, is_customer, is_supplier, is_active)
VALUES ('large-customer', 'Large Shop Customer', TRUE, FALSE, TRUE),
       ('large-supplier', 'Large Shop Supplier', FALSE, TRUE, TRUE);
INSERT INTO catalog_base_units (id, name, symbol, is_active)
VALUES ('large-unit', 'Large shop piece', 'lpc', TRUE);
INSERT INTO products (id, name, brand, is_active)
VALUES ('large-product', 'Large Shop Accessory', 'Northwind', TRUE),
       ('large-phone', 'Large Shop Phone', 'Northwind', TRUE);
INSERT INTO variants (
    id, product_id, sku, name, tracking_mode, condition_default,
    required_identifier_kind, is_active, base_unit_id, base_selling_price
) VALUES
    ('large-item', 'large-product', 'LG-ITEM', 'Accessory', 'quantity', 'new',
     NULL, TRUE, 'large-unit', 9.50),
    ('large-model', 'large-phone', 'LG-PHONE', 'Phone', 'serialized', 'new',
     'imei', TRUE, NULL, 950.00);
