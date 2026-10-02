-- Essential versioned configuration; completion records saved setup only.
-- No financial/stock changes or jurisdictional certification are implied.
ALTER TABLE shop_settings ADD COLUMN configuration_version INTEGER NOT NULL DEFAULT 1 CHECK(configuration_version >= 1);
ALTER TABLE shop_settings ADD COLUMN onboarding_completed_at TIMESTAMPTZ;
ALTER TABLE shop_settings ADD COLUMN business_address TEXT CHECK(business_address IS NULL OR char_length(business_address)<=2000);
ALTER TABLE shop_settings ADD COLUMN business_phone TEXT CHECK(business_phone IS NULL OR char_length(business_phone)<=80);
ALTER TABLE shop_settings ADD COLUMN business_email TEXT CHECK(business_email IS NULL OR char_length(business_email)<=254);
ALTER TABLE shop_settings ADD COLUMN document_template_default TEXT NOT NULL DEFAULT 'simple' CHECK(document_template_default IN ('simple','detailed'));
ALTER TABLE shop_settings ADD COLUMN document_paper_default TEXT NOT NULL DEFAULT 'a4' CHECK(document_paper_default IN ('a4','a5','thermal'));
