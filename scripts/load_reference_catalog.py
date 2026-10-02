"""Load the reviewed reference catalog into the isolated local preview only.

Preview by default. Uses a private exported local session, never credentials in
source. Creates master records and media through public APIs; never posts stock,
purchases, sales, payments, balances, or journals.
"""

import argparse
import base64
import hashlib
import json
import mimetypes
import urllib.error
import urllib.request
from pathlib import Path
from typing import TypeAlias, cast

JsonValue: TypeAlias = str | int | float | bool | None | list["JsonValue"] | dict[str, "JsonValue"]
Record: TypeAlias = dict[str, JsonValue]


def records(value: JsonValue) -> list[Record]:
    if not isinstance(value, list) or any(not isinstance(row, dict) for row in value):
        raise ValueError("Expected a list of records from the local API")
    return cast(list[Record], value)


def record(value: JsonValue) -> Record:
    if not isinstance(value, dict):
        raise ValueError("Expected an object from the local API")
    return value


def text(value: JsonValue) -> str:
    if not isinstance(value, str):
        raise ValueError("Expected a text value")
    return value


def load_fixture(path: Path) -> Record:
    fixture = record(json.loads(path.read_text()))
    products = records(fixture["products"])
    if not 30 <= len(products) <= 40:
        raise ValueError("Reference catalog must have 30 to 40 product families")
    skus: set[str] = set()
    barcodes: set[str] = set()
    for product in products:
        for field in ("name", "brand", "category", "source_url"):
            if not text(product[field]).strip():
                raise ValueError(f"Missing {field} in product fixture")
        if product["tracking_mode"] == "serialized" and product["identifier_kind"] not in ("imei", "serial"):
            raise ValueError("Serialized items require an IMEI or serial identifier")
        if product["tracking_mode"] == "quantity" and product["identifier_kind"] is not None:
            raise ValueError("Quantity items cannot use device identifiers")
        for variant in records(product["variants"]):
            sku, barcode = text(variant["sku"]), text(variant["barcode"])
            if sku in skus or barcode in barcodes or not barcode.startswith("KPOS-"):
                raise ValueError("Duplicate or non-internal sample identifier")
            skus.add(sku)
            barcodes.add(barcode)
    return fixture


class LocalApi:
    def __init__(self, session_file: Path) -> None:
        session = record(json.loads(session_file.read_text()))
        cookies = records(session["cookies"])
        local_cookies = [cookie for cookie in cookies if cookie.get("domain") in ("127.0.0.1", "localhost")]
        self.cookie = "; ".join(text(cookie["name"]) + "=" + text(cookie["value"]) for cookie in local_cookies)
        self.csrf = next((text(cookie["value"]) for cookie in local_cookies if cookie["name"] == "khanect_csrf"), "")
        if not self.csrf:
            raise ValueError("A signed-in local preview session is required")

    def request(self, method: str, path: str, body: JsonValue = None) -> JsonValue:
        if not path.startswith("/api/"):
            raise ValueError("Only local API paths are allowed")
        headers = {"Origin": "http://127.0.0.1:15200", "Cookie": self.cookie, "x-csrf-token": self.csrf, "Content-Type": "application/json"}
        payload = json.dumps(body).encode() if body is not None else None
        try:
            with urllib.request.urlopen(urllib.request.Request("http://127.0.0.1:18100" + path, data=payload, headers=headers, method=method), timeout=45) as response:
                return cast(JsonValue, json.load(response))
        except urllib.error.HTTPError as error:
            detail = error.read().decode(errors="replace")[:500]
            raise RuntimeError(f"{method} {path}: HTTP {error.code}: {detail}") from error


