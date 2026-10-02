import { RecordPanel } from "@/components/ui/record-panel"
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
import {
  Field,
  FieldDescription,
  FieldLabel,
  FieldSet,
  FieldLegend,
} from "@/components/ui/field"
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
import { cn } from "@/lib/utils"
import { SectionHeader } from "./settings-chrome"

const THEME_OPTIONS = [
  {
    value: "light",
    label: "Light",
    description: "Bright workspace",
    icon: Sun01Icon,
  },
  {
    value: "dark",
    label: "Dark",
    description: "Low-light workspace",
    icon: Moon02Icon,
  },
  {
    value: "system",
    label: "System",
    description: "Match this device",
    icon: ComputerIcon,
  },
] as const

const APPEARANCE_PREVIEW_ROWS = [
  { id: "1", item: "iPhone 15 Pro", status: "In stock", amount: "QAR 3,450" },
  { id: "2", item: "Galaxy S24", status: "Reserved", amount: "QAR 2,780" },
  { id: "3", item: "USB-C charger", status: "Low stock", amount: "QAR 95" },
] as const

export function AppearanceSection() {
  const { preferences, storageAvailable, setPreferences, resetPreferences } =
    useAppearance()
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
            status: "Just added",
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

  return (
    <section
      className="flex min-w-0 flex-col gap-4"
      aria-labelledby="appearance-heading"
    >
      <SectionHeader
        id="appearance-heading"
        title="Appearance"
        description="Tune this workspace for the device in front of you. These choices are not synced to staff accounts or the server."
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
              Undo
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
              Reset defaults
            </Button>
          </div>
        }
      />

      {!storageAvailable ? (
        <Alert>
          <HugeiconsIcon icon={InformationCircleIcon} aria-hidden="true" />
          <AlertTitle>Device storage is unavailable</AlertTitle>
          <AlertDescription>
            Changes still apply for this visit, but the browser cannot keep them
            after you close the page.
          </AlertDescription>
        </Alert>
      ) : null}

      <RecordPanel>
        <div className="p-4">
          <FieldSet>
            <FieldLegend className="mb-1">Theme</FieldLegend>
            <FieldDescription>
              System follows this device as its light or dark preference
              changes.
            </FieldDescription>
            <RadioGroup
              aria-label="Theme"
              value={preferences.theme}
              onValueChange={(value) => {
                const option = THEME_OPTIONS.find(
                  (item) => item.value === value
                )
                if (option) changePreference("theme", option.value)
              }}
              className="@lg/settings:grid-cols-3"
            >
              {THEME_OPTIONS.map((option) => (
                <FieldLabel
                  key={option.value}
                  htmlFor={`theme-${option.value}`}
                >
                  <Field orientation="horizontal">
                    <RadioGroupItem
                      id={`theme-${option.value}`}
                      value={option.value}
                    />
                    <div className="flex min-w-0 flex-col gap-0.5">
                      <span className="flex items-center gap-2 font-medium">
                        <HugeiconsIcon icon={option.icon} aria-hidden="true" />
                        {option.label}
                      </span>
                      <FieldDescription>{option.description}</FieldDescription>
                    </div>
                  </Field>
                </FieldLabel>
              ))}
            </RadioGroup>
          </FieldSet>
        </div>

        <div className="grid border-t @lg/settings:grid-cols-2">
          <AppearanceSelect
            id="appearance-direction"
            label="Layout direction"
            description="Place navigation and reading flow left-to-right or right-to-left."
            value={preferences.direction}
            options={[
              { value: "ltr", label: "Left to right" },
              { value: "rtl", label: "Right to left" },
            ]}
            onChange={(value) =>
              changePreference(
                "direction",
                value as AppearancePreferences["direction"]
              )
            }
          />
          <AppearanceSelect
            id="appearance-density"
            label="List and table density"
            description="Fit more rows on screen without shrinking the content."
            value={preferences.density}
            options={[
              { value: "comfortable", label: "Comfortable" },
              { value: "compact", label: "Compact" },
            ]}
            onChange={(value) =>
              changePreference(
                "density",
                value as AppearancePreferences["density"]
              )
            }
          />
          <AppearanceSelect
            id="appearance-text-size"
            label="Text size"
            description="Increase interface text while keeping layouts responsive."
            value={preferences.textSize}
            options={[
              { value: "default", label: "Default" },
              { value: "larger", label: "Larger" },
            ]}
            onChange={(value) =>
              changePreference(
                "textSize",
                value as AppearancePreferences["textSize"]
              )
            }
          />
          <AppearanceSelect
            id="appearance-motion"
            label="Motion"
            description="Follow the device setting or always reduce animations."
            value={preferences.motion}
            options={[
              { value: "system", label: "Follow system" },
              { value: "reduce", label: "Reduce animations" },
            ]}
            onChange={(value) =>
              changePreference(
                "motion",
                value as AppearancePreferences["motion"]
              )
            }
          />
          <AppearanceSelect
            id="appearance-sidebar"
            label="Default desktop sidebar"
            description="Sets the starting state on this device. You can still collapse it from the header."
            value={preferences.sidebar}
            options={[
              { value: "expanded", label: "Expanded" },
              { value: "collapsed", label: "Collapsed" },
            ]}
            onChange={(value) =>
              changePreference(
                "sidebar",
                value as AppearancePreferences["sidebar"]
              )
            }
            className="@lg/settings:col-span-2"
          />
        </div>
      </RecordPanel>

      <RecordPanel
        render={<section />}
        aria-labelledby="appearance-preview-heading"
      >
        <div className="flex flex-col gap-3 border-b px-4 py-3 @lg/settings:flex-row @lg/settings:items-center @lg/settings:justify-between">
          <div>
            <h3
              id="appearance-preview-heading"
              className="font-heading font-semibold"
            >
              Live preview
            </h3>
            <p className="text-sm text-muted-foreground">
              Fields, buttons, badges and rows update with your choices.
            </p>
          </div>
          <Button
            type="button"
            size="sm"
            onClick={() => setSampleAdded((current) => !current)}
          >
            {sampleAdded ? "Remove sample" : "Add sample"}
          </Button>
        </div>
        <div className="grid gap-3 px-4 py-3 @lg/settings:grid-cols-[minmax(0,1fr)_auto] @lg/settings:items-end">
          <Field>
            <FieldLabel htmlFor="appearance-preview-search">
              Find an item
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
                placeholder="Search sample stock"
              />
            </InputGroup>
          </Field>
          <div className="flex flex-wrap gap-2 sm:pb-0.5">
            <Badge>Ready</Badge>
            <Badge variant="secondary">{previewRows.length} shown</Badge>
          </div>
        </div>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Item</TableHead>
              <TableHead>Status</TableHead>
              <TableHead className="text-end">Amount</TableHead>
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
                    <Badge variant="outline">{row.status}</Badge>
                  </TableCell>
                  <TableCell variant="numeric">{row.amount}</TableCell>
                </TableRow>
              ))
            ) : (
              <TableRow>
                <TableCell colSpan={3} className="text-center">
                  <span className="text-muted-foreground">
                    No sample items match.
                  </span>
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </RecordPanel>
    </section>
  )
}

export function AppearanceSelect({
  id,
  label,
  description,
  value,
  options,
  onChange,
  className,
}: {
  id: string
  label: string
  description: string
  value: string
  options: { value: string; label: string }[]
  onChange: (value: string) => void
  className?: string
}) {
  return (
    <div
      className={cn(
        "border-b p-3.5 last:border-b-0 @lg/settings:odd:border-e",
        className
      )}
    >
      <Field>
        <div>
          <FieldLabel htmlFor={id}>{label}</FieldLabel>
          <FieldDescription className="mt-1">{description}</FieldDescription>
        </div>
        <AppSelect
          id={id}
          value={value}
          onChange={onChange}
          placeholder={`Choose ${label.toLocaleLowerCase()}`}
          options={options}
        />
      </Field>
    </div>
  )
}
