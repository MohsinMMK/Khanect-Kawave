import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { useRef, useState } from "react"

import { CustomPropertyEditor } from "@/components/database/database-custom-property-editor"
import { DatabasePanelPopover } from "@/components/database/database-property-panel"
import {
  SettingsGroup,
  SettingsList,
  SettingsListItem,
} from "@/components/settings-rows"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Tabs, TabsList, TabsTab } from "@/components/ui/tabs"
import { useAuth } from "@/lib/auth"
import type {
  CustomProperty,
  CustomPropertyOption,
} from "@/lib/custom-properties"
import { useT } from "@/lib/i18n/i18n"

import { SectionHeader } from "./settings-chrome"
import { fetchOptionUsage, SETTINGS_DATA_KEYS } from "./settings-data-api"
import {
  SETTINGS_PROPERTY_KINDS,
  useKindProperties,
  type SettingsPropertyKind,
} from "./settings-property-kinds"
import { SettingsDataGate, SettingsEmpty } from "./settings-states"
import { settingsDataRetry } from "./settings-states-model"

/** A choice as the server may send it, with the optional hidden flag. */
type TagOption = CustomPropertyOption & { hidden?: boolean }

/**
 * Settings › Tags: each tags field (multi-select) of customers, items and
 * sales with its choices in their colours and, when the server counts,
 * how many records carry each. Edit opens the shared property editor,
 * where choices are added, renamed, recoloured or removed.
 */
export function TagsSection() {
  const t = useT()
  const { user } = useAuth()
  const canEdit =
    user?.role === "owner" ||
    Boolean(user?.capabilities?.includes("schema_manage"))
  const [kind, setKind] = useState<SettingsPropertyKind>("customer")
  const current = SETTINGS_PROPERTY_KINDS.find((one) => one.kind === kind)!
  const { query, reload } = useKindProperties(kind)
  const [editing, setEditing] = useState<string | null>(null)
  const anchor = useRef<HTMLElement | null>(null)
  const tagFields = (query.data?.properties ?? [])
    .filter((property) => property.property_type === "multi_select")
    .sort((one, other) => one.position - other.position)

  return (
    <>
      <SectionHeader section="tags" title={t("settings.section.tags")} />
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
        {tagFields.length === 0 ? (
          <SettingsGroup
            title={t("settings.fields.on", { kind: t(current.label) })}
          >
            <SettingsEmpty
              action={
                <Button
                  variant="link"
                  nativeButton={false}
                  render={
                    <Link
                      to="/settings/$section"
                      params={{ section: "custom-fields" }}
                    />
                  }
                >
                  {t("settings.tags.addField")}
                </Button>
              }
            >
              {t("settings.tags.empty")}
            </SettingsEmpty>
          </SettingsGroup>
        ) : (
          tagFields.map((property) => (
            <TagField
              key={property.id}
              property={property}
              canEdit={canEdit}
              onEdit={(target) => {
                anchor.current = target
                setEditing(property.id)
              }}
            />
          ))
        )}
      </SettingsDataGate>
      {editing !== null && query.data ? (
        <DatabasePanelPopover
          anchor={anchor}
          open
          label={t("settings.fields.edit")}
          onClose={() => setEditing(null)}
        >
          <CustomPropertyEditor
            key={editing}
            kind={kind}
            noun={current.noun}
            propertyId={editing}
            properties={query.data.properties}
            systemLinks={query.data.system_links}
            onChanged={reload}
            onClose={() => setEditing(null)}
          />
        </DatabasePanelPopover>
      ) : null}
    </>
  )
}

function TagField({
  property,
  canEdit,
  onEdit,
}: {
  property: CustomProperty
  canEdit: boolean
  onEdit: (target: HTMLElement) => void
}) {
  const t = useT()
  const counts = useQuery({
    queryKey: SETTINGS_DATA_KEYS.optionUsage(property.id),
    queryFn: () => fetchOptionUsage(property.id),
    retry: settingsDataRetry,
  })
  const options = property.options as TagOption[]
  return (
    <SettingsGroup
      title={<span dir="auto">{property.name}</span>}
      action={
        canEdit ? (
          <Button
            type="button"
            variant="ghost"
            aria-label={t("settings.fields.editNamed", { name: property.name })}
            onClick={(event) => onEdit(event.currentTarget)}
          >
            {t("settings.fields.edit")}
          </Button>
        ) : undefined
      }
    >
      {options.length === 0 ? (
        <SettingsEmpty>{t("settings.tags.noChoices")}</SettingsEmpty>
      ) : (
        <SettingsList>
          {options.map((option) => {
            const count = counts.data?.[option.id]
            return (
              <SettingsListItem
                key={option.id}
                title={
                  <Badge variant={option.color} className="max-w-full min-w-0">
                    <span className="truncate" dir="auto">
                      {option.label}
                    </span>
                  </Badge>
                }
                actions={
                  <>
                    {option.hidden ? (
                      <Badge variant="outline">
                        {t("settings.tags.hidden")}
                      </Badge>
                    ) : null}
                    {count === undefined ? null : (
                      <span className="text-sm text-muted-foreground tabular-nums">
                        {t("settings.tags.count", { count: String(count) })}
                      </span>
                    )}
                  </>
                }
              />
            )
          })}
        </SettingsList>
      )}
    </SettingsGroup>
  )
}