def variant_payload(current: Record, seed: Record) -> Record:
    return {"sku": seed["sku"], "name": seed["name"], "barcode": seed["barcode"], "tracking_mode": current["tracking_mode"], "condition_default": current["condition_default"], "required_identifier_kind": current["required_identifier_kind"], "is_active": current["is_active"]}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--session-file", type=Path, required=True)
    parser.add_argument("--apply", action="store_true")
    parser.add_argument("--evidence-dir", type=Path)
    args = parser.parse_args()
    root = Path(__file__).resolve().parents[1]
    fixture = load_fixture(root / "scripts/fixtures/reference-catalog.json")
    api = LocalApi(args.session_file)
    user = record(api.request("GET", "/api/auth/me"))
    if user.get("username") != "sandbox_owner" or user.get("role") != "owner":
        raise ValueError("This loader only accepts the isolated sandbox_owner session")
    api.request("GET", "/api/ready")
    products = records(api.request("GET", "/api/products"))
    variants = records(api.request("GET", "/api/variants"))
    parties = records(api.request("GET", "/api/parties"))
    brands = records(api.request("GET", "/api/brands"))
    services = records(api.request("GET", "/api/services"))
    seeds = records(fixture["products"])
    print(f"Plan: {len(seeds)} product families, {sum(len(records(product['variants'])) for product in seeds)} variants, 9 logos, 11 model photos, 5 services; 5 new customers and 5 new suppliers. Existing customer records and posted history remain.")
    if not args.apply:
        print("Preview only. --apply updates the known sample records and imports missing variants.")
        return
    if args.evidence_dir:
        args.evidence_dir.mkdir(parents=True, exist_ok=True)
        before = args.evidence_dir / "master-data-before.json"
        if not before.exists():
            before.write_text(json.dumps({"products": products, "variants": variants, "parties": parties, "brands": brands, "services": services}, indent=2) + "\n")
    assets = root / "frontend/public/catalog-assets"
    brands_by_name = {text(brand["name"]): brand for brand in brands}
    for name in sorted({text(product["brand"]) for product in seeds}):
        image_path = next((assets / "brands").glob(name.lower() + ".*"))
        logo: Record = {"logo_base64": base64.b64encode(image_path.read_bytes()).decode(), "logo_mime": mimetypes.guess_type(image_path)[0]}
        if name in brands_by_name:
            prior = brands_by_name[name]
            if not prior["has_logo"]:
                api.request("PATCH", "/api/brands/" + text(prior["id"]), logo)
        else:
            brands_by_name[name] = record(api.request("POST", "/api/brands", {"name": name, **logo}))
    categories = records(api.request("GET", "/api/catalog/categories"))
    category_ids = {text(category["name"]): category["id"] for category in categories}
    for category in sorted({text(product["category"]) for product in seeds}):
        if category not in category_ids:
            category_ids[category] = record(api.request("POST", "/api/catalog/categories", {"name": category}))["id"]
    products_by_id = {text(product["id"]): product for product in products}
    variants_by_sku = {text(variant["sku"]): variant for variant in variants}
    for seed in seeds:
        legacy = seed.get("legacy_sku")
        if isinstance(legacy, str) and legacy in variants_by_sku:
            current = variants_by_sku[legacy]
            product = products_by_id[text(current["product_id"])]
            if not text(product["name"]).startswith("Demo "):
                raise ValueError("Refusing to rename a non-demo product matched by legacy SKU")
            api.request("PATCH", "/api/products/" + text(product["id"]), {"name": seed["name"], "brand_id": brands_by_name[text(seed["brand"])]["id"], "category_id": category_ids[text(seed["category"])], "attributes": seed["attributes"], "notes": "Reference model. Verify color, capacity and regional configuration against the device before sale."})
            api.request("PATCH", "/api/variants/" + text(current["id"]), variant_payload(current, records(seed["variants"])[0]))
    variants = records(api.request("GET", "/api/variants"))
    variants_by_sku = {text(variant["sku"]): variant for variant in variants}
    rows: list[JsonValue] = []
    for seed in seeds:
        for variant in records(seed["variants"]):
            if text(variant["sku"]) in variants_by_sku:
                continue
            rows.append({"row_number": len(rows) + 2, "product_name": seed["name"], "brand": seed["brand"], "category": seed["category"], "sku": variant["sku"], "barcode": variant["barcode"], "variant_name": variant["name"], "tracking_mode": seed["tracking_mode"], "condition_default": "new", "required_identifier_kind": seed["identifier_kind"] or "", "attributes": seed["attributes"]})
    if rows:
        preview = record(api.request("POST", "/api/catalog/imports/preview", {"rows": rows}))
        if preview["issues"]:
            raise ValueError(f"Catalog import validation: {preview['issues']}")
        result = api.request("POST", "/api/catalog/imports/commit", {"rows": rows, "preview_token": preview["preview_token"], "idempotency_key": "reference-catalog-" + text(preview["preview_token"])[:24]})
        print("Atomic catalog import:", result)
    products = records(api.request("GET", "/api/products"))
    variants = records(api.request("GET", "/api/variants"))
    for seed in seeds:
        seeded_product = next(product for product in products if product["name"] == seed["name"] and product["brand_name"] == seed["brand"])
        photo = seed.get("image")
        if isinstance(photo, str):
            raw = (assets / "models" / photo).read_bytes()
            for variant in variants:
                if variant["product_id"] != seeded_product["id"]:
                    continue
                variant_id = text(variant["id"])
                images = records(api.request("GET", f"/api/variants/{variant_id}/images"))
                if not any(image["is_active"] for image in images):
                    api.request("POST", f"/api/variants/{variant_id}/images", {"mime": "image/jpeg", "bytes_base64": base64.b64encode(raw).decode(), "is_primary": True})
    demo_supplier = next((party for party in parties if party["display_name"] == "Demo Sale UI Supplier"), None)
    if demo_supplier:
        api.request("PATCH", "/api/parties/" + text(demo_supplier["id"]), {"display_name": "Pearl Device Distribution", "is_customer": demo_supplier["is_customer"], "is_supplier": demo_supplier["is_supplier"], "notes": "Fictional supplier for the local preview. No actual trading relationship.", "phone": demo_supplier["phone"], "email": demo_supplier["email"]})
    parties = records(api.request("GET", "/api/parties"))
    names = {text(party["display_name"]) for party in parties}
    party_rows: list[JsonValue] = []
    for role in ("customers", "suppliers"):
        values = fixture[role]
        if not isinstance(values, list):
            raise ValueError("Expected fictional party names")
        for name in values:
            if name not in names:
                party_rows.append({"row_number": len(party_rows) + 2, "display_name": name, "is_customer": role == "customers", "is_supplier": role == "suppliers", "notes": "Fictional local preview record; no real contact details or trading relationship."})
    if party_rows:
        preview = record(api.request("POST", "/api/parties/imports/preview", {"rows": party_rows}))
        if preview["issues"]:
            raise ValueError(f"Party import validation: {preview['issues']}")
        api.request("POST", "/api/parties/imports/commit", {"rows": party_rows, "preview_token": preview["preview_token"], "idempotency_key": "reference-parties-" + text(preview["preview_token"])[:24]})
    service_names = fixture["services"]
    if not isinstance(service_names, list):
        raise ValueError("Expected service names")
    for name in service_names:
        current = next((service for service in services if service["name"] in (name, "Demo " + text(name))), None)
        if current:
            api.request("PATCH", "/api/services/" + text(current["id"]), {"name": name, "notes": "Immediate service fee; confirm the requested work before sale.", "is_active": current["is_active"]})
        else:
            api.request("POST", "/api/services", {"name": name, "notes": "Immediate service fee; confirm the requested work before sale."})
    products = records(api.request("GET", "/api/products"))
    for brand in brands:
        if text(brand["name"]).startswith("Demo ") and not any(product["brand_id"] == brand["id"] for product in products):
            api.request("PATCH", "/api/brands/" + text(brand["id"]), {"is_active": False})
    summary: Record = {"products": len(products), "variants": len(records(api.request("GET", "/api/variants"))), "services": len(records(api.request("GET", "/api/services"))), "parties": len(records(api.request("GET", "/api/parties"))), "fixture_sha256": hashlib.sha256((root / "scripts/fixtures/reference-catalog.json").read_bytes()).hexdigest()}
    print("Complete:", summary)
    if args.evidence_dir:
        (args.evidence_dir / "master-data-summary.json").write_text(json.dumps(summary, indent=2) + "\n")


if __name__ == "__main__":
    main()
