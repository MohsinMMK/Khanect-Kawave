import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group"
import {
  InformationCircleIcon,
  Moon02Icon,
  Refresh01Icon,
  Search01Icon,
  Sun01Icon,
  ComputerIcon,
  Undo02Icon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useMemo, useState } from "react"

import { AppSelect } from "@/components/app-select"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { SettingsGroup, SettingsRow } from "@/components/settings-rows"
import { Field, FieldLabel } from "@/components/ui/field"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { useAppearance } from "@/lib/appearance-context"
import {
  DEFAULT_APPEARANCE_PREFERENCES,
  type AppearancePreferences,
} from "@/lib/appearance"
import { LANGUAGE_OPTIONS, useT, type MessageKey } from "@/lib/i18n/i18n"
import { SectionHeader } from "./settings-chrome"

const THEME_OPTIONS = [
  {
    value: "light",
    label: "settings.appearance.theme.light",
    description: "settings.appearance.theme.lightHelp",
    icon: Sun01Icon,
  },
  {
    value: "dark",
    label: "settings.appearance.theme.dark",
    description: "settings.appearance.theme.darkHelp",
    icon: Moon02Icon,
  },
  {
    value: "system",
    label: "settings.appearance.theme.system",
    description: "settings.appearance.theme.systemHelp",
    icon: ComputerIcon,
  },
] as const satisfies ReadonlyArray<{
  value: AppearancePreferences["theme"]
  label: MessageKey
  description: MessageKey
  icon: unknown
}>

/** Sample stock for the preview; item names are sample data, not interface text. */
const APPEARANCE_PREVIEW_ROWS: ReadonlyArray<{
  id: string
  item: string
  status: MessageKey
  amount: string
}> = [
  {
    id: "1",
    item: "iPhone 15 Pro",
    status: "settings.appearance.preview.inStock",
    amount: "QAR 3,450",
  },
  {
    id: "2",
    item: "Galaxy S24",
    status: "settings.appearance.preview.reserved",
    amount: "QAR 2,780",
  },
  {
    id: "3",
    item: "USB-C charger",
    status: "settings.appearance.preview.lowStock",
    amount: "QAR 95",
  },
]

