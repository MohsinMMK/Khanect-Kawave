"""Load fictional parties and catalog through the isolated sandbox API only."""

import argparse
import calendar
import csv
import http.cookiejar
import json
import urllib.error
import urllib.request
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--password-file", required=True, type=Path)
    parser.add_argument("--username", required=True)
    parser.add_argument(
        "--base-url",
        default="http://127.0.0.1:15200",
        choices=["http://127.0.0.1:15200", "http://127.0.0.1:18100"],
    )
    parser.add_argument(
        "--transactions",
        action="store_true",
        help="Also create fictional sandbox purchases, sales and one payment",
    )
    args = parser.parse_args()
    cookies = http.cookiejar.CookieJar()
    opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(cookies))

    def request(method: str, path: str, body: object = None) -> object:
        headers = {
            "Content-Type": "application/json",
            "Origin": "http://127.0.0.1:15200",
        }
        csrf = next(
            (cookie.value for cookie in cookies if cookie.name == "khanect_csrf"), None
        )
        if csrf:
            headers["x-csrf-token"] = csrf
        data = json.dumps(body).encode() if body is not None else None
        try:
            with opener.open(
                urllib.request.Request(
                    args.base_url + path, data=data, headers=headers, method=method
                ),
                timeout=60,
            ) as response:
                return json.load(response)
        except urllib.error.HTTPError as error:
            detail = json.load(error).get("error", {}).get("message", "Request failed")
            raise RuntimeError(f"{method} {path}: {detail}") from error

    request("GET", "/api/ready")
    request(
        "POST",
        "/api/auth/login",
        {"username": args.username, "password": args.password_file.read_text().strip()},
    )
    fixtures = Path(__file__).parent / "fixtures"
    existing_names = {party["display_name"] for party in request("GET", "/api/parties")}
    with (fixtures / "sample-parties.csv").open() as source:
        parties = [
            {
                "row_number": index,
                "display_name": row["display_name"],
                "is_customer": row["role"] != "supplier",
                "is_supplier": row["role"] != "customer",
                "notes": row["notes"],
            }
            for index, row in enumerate(csv.DictReader(source), 2)
            if row["display_name"] not in existing_names
        ]
    if parties:
        preview = request("POST", "/api/parties/imports/preview", {"rows": parties})
        if preview["issues"]:
            raise ValueError(preview["issues"])
        result = request(
            "POST",
            "/api/parties/imports/commit",
            {
                "rows": parties,
                "preview_token": preview["preview_token"],
                "idempotency_key": "sandbox-demo-parties-"
                + preview["preview_token"][:24],
            },
        )
        print("Parties:", result)
    variants = request("GET", "/api/variants")
    existing_skus = {variant["sku"] for variant in variants}
    with (fixtures / "sample-catalog.csv").open() as source:
        products = []
        for index, row in enumerate(csv.DictReader(source), 2):
            if row["sku"] in existing_skus:
                continue
            row["row_number"] = index
            row["required_identifier_kind"] = row.pop("identifier_kind")
            row["attributes"] = []
            products.append(row)
    if products:
        preview = request("POST", "/api/catalog/imports/preview", {"rows": products})
        if preview["issues"]:
            raise ValueError(preview["issues"])
        result = request(
            "POST",
            "/api/catalog/imports/commit",
            {
                "rows": products,
                "preview_token": preview["preview_token"],
                "idempotency_key": "sandbox-demo-catalog-"
                + preview["preview_token"][:24],
            },
        )
        print("Catalog:", result)
    if args.transactions:
        today = datetime.now(ZoneInfo("Asia/Qatar")).date()
        periods = request("GET", "/api/periods")
        period = next(
            (
                item
                for item in periods
                if item["status"] == "open"
                and item["starts_on"] <= today.isoformat() <= item["ends_on"]
            ),
            None,
        )
        if period is None:
            period = request(
                "POST",
                "/api/periods",
                {
                    "name": f"Demo {today:%Y-%m}",
                    "starts_on": today.replace(day=1).isoformat(),
                    "ends_on": today.replace(
                        day=calendar.monthrange(today.year, today.month)[1]
                    ).isoformat(),
                },
            )
        period_id = period["id"]
        parties_by_name = {
            party["display_name"]: party for party in request("GET", "/api/parties")
        }
        variants_by_sku = {
            variant["sku"]: variant for variant in request("GET", "/api/variants")
        }
        customers = [
            "Aisha Demo",
            "Omar Demo",
            "Mariam Demo",
            "Yusuf Demo",
            "Noor Demo",
        ]
        suppliers = [
            "Doha Demo Electronics",
            "Gulf Demo Accessories",
            "Pearl Demo Devices",
            "Lusail Demo Supplies",
            "West Bay Demo Trading",
        ]
        for variant in variants_by_sku.values():
            if not variant["sku"].startswith("DEMO-"):
                continue
            pricing = request("GET", f"/api/pricing/items/variant/{variant['id']}")
            if pricing["base_selling_price"] is None:
                request(
                    "PUT",
                    f"/api/pricing/items/variant/{variant['id']}",
                    {
                        "base_selling_price": "150.00"
                        if variant["tracking_mode"] == "serialized"
                        else "15.00",
                        "group_prices": pricing["group_prices"],
                    },
                )

        def demo_imei(index: int) -> str:
            digits = f"99000000000{index:03d}"
            total = sum(
                (int(value) * 2 // 10 + int(value) * 2 % 10) if pos % 2 else int(value)
                for pos, value in enumerate(digits)
            )
            return digits + str((10 - total % 10) % 10)

        for index in range(5):
            device = variants_by_sku[f"DEMO-{index + 1:03d}"]
            accessories = [
                variants_by_sku[f"DEMO-{6 + index * 2 + offset:03d}"]
                for offset in range(2)
            ]
            identifier_kind = device["required_identifier_kind"]
            purchase = request(
                "POST",
                "/api/purchases",
                {
                    "idempotency_key": f"demo-workflow-purchase-{index + 1}",
                    "period_id": period_id,
                    "party_id": parties_by_name[suppliers[index]]["id"],
                    "source": "supplier",
                    "devices": [
                        {
                            "variant_id": device["id"],
                            "condition": "new",
                            "unit_cost": "100.00",
                            "identifiers": [
                                {
                                    "identifier_type": identifier_kind,
                                    **(
                                        {
                                            "manufacturer_scope": "Demo Tech"
                                            if index < 4
                                            else "Demo Wear"
                                        }
                                        if identifier_kind == "serial"
                                        else {}
                                    ),
                                    "value": demo_imei(index + 1)
                                    if identifier_kind == "imei"
                                    else f"DEMO-SERIAL-{index + 1:03d}",
                                }
                            ],
                        }
                    ],
                    "accessories": [
                        {
                            "variant_id": variant["id"],
                            "quantity": "5",
                            "unit_cost": "10.00",
                        }
                        for variant in accessories
                    ],
                    "settlements": [{"method": "on_account", "amount": "200.00"}],
                },
            )
            sale = request(
                "POST",
                "/api/sales",
                {
                    "idempotency_key": f"demo-workflow-sale-{index + 1}",
                    "period_id": period_id,
                    "party_id": parties_by_name[customers[index]]["id"],
                    "discount_amount": "0.00",
                    "lines": [
                        {
                            "kind": "accessory",
                            "variant_id": accessories[0]["id"],
                            "quantity": "1",
                            "unit_price": "15.00",
                        }
                    ],
                    "settlements": [{"method": "on_account", "amount": "15.00"}],
                },
            )
            if index == 0:
                request(
                    "POST",
                    "/api/receipts",
                    {
                        "idempotency_key": "demo-workflow-receipt-1",
                        "period_id": period_id,
                        "party_id": parties_by_name[customers[index]]["id"],
                        "settlements": [{"method": "bank_transfer", "amount": "5.00"}],
                        "allocations": [{"document_id": sale["id"], "amount": "5.00"}],
                    },
                )
            print(
                "Connected sample documents:",
                purchase["doc_number"],
                sale["doc_number"],
            )

    print(
        "Verified sample totals:",
        len(
            [
                party
                for party in request("GET", "/api/parties")
                if "Fictional sandbox" in party["notes"]
            ]
        ),
        "parties;",
        len(
            [
                variant
                for variant in request("GET", "/api/variants")
                if variant["sku"].startswith("DEMO-")
            ]
        ),
        "variants",
    )


if __name__ == "__main__":
    main()
