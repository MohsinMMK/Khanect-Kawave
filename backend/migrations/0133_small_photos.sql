-- A small copy of each item photo for cards and lists (business-type program,
-- wave 5.1, 11 December 2026). The browser that adds a photo makes it; photos
-- saved before this have none and keep showing whole.
ALTER TABLE product_images
    ADD COLUMN small_bytes BYTEA CONSTRAINT product_images_small_size
        CHECK (octet_length(small_bytes) <= 65536),
    ADD COLUMN small_mime TEXT CONSTRAINT product_images_small_mime
        CHECK (small_mime IN ('image/png', 'image/webp', 'image/jpeg')),
    ADD CONSTRAINT product_images_small_paired
        CHECK ((small_bytes IS NULL) = (small_mime IS NULL));