export function AppearanceSection() {
  const { preferences, storageAvailable, setPreferences, resetPreferences } =
    useAppearance()
  const t = useT()
  const [undoSnapshot, setUndoSnapshot] =
    useState<AppearancePreferences | null>(null)
  const [previewQuery, setPreviewQuery] = useState("")
  const [sampleAdded, setSampleAdded] = useState(false)

  const previewRows = useMemo(() => {
    const rows = sampleAdded
      ? [
          ...APPEARANCE_PREVIEW_ROWS,
          {
            id: "4",
            item: "Pixel 9",
            status: "settings.appearance.preview.justAdded" as const,
            amount: "QAR 2,610",
          },
        ]
      : [...APPEARANCE_PREVIEW_ROWS]
    const query = previewQuery.trim().toLocaleLowerCase()
    return query
      ? rows.filter((row) => row.item.toLocaleLowerCase().includes(query))
      : rows
  }, [previewQuery, sampleAdded])

  function changePreference<Key extends keyof AppearancePreferences>(
    key: Key,
    value: AppearancePreferences[Key]
  ) {
    setUndoSnapshot({ ...preferences })
    setPreferences({ ...preferences, [key]: value })
  }

  const selectRows: ReadonlyArray<{
    id: string
    key: Exclude<keyof AppearancePreferences, "theme">
    label: string
    description: string
    options: { value: string; label: string }[]
  }> = [
    {
      id: "appearance-language",
      key: "language",
      label: t("settings.appearance.language"),
      description: t("settings.appearance.languageHelp"),
      options: LANGUAGE_OPTIONS.map((option) => ({ ...option })),
    },
    {
      id: "appearance-density",
      key: "density",
      label: t("settings.appearance.density"),
      description: t("settings.appearance.densityHelp"),
      options: [
        {
          value: "comfortable",
          label: t("settings.appearance.density.comfortable"),
        },
        { value: "compact", label: t("settings.appearance.density.compact") },
      ],
    },
    {
      id: "appearance-text-size",
      key: "textSize",
      label: t("settings.appearance.textSize"),
      description: t("settings.appearance.textSizeHelp"),
      options: [
        { value: "default", label: t("settings.appearance.textSize.default") },
        { value: "larger", label: t("settings.appearance.textSize.larger") },
      ],
    },
    {
      id: "appearance-motion",
      key: "motion",
      label: t("settings.appearance.motion"),
      description: t("settings.appearance.motionHelp"),
      options: [
        { value: "system", label: t("settings.appearance.motion.system") },
        { value: "reduce", label: t("settings.appearance.motion.reduce") },
      ],
    },
    {
      id: "appearance-sidebar",
      key: "sidebar",
      label: t("settings.appearance.sidebar"),
      description: t("settings.appearance.sidebarHelp"),
      options: [
        {
          value: "expanded",
          label: t("settings.appearance.sidebar.expanded"),
        },
        {
          value: "collapsed",
          label: t("settings.appearance.sidebar.collapsed"),
        },
      ],
    },
  ]

  return (
    <section
      className="flex min-w-0 flex-col gap-6"
      aria-labelledby="appearance-heading"
    >
      <SectionHeader
        id="appearance-heading"
        title={t("settings.section.appearance")}
        description={t("settings.appearance.description")}
        action={
          <div className="flex shrink-0 flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!undoSnapshot}
              onClick={() => {
                if (!undoSnapshot) return
                setPreferences(undoSnapshot)
                setUndoSnapshot(null)
              }}
            >
              <HugeiconsIcon icon={Undo02Icon} data-icon="inline-start" />
              {t("settings.appearance.undo")}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={
                JSON.stringify(preferences) ===
                JSON.stringify(DEFAULT_APPEARANCE_PREFERENCES)
              }
              onClick={() => {
                setUndoSnapshot({ ...preferences })
                resetPreferences()
              }}
            >
              <HugeiconsIcon icon={Refresh01Icon} data-icon="inline-start" />
              {t("settings.appearance.resetDefaults")}
            </Button>
          </div>
        }
      />

      {!storageAvailable ? (
        <Alert>
          <HugeiconsIcon icon={InformationCircleIcon} aria-hidden="true" />
          <AlertTitle>{t("settings.appearance.storageUnavailable")}</AlertTitle>
          <AlertDescription>
            {t("settings.appearance.storageUnavailableHelp")}
          </AlertDescription>
        </Alert>
      ) : null}

      <SettingsGroup title={t("settings.appearance.group")}>
        <SettingsRow
          label={t("settings.appearance.theme")}
          description={t("settings.appearance.themeHelp")}
          control="wide"
        >
          {(control) => (
            <RadioGroup
              {...control}
              value={preferences.theme}
              onValueChange={(value) => {
                const option = THEME_OPTIONS.find(
                  (item) => item.value === value
                )
                if (option) changePreference("theme", option.value)
              }}
              className="grid grid-cols-3"
            >
              {THEME_OPTIONS.map((option) => (
                <FieldLabel
                  key={option.value}
                  htmlFor={`theme-${option.value}`}
                >
                  <Field orientation="horizontal" className="min-h-11">
                    <RadioGroupItem
                      id={`theme-${option.value}`}
                      value={option.value}
                    />
                    <span className="flex min-w-0 items-center gap-2">
                      <HugeiconsIcon icon={option.icon} aria-hidden="true" />
                      {t(option.label)}
                    </span>
                  </Field>
                </FieldLabel>
              ))}
            </RadioGroup>
          )}
        </SettingsRow>
        {selectRows.map((row) => (
          <SettingsRow
            key={row.id}
            label={row.label}
            description={row.description}
            htmlFor={row.id}
          >
            {(control) => (
              <AppSelect
                id={row.id}
                aria-describedby={control["aria-describedby"]}
                value={preferences[row.key]}
                options={row.options}
                placeholder={t("settings.appearance.choose", {
                  label: row.label.toLocaleLowerCase(),
                })}
                onChange={(value) =>
                  changePreference(
                    row.key,
                    value as AppearancePreferences[typeof row.key]
                  )
                }
              />
            )}
          </SettingsRow>
        ))}
      </SettingsGroup>

      <SettingsGroup
        title={t("settings.appearance.preview.title")}
        description={t("settings.appearance.preview.description")}
        action={
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => setSampleAdded((current) => !current)}
          >
            {sampleAdded
              ? t("settings.appearance.preview.removeSample")
              : t("settings.appearance.preview.addSample")}
          </Button>
        }
      >
        <div className="grid gap-3 py-4 @lg/settings:grid-cols-[minmax(0,1fr)_auto] @lg/settings:items-end">
          <Field>
            <FieldLabel htmlFor="appearance-preview-search">
              {t("settings.appearance.preview.find")}
            </FieldLabel>
            <InputGroup>
              <InputGroupAddon>
                <HugeiconsIcon icon={Search01Icon} aria-hidden="true" />
              </InputGroupAddon>
              <InputGroupInput
                id="appearance-preview-search"
                type="search"
                value={previewQuery}
                onChange={(event) => setPreviewQuery(event.target.value)}
                placeholder={t("settings.appearance.preview.searchPlaceholder")}
              />
            </InputGroup>
          </Field>
          <div className="flex flex-wrap gap-2 sm:pb-1">
            <Badge>{t("settings.appearance.preview.ready")}</Badge>
            <Badge variant="secondary">
              {t("settings.appearance.preview.shown", {
                count: previewRows.length,
              })}
            </Badge>
          </div>
        </div>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t("settings.appearance.preview.item")}</TableHead>
              <TableHead>{t("settings.appearance.preview.status")}</TableHead>
              <TableHead className="text-end">
                {t("settings.appearance.preview.amount")}
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {previewRows.length ? (
              previewRows.map((row) => (
                <TableRow key={row.id}>
                  <TableCell>
                    <span className="font-medium">{row.item}</span>
                  </TableCell>
                  <TableCell>
                    <Badge variant="outline">{t(row.status)}</Badge>
                  </TableCell>
                  <TableCell variant="numeric">{row.amount}</TableCell>
                </TableRow>
              ))
            ) : (
              <TableRow>
                <TableCell colSpan={3} className="text-center">
                  <span className="text-muted-foreground">
                    {t("settings.appearance.preview.empty")}
                  </span>
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </SettingsGroup>
    </section>
  )
}
