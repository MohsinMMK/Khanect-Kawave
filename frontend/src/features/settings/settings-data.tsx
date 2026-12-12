import { Download01Icon, Upload01Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import { useState } from "react"

import { toast } from "@/lib/toast"

import { AppSelect } from "@/components/app-select"
import { ErrorAlert } from "@/components/query-state"
import {
  SettingsGroup,
  SettingsList,
  SettingsListItem,
  SettingsRow,
} from "@/components/settings-rows"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { Spinner } from "@/components/ui/spinner"
import { CatalogImportSheet } from "@/features/catalog/catalog-import-sheet"
import { catalogImportTemplate } from "@/features/catalog/catalog-import"
import { partyImportTemplate } from "@/features/parties/party-import"
import { PartyImportSheet } from "@/features/parties/party-import-sheet"
import { useAuth } from "@/lib/auth"
import { useT, type MessageKey } from "@/lib/i18n/i18n"
import { downloadImportTemplate } from "@/lib/import-file"
import { can } from "@/lib/permissions"
import { isBooksRole } from "@/lib/roles"
import { keys } from "@/lib/query-keys"
import { formatShop } from "@/lib/shop-time"
import { downloadShopRecords } from "@/lib/support-api"
import { useBusinessMutation as useMutation } from "@/lib/use-business-mutation"

import { SectionHeader } from "./settings-chrome"
import { fetchImportHistory, SETTINGS_DATA_KEYS } from "./settings-data-api"
import { SettingsEmpty } from "./settings-states"
import { settingsDataRetry } from "./settings-states-model"

type ImportKind = "items" | "customers" | "suppliers"

const IMPORT_HINTS: Record<ImportKind, MessageKey> = {
  items: "settings.data.import.hint.items",
  customers: "settings.data.import.hint.customers",
  suppliers: "settings.data.import.hint.suppliers",
}

/** How an import's status reads in the history; any other is “Not finished”. */
const IMPORT_STATUS: Partial<
  Record<string, { label: MessageKey; variant: "success" | "destructive" }>
> = {
  done: { label: "settings.data.status.done", variant: "success" },
  failed: { label: "settings.data.status.failed", variant: "destructive" },
}
const OTHER_STATUS: MessageKey = "settings.data.status.other"

/** The registers whose own Download builds CSV, Excel or PDF of a view. */
const EXPORTS = [
  {
    key: "sales",
    to: "/sales",
    label: "settings.data.export.sales",
    hint: "settings.data.export.salesHint",
  },
  {
    key: "items",
    to: "/catalog",
    label: "settings.data.export.items",
    hint: undefined,
  },
  {
    key: "customers",
    to: "/customers",
    label: "settings.data.export.customers",
    hint: undefined,
  },
] as const satisfies ReadonlyArray<{
  key: string
  to: string
  label: MessageKey
  hint: MessageKey | undefined
}>

/**
 * Settings › Data › Imports & exports: pick what to import and open that
 * register's own import (items, or customers and suppliers, which share one
 * file); open a register to download it as CSV or Excel; download the full
 * backup (a ZIP of CSV files, without passwords or sign-in secrets); and the
 * shop's past imports when the server keeps them.
 */
export function DataSection() {
  const t = useT()
  const { user } = useAuth()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const canItems = can(user, "catalog_write")
  const canParties =
    Boolean(user && isBooksRole(user.role)) && can(user, "party_write")
  const kinds = (["items", "customers", "suppliers"] as const).filter((kind) =>
    kind === "items" ? canItems : canParties
  )
  const [kind, setKind] = useState<ImportKind>(kinds[0] ?? "items")
  const [open, setOpen] = useState<"items" | "parties" | null>(null)
  const download = useMutation({
    mutationFn: downloadShopRecords,
    onSuccess: () => toast.success(t("settings.data.downloaded")),
  })

  async function afterImport(touched: readonly (readonly unknown[])[]) {
    await Promise.all(
      [...touched, SETTINGS_DATA_KEYS.importHistory].map((queryKey) =>
        queryClient.invalidateQueries({ queryKey: [...queryKey] })
      )
    )
  }

  return (
    <section
      className="flex min-w-0 flex-col gap-6"
      aria-labelledby="data-heading"
    >
      <SectionHeader
        section="data"
        id="data-heading"
        title={t("settings.section.data")}
      />
      {kinds.length > 0 ? (
        <SettingsGroup title={t("settings.data.import.title")}>
          {kinds.length > 1 ? (
            <SettingsRow
              label={t("settings.data.import.kind")}
              htmlFor="settings-import-kind"
              control="compact"
            >
              {(control) => (
                <AppSelect
                  id={control.id!}
                  value={kind}
                  options={kinds.map((value) => ({
                    value,
                    label: t(`settings.data.kind.${value}`),
                  }))}
                  placeholder={t("settings.data.import.kind")}
                  onChange={(value) => setKind(value as ImportKind)}
                />
              )}
            </SettingsRow>
          ) : null}
          <Empty data-slot="settings-upload-area" variant="compact">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <HugeiconsIcon icon={Upload01Icon} aria-hidden="true" />
              </EmptyMedia>
              <EmptyTitle>{t("settings.data.import.upload")}</EmptyTitle>
              <EmptyDescription>{t(IMPORT_HINTS[kind])}</EmptyDescription>
            </EmptyHeader>
            <EmptyContent className="flex-row flex-wrap justify-center">
              <Button
                type="button"
                onClick={() => setOpen(kind === "items" ? "items" : "parties")}
              >
                {t("settings.data.import.choose")}
              </Button>
              <Button
                type="button"
                variant="ghost"
                onClick={() =>
                  kind === "items"
                    ? downloadImportTemplate(
                        "khanect-catalog-import.csv",
                        catalogImportTemplate
                      )
                    : downloadImportTemplate(
                        "khanect-parties.csv",
                        partyImportTemplate
                      )
                }
              >
                <HugeiconsIcon
                  icon={Download01Icon}
                  data-icon="inline-start"
                  aria-hidden="true"
                />
                {t("settings.data.import.template")}
              </Button>
            </EmptyContent>
          </Empty>
        </SettingsGroup>
      ) : null}
      <SettingsGroup title={t("settings.data.exports")}>
        {EXPORTS.map((entry) => (
          <SettingsRow
            key={entry.key}
            inline
            label={t(entry.label)}
            description={entry.hint ? t(entry.hint) : undefined}
          >
            {(control) => (
              <Button
                {...control}
                type="button"
                variant="outline"
                onClick={() => void navigate({ to: entry.to })}
              >
                {t("settings.data.export.open")}
              </Button>
            )}
          </SettingsRow>
        ))}
        <SettingsRow
          inline
          label={t("settings.data.backup")}
          description={t("settings.data.backupHint")}
        >
          {(control) => (
            <Button
              {...control}
              type="button"
              variant="outline"
              disabled={download.isPending}
              onClick={() => download.mutate()}
            >
              {download.isPending ? (
                <Spinner data-icon="inline-start" aria-hidden="true" />
              ) : (
                <HugeiconsIcon
                  icon={Download01Icon}
                  data-icon="inline-start"
                  aria-hidden="true"
                />
              )}
              {download.isPending
                ? t("settings.data.preparing")
                : t("settings.data.download")}
            </Button>
          )}
        </SettingsRow>
      </SettingsGroup>
      {download.isError ? (
        <ErrorAlert
          error={download.error}
          title={t("settings.data.notDownloaded")}
        />
      ) : null}
      <ImportHistory />
      {canItems ? (
        <CatalogImportSheet
          open={open === "items"}
          onOpenChange={(next) => setOpen(next ? "items" : null)}
          onCommitted={() =>
            afterImport([keys.products, keys.variants, keys.sellVariants])
          }
        />
      ) : null}
      {canParties ? (
        <PartyImportSheet
          open={open === "parties"}
          onOpenChange={(next) => setOpen(next ? "parties" : null)}
          onCommitted={() => afterImport([keys.parties])}
        />
      ) : null}
    </section>
  )
}

/**
 * The shop's past imports, newest first, when the server keeps them
 * (`/api/imports/history`); a server without the list shows nothing here.
 */
function ImportHistory() {
  const t = useT()
  const history = useQuery({
    queryKey: SETTINGS_DATA_KEYS.importHistory,
    queryFn: fetchImportHistory,
    retry: settingsDataRetry,
  })
  if (!history.data) return null
  const imports = [...history.data.imports].sort((one, other) =>
    other.at.localeCompare(one.at)
  )
  return (
    <SettingsGroup title={t("settings.data.history")}>
      {imports.length === 0 ? (
        <SettingsEmpty>{t("settings.data.noImports")}</SettingsEmpty>
      ) : (
        <SettingsList>
          {imports.map((entry) => (
            <SettingsListItem
              key={entry.id}
              title={t("settings.data.importTitle", {
                kind: t(`settings.data.kind.${entry.kind}`),
                rows: String(entry.rows),
              })}
              description={[entry.by_name, formatShop(entry.at)]
                .filter(Boolean)
                .join(" · ")}
              actions={
                <Badge
                  variant={IMPORT_STATUS[entry.status]?.variant ?? "outline"}
                >
                  {t(IMPORT_STATUS[entry.status]?.label ?? OTHER_STATUS)}
                </Badge>
              }
            />
          ))}
        </SettingsList>
      )}
    </SettingsGroup>
  )
}
