import { useQuery, useQueryClient } from "@tanstack/react-query"

import {
  fetchCustomProperties,
  type CustomRecordKind,
} from "@/lib/custom-properties"
import type { MessageKey } from "@/lib/i18n/i18n"
import { keys } from "@/lib/query-keys"

import { settingsDataRetry } from "./settings-states-model"

/** The record kinds Settings › Custom fields and Tags manage, in order. */
export const SETTINGS_PROPERTY_KINDS = [
  {
    kind: "customer",
    label: "settings.fields.kind.customer",
    noun: "customers",
  },
  { kind: "catalog_item", label: "settings.fields.kind.item", noun: "items" },
  { kind: "sale", label: "settings.fields.kind.sale", noun: "sales" },
] as const satisfies readonly {
  kind: CustomRecordKind
  label: MessageKey
  noun: string
}[]

export type SettingsPropertyKind =
  (typeof SETTINGS_PROPERTY_KINDS)[number]["kind"]

/**
 * A kind's properties without any record's values, kept under the kind's
 * own custom-properties key so the shared editor's reload reaches it.
 */
export function useKindProperties(kind: SettingsPropertyKind) {
  const queryClient = useQueryClient()
  const queryKey = [...keys.customProperties(kind), "settings"] as const
  const query = useQuery({
    queryKey,
    queryFn: () => fetchCustomProperties(kind, []),
    retry: settingsDataRetry,
  })
  return {
    query,
    reload: () =>
      queryClient.invalidateQueries({ queryKey: keys.allCustomProperties }),
  }
}
