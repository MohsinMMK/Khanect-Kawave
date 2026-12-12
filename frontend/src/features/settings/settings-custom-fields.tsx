import { HugeiconsIcon } from "@hugeicons/react"
import { useQuery } from "@tanstack/react-query"
import { useRef, useState } from "react"

import { CustomPropertyEditor } from "@/components/database/database-custom-property-editor"
import { PROPERTY_TYPES } from "@/components/database/database-property"
import { DatabasePanelPopover } from "@/components/database/database-property-panel"
import {
  SettingsGroup,
  SettingsList,
  SettingsListIcon,
  SettingsListItem,
} from "@/components/settings-rows"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Tabs, TabsList, TabsTab } from "@/components/ui/tabs"
import { useAuth } from "@/lib/auth"
import { useT, type MessageKey } from "@/lib/i18n/i18n"

import { SectionHeader } from "./settings-chrome"
import {
  fetchCustomPropertyUsage,
  SETTINGS_DATA_KEYS,
} from "./settings-data-api"
import {
  SETTINGS_PROPERTY_KINDS,
  useKindProperties,
  type SettingsPropertyKind,
} from "./settings-property-kinds"
import { SettingsDataGate, SettingsEmpty } from "./settings-states"
import { settingsDataRetry } from "./settings-states-model"

/**
 * Settings › Custom fields: the fields a shop added to customers, items
 * and sales, by kind, each with its type and how many records fill it
 * (when the server counts). New field and each row open the same property
 * editor the registers use, so a field changes the same way everywhere.
 */
export function CustomFieldsSection() {
  const t = useT()
  const { user } = useAuth()
  const canEdit =
    user?.role === "owner" ||
    Boolean(user?.capabilities?.includes("schema_manage"))
  const [kind, setKind] = useState<SettingsPropertyKind>("customer")
  const current = SETTINGS_PROPERTY_KINDS.find((one) => one.kind === kind)!
  const { query, reload } = useKindProperties(kind)
  // Counts are optional: a server without them leaves the column out.
  const usage = useQuery({
    queryKey: SETTINGS_DATA_KEYS.propertyUsage,
    queryFn: fetchCustomPropertyUsage,
    retry: settingsDataRetry,
  })
  const [editing, setEditing] = useState<string | null | undefined>(undefined)
  const anchor = useRef<HTMLElement | null>(null)
  const newButton = useRef<HTMLButtonElement>(null)
  const properties = [...(query.data?.properties ?? [])].sort(
    (one, other) => one.position - other.position
  )

  function open(target: HTMLElement, propertyId: string | null) {
    anchor.current = target
    setEditing(propertyId)
  }

  return (
    <>
      <SectionHeader
        section="custom-fields"
        title={t("settings.section.customFields")}
        primaryActionRef={newButton}
        primaryAction={
          canEdit
            ? {
                label: t("settings.fields.new"),
                disabled: !query.data,
                onClick: () => {
                  if (newButton.current) open(newButton.current, null)
                },
              }
            : null
        }
      />
      <Tabs
        value={kind}
        onValueChange={(next) => setKind(next as SettingsPropertyKind)}
      >
        <TabsList variant="scroll" aria-label={t("settings.fields.kinds")}>
          {SETTINGS_PROPERTY_KINDS.map((one) => (
            <TabsTab key={one.kind} value={one.kind}>
              {t(one.label)}
            </TabsTab>
          ))}
        </TabsList>
      </Tabs>
      <SettingsDataGate
        isPending={query.isPending}
        error={query.error}
        onRetry={() => void query.refetch()}
        isRetrying={query.isFetching}
      >
        <SettingsGroup
          title={t("settings.fields.on", { kind: t(current.label) })}
        >
          {properties.length === 0 ? (
            <SettingsEmpty>{t("settings.fields.empty")}</SettingsEmpty>
          ) : (
            <SettingsList>
              {properties.map((property) => {
                const type = PROPERTY_TYPES[property.property_type]
                const filled = usage.data?.[property.id]
                return (
                  <SettingsListItem
                    key={property.id}
                    media={
                      <SettingsListIcon>
                        <HugeiconsIcon icon={type.icon} />
                      </SettingsListIcon>
                    }
                    title={<span dir="auto">{property.name}</span>}
                    description={
                      filled === undefined
                        ? undefined
                        : t("settings.fields.filled", {
                            count: String(filled),
                          })
                    }
                    actions={
                      <>
                        <Badge variant="outline">
                          {t(
                            `settings.fields.type.${property.property_type}` as MessageKey
                          )}
                        </Badge>
                        {canEdit ? (
                          <Button
                            type="button"
                            variant="ghost"
                            aria-label={t("settings.fields.editNamed", {
                              name: property.name,
                            })}
                            onClick={(event) =>
                              open(event.currentTarget, property.id)
                            }
                          >
                            {t("settings.fields.edit")}
                          </Button>
                        ) : null}
                      </>
                    }
                  />
                )
              })}
            </SettingsList>
          )}
        </SettingsGroup>
      </SettingsDataGate>
      {editing !== undefined && query.data ? (
        <DatabasePanelPopover
          anchor={anchor}
          open
          label={
            editing === null
              ? t("settings.fields.new")
              : t("settings.fields.edit")
          }
          onClose={() => setEditing(undefined)}
        >
          <CustomPropertyEditor
            key={`${kind}:${editing ?? "new"}`}
            kind={kind}
            noun={current.noun}
            propertyId={editing}
            properties={query.data.properties}
            systemLinks={query.data.system_links}
            onChanged={reload}
            onClose={() => setEditing(undefined)}
          />
        </DatabasePanelPopover>
      ) : null}
    </>
  )
}
