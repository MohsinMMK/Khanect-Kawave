import type { BusinessTypeOption, ShopSettings } from "@/lib/types"
import types from "@/test/business-types.json"

/** The shop types the server offers, as every settings answer lists them. */
export const businessTypesFixture = types as BusinessTypeOption[]

/** A complete `GET /api/settings` answer that passes `requireSettings`. */
export function shopSettingsFixture(
  overrides: Partial<ShopSettings> = {}
): ShopSettings {
  return {
    shop_name: "Khanect Shop",
    country_code: "QA",
    time_zone: "Asia/Qatar",
    base_currency: "QAR",
    money_scale: 2,
    rounding_mode: "half_up",
    tax_treatment: "not_configured",
    tax_configured: false,
    tax_applied: false,
    tax_status: "not_configured",
    compliance_certified: false,
    not_legal_guidance: true,
    device_cost_method: "specific_identification",
    accessory_cost_method: "moving_weighted_average",
    accessory_cost_policy_status: "provisional_review_before_business_use",
    allow_retrospective_recosting: false,
    allow_backdated_posting: false,
    business_profile: "electronics",
    capabilities: {
      device_identity: true,
      trade_ins: true,
      warranties: true,
      immediate_services: true,
      delivery: false,
      table_service: false,
      rooms: false,
    },
    business_types: businessTypesFixture,
    warranty_terms_text: "",
    warranty_duration_days: null,
    updated_at: "2026-10-01T00:00:00Z",
    ...overrides,
  }
}
