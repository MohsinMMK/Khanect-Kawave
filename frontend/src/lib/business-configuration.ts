import { apiRequest } from "./http"
import type {
  BusinessTypeOption,
  ShopLocationPatch,
  ShopSettings,
  StarterPart,
} from "./types"
import type { DocumentTemplate } from "./render-document"
export type BusinessConfigurationSettings = ShopSettings & {
  configuration_version: number
  onboarding_completed_at: string | null
  business_address: string | null
  business_phone: string | null
  business_email: string | null
  document_template_default: DocumentTemplate
  document_paper_default: "a4" | "a5" | "thermal"
}
export type BusinessConfiguration = {
  business_id: string
  settings: BusinessConfigurationSettings
  /** Every type a shop can be, for setup to offer. */
  business_types?: BusinessTypeOption[]
}
/**
 * The profile form always edits the full set. `business_profile` and
 * `capabilities` are optional so a step can omit them. Omitted command keys are preserved: each onboarding
 * step sends only its own fields.
 */
export type BusinessProfilePatch = Pick<
  BusinessConfigurationSettings,
  | "shop_name"
  | "business_address"
  | "business_phone"
  | "business_email"
  | "business_website"
  | "commercial_registration"
  | "tax_number"
  | "document_template_default"
  | "document_paper_default"
> & {
  business_profile?: BusinessConfigurationSettings["business_profile"]
  capabilities?: BusinessConfigurationSettings["capabilities"]
}
export type ConfigurationCommand = {
  expected_version: number
  idempotency_key: string
  settings: Partial<BusinessProfilePatch> & ShopLocationPatch
  /** The starter parts to add; read only when setup finishes. */
  starter?: StarterPart[]
  /** What a night in a starter room costs, when the owner gave it. */
  starter_room_price?: string
}
export const fetchBusinessConfiguration = (signal?: AbortSignal) =>
  apiRequest<BusinessConfiguration>("GET", "/api/business/onboarding", {
    signal,
  })
export const saveBusinessConfiguration = (
  command: ConfigurationCommand,
  complete: boolean
) =>
  apiRequest<BusinessConfiguration>(
    complete ? "POST" : "PUT",
    complete ? "/api/business/onboarding/complete" : "/api/business/onboarding",
    { body: command }
  )
