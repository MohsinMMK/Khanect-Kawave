"""Contract checks for the isolated reference catalog fixture."""
import json
import tempfile
import unittest
from pathlib import Path
from scripts.load_reference_catalog import JsonValue, load_fixture, record, records, text

ROOT = Path(__file__).resolve().parents[2]



class ReferenceCatalogTests(unittest.TestCase):
    def fixture(self) -> dict[str, JsonValue]:
        return record(json.loads((ROOT / "scripts/fixtures/reference-catalog.json").read_text()))

    def validate(self, fixture: dict[str, JsonValue]) -> None:
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "fixture.json"
            path.write_text(json.dumps(fixture))
            load_fixture(path)

    def test_real_model_counts_assets_and_identifiers(self) -> None:
        fixture = self.fixture()
        self.validate(fixture)
        products = records(fixture["products"])
        self.assertEqual(len(products), 36)
        self.assertEqual(sum(len(records(product["variants"])) for product in products), 44)
        self.assertEqual(len(set(text(product["brand"]) for product in products)), 9)
        assets = ROOT / "frontend/public/catalog-assets"
        for product in products:
            self.assertFalse(text(product["name"]).startswith("Demo "))
            self.assertTrue(list((assets / "brands").glob(text(product["brand"]).lower() + ".*")))
            if product.get("image"):
                self.assertTrue((assets / "models" / text(product["image"])).is_file())
        self.assertEqual(len(fixture["customers"]) if isinstance(fixture["customers"], list) else 0, 5)
        self.assertEqual(len(fixture["suppliers"]) if isinstance(fixture["suppliers"], list) else 0, 6)

    def test_rejects_duplicate_sku(self) -> None:
        fixture = self.fixture()
        products = records(fixture["products"])
        records(products[1]["variants"])[0]["sku"] = records(products[0]["variants"])[0]["sku"]
        with self.assertRaisesRegex(ValueError, "Duplicate"):
            self.validate(fixture)

    def test_rejects_misleading_manufacturer_barcode(self) -> None:
        fixture = self.fixture()
        records(records(fixture["products"])[0]["variants"])[0]["barcode"] = "1234567890123"
        with self.assertRaisesRegex(ValueError, "non-internal"):
            self.validate(fixture)

    def test_rejects_device_identifier_on_quantity_stock(self) -> None:
        fixture = self.fixture()
        product = next(product for product in records(fixture["products"]) if product["tracking_mode"] == "quantity")
        product["identifier_kind"] = "imei"
        with self.assertRaisesRegex(ValueError, "Quantity"):
            self.validate(fixture)


if __name__ == "__main__":
    unittest.main()
