-- Supplier provenance is derived from posted receiving, not copied into catalog.
-- Keep per-SKU history lookup bounded as the document register grows.
CREATE INDEX document_lines_variant_document_idx
    ON document_lines (variant_id, document_id)
    WHERE variant_id IS NOT NULL;
