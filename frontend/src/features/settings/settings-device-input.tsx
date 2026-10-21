import {
  ArrowDown01Icon,
  ArrowUp01Icon,
  Camera01Icon,
  ComputerIcon,
  LaptopIcon,
  PrinterIcon,
  SmartPhone01Icon,
  Tablet01Icon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react"
import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { useState } from "react"

import {
  SettingsGroup,
  SettingsList,
  SettingsListIcon,
  SettingsListItem,
  SettingsRow,
} from "@/components/settings-rows"
import { Button } from "@/components/ui/button"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import { Field, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { IdentifierCameraScanner } from "@/features/sell/identifier-camera-scanner"
import { fetchSettings, fetchVariantByBarcode } from "@/lib/api"
import { useOptionalAuthUser } from "@/lib/auth"
import {
  documentPrintPreferenceScope,
  readBrowserDocumentPrintPreference,
  saveBrowserDocumentPrintPreference,
  type DocumentPrintPreference,
} from "@/lib/document-print-preferences"
import { useT, type MessageKey } from "@/lib/i18n/i18n"
import {
  DEFAULT_KEYBOARD_WEDGE_CONFIG,
  readKeyboardWedgeConfig,
  shouldSubmitKeyboardWedge,
  writeKeyboardWedgeConfig,
  type KeyboardWedgeSuffix,
} from "@/lib/keyboard-wedge"
import { keys } from "@/lib/query-keys"

import { SectionHeader } from "./settings-chrome"
import { requireSettings } from "./settings-model"
import { TestPrintPage } from "./settings-test-print"
import {
  PRINT_PAPERS,
  paperLabel,
  useTestPrint,
  type PrintPaper,
} from "./settings-test-print-model"

/** Key names as printed on the keyboard, in every language. */
const SUFFIX_KEY_NAMES: Readonly<Record<KeyboardWedgeSuffix, string>> = {
  enter: "Enter",
  tab: "Tab",
}

/** One kind of phone or computer and the few steps that connect it. */
type ConnectGuideEntry = {
  id: string
  icon: IconSvgElement
  title: MessageKey
  steps: readonly MessageKey[]
}

/**
 * Scanners work as a keyboard (HID): the phone or computer pairs or plugs
 * them in, and the app reads the keys. The app never pairs a device itself.
 */
const SCANNER_GUIDE: readonly ConnectGuideEntry[] = [
  {
    id: "phone",
    icon: SmartPhone01Icon,
    title: "settings.devices.phoneOrTablet",
    steps: [
      "settings.devices.scannerPhone1",
      "settings.devices.scannerPhone2",
      "settings.devices.scannerTry",
    ],
  },
  {
    id: "computer",
    icon: ComputerIcon,
    title: "settings.devices.computer",
    steps: [
      "settings.devices.scannerComputer1",
      "settings.devices.scannerComputer2",
      "settings.devices.scannerTry",
    ],
  },
]

/** Printing goes through the system print dialog to a printer set up there. */
const PRINTER_GUIDE: readonly ConnectGuideEntry[] = [
  {
    id: "ios",
    icon: SmartPhone01Icon,
    title: "settings.devices.iphone",
    steps: [
      "settings.devices.printerIphone1",
      "settings.devices.printerIphone2",
      "settings.devices.printerTry",
    ],
  },
  {
    id: "android",
    icon: Tablet01Icon,
    title: "settings.devices.android",
    steps: [
      "settings.devices.printerAndroid1",
      "settings.devices.printerAndroid2",
      "settings.devices.printerTry",
    ],
  },
  {
    id: "desktop",
    icon: LaptopIcon,
    title: "settings.devices.desktop",
    steps: [
      "settings.devices.printerDesktop1",
      "settings.devices.printerDesktop2",
      "settings.devices.printerDesktop3",
    ],
  },
]

/** A collapsed "How to connect" with a few short steps per kind of device. */
function ConnectGuide({ entries }: { entries: readonly ConnectGuideEntry[] }) {
  const t = useT()
  const [open, setOpen] = useState(false)
  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <CollapsibleTrigger render={<Button type="button" variant="outline" />}>
        <HugeiconsIcon
          icon={open ? ArrowUp01Icon : ArrowDown01Icon}
          data-icon="inline-start"
          aria-hidden="true"
        />
        {t("settings.devices.howToConnect")}
      </CollapsibleTrigger>
      <CollapsibleContent className="mt-3">
        <SettingsList>
          {entries.map((entry) => (
            <SettingsListItem
              key={entry.id}
              media={
                <SettingsListIcon>
                  <HugeiconsIcon icon={entry.icon} />
                </SettingsListIcon>
              }
              title={t(entry.title)}
            >
              <ol className="flex list-decimal flex-col gap-1 ps-4 text-sm text-muted-foreground">
                {entry.steps.map((step) => (
                  <li key={step}>{t(step)}</li>
                ))}
              </ol>
            </SettingsListItem>
          ))}
        </SettingsList>
      </CollapsibleContent>
    </Collapsible>
  )
}

/** The print preference scope Print / PDF reads. */
function usePrintPreferenceScope(): string {
  return documentPrintPreferenceScope(useOptionalAuthUser()) ?? ""
}

export function DeviceInputSection() {
  const t = useT()
  return (
    <section
      aria-labelledby="device-input-heading"
      className="flex min-w-0 flex-col gap-6"
    >
      <SectionHeader
        section="devices"
        id="device-input-heading"
        title={t("settings.section.devices")}
      />
      <ScannerGroup />
      <CameraGroup />
      <PrinterGroup />
      <LabelPrinterGroup />
    </section>
  )
}

function ScannerGroup() {
  const t = useT()
  const [suffix, setSuffix] = useState<KeyboardWedgeSuffix>(
    () => readKeyboardWedgeConfig().suffix
  )
  const [sample, setSample] = useState("")
  const [isChecking, setIsChecking] = useState(false)
  const [result, setResult] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  function changeSuffix(nextSuffix: KeyboardWedgeSuffix) {
    setSuffix(nextSuffix)
    writeKeyboardWedgeConfig({ suffix: nextSuffix })
    setResult(null)
    setError(null)
  }

  async function verifySample() {
    const barcode = sample.trim()
    if (!barcode) {
      setResult(null)
      setError(t("settings.devices.sampleRequired"))
      return
    }

    setIsChecking(true)
    setResult(null)
    setError(null)
    try {
      const variant = await fetchVariantByBarcode(barcode)
      setResult(
        t("settings.devices.found", { name: variant.name, code: variant.sku })
      )
      setSample("")
    } catch {
      setError(t("settings.devices.notFound"))
    } finally {
      setIsChecking(false)
    }
  }

  return (
    <SettingsGroup title={t("settings.devices.scannerGroup")}>
      <ConnectGuide entries={SCANNER_GUIDE} />
      <SettingsRow
        label={t("settings.devices.endingKey")}
        description={t("settings.devices.endingKeyHelp", {
          key: SUFFIX_KEY_NAMES[DEFAULT_KEYBOARD_WEDGE_CONFIG.suffix],
        })}
      >
        {(control) => (
          <RadioGroup
            {...control}
            value={suffix}
            onValueChange={(value) => {
              if (value === "enter" || value === "tab") changeSuffix(value)
            }}
            className="grid grid-cols-2"
          >
            {(["enter", "tab"] as const).map((value) => (
              <FieldLabel
                key={value}
                htmlFor={`scanner-suffix-${value}`}
                className="*:data-[slot=field]:min-h-11"
              >
                <Field orientation="horizontal">
                  <RadioGroupItem
                    id={`scanner-suffix-${value}`}
                    value={value}
                  />
                  {/* Keyboard key names stay as printed on the key. */}
                  <span className="font-medium" dir="ltr">
                    {SUFFIX_KEY_NAMES[value]}
                  </span>
                </Field>
              </FieldLabel>
            ))}
          </RadioGroup>
        )}
      </SettingsRow>
      <SettingsRow
        label={t("settings.devices.testScan")}
        description={t("settings.devices.testScanHelp")}
        htmlFor="scanner-calibration-sample"
        error={error ?? undefined}
      >
        {(control) => (
          <>
            <Input
              {...control}
              value={sample}
              autoComplete="off"
              onChange={(event) => setSample(event.target.value)}
              onKeyDown={(event) => {
                if (
                  shouldSubmitKeyboardWedge({
                    key: event.key,
                    suffix,
                    value: sample,
                    shiftKey: event.shiftKey,
                    altKey: event.altKey,
                    ctrlKey: event.ctrlKey,
                    metaKey: event.metaKey,
                  })
                ) {
                  event.preventDefault()
                  void verifySample()
                }
              }}
            />
            <div className="flex flex-wrap items-center gap-3">
              <Button
                type="button"
                variant="outline"
                onClick={() => void verifySample()}
                disabled={isChecking}
              >
                {isChecking
                  ? t("settings.devices.checking")
                  : t("settings.devices.testScanner")}
              </Button>
              {result ? (
                <p className="text-sm text-primary" role="status">
                  {result}
                </p>
              ) : null}
            </div>
          </>
        )}
      </SettingsRow>
    </SettingsGroup>
  )
}

/**
 * Reuses the Sell camera scanner, which owns the camera lifecycle and the
 * blocked, missing, busy and https messages.
 */
function CameraGroup() {
  const t = useT()
  const [open, setOpen] = useState(false)
  const [code, setCode] = useState<string | null>(null)
  return (
    <SettingsGroup title={t("settings.devices.cameraGroup")}>
      <SettingsRow
        label={t("settings.devices.cameraScan")}
        description={t("settings.devices.cameraHelp")}
      >
        <div className="flex flex-wrap items-center gap-3">
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              setCode(null)
              setOpen(true)
            }}
          >
            <HugeiconsIcon
              icon={Camera01Icon}
              data-icon="inline-start"
              aria-hidden="true"
            />
            {t("settings.devices.testCamera")}
          </Button>
          <p className="text-sm text-primary" role="status">
            {code ? t("settings.devices.cameraRead", { code }) : null}
          </p>
        </div>
      </SettingsRow>
      {open ? (
        <IdentifierCameraScanner
          title={t("settings.devices.testCamera")}
          description={t("settings.devices.cameraDescription")}
          onOpenChange={setOpen}
          onScan={setCode}
        />
      ) : null}
    </SettingsGroup>
  )
}

function PrinterGroup() {
  const t = useT()
  const scope = usePrintPreferenceScope()
  // Shared with the Settings page query; used only to prefill the paper.
  const shopSettings = useQuery({
    queryKey: keys.settings,
    queryFn: async () => requireSettings(await fetchSettings()),
    enabled: Boolean(scope),
  })
  const [saved, setSaved] = useState<DocumentPrintPreference | null>(() =>
    readBrowserDocumentPrintPreference(scope)
  )
  const [notKept, setNotKept] = useState(false)
  const testPrint = useTestPrint()
  const paper: PrintPaper =
    saved?.paper ?? shopSettings.data?.document_paper_default ?? "a4"

  function changePaper(next: PrintPaper) {
    // Print / PDF keeps style and paper together; keep the style it opens with.
    const preference: DocumentPrintPreference = {
      template:
        saved?.template ??
        shopSettings.data?.document_template_default ??
        (next === "thermal" ? "simple" : "detailed"),
      paper: next,
    }
    setSaved(preference)
    setNotKept(!saveBrowserDocumentPrintPreference(scope, preference))
  }

  return (
    <SettingsGroup title={t("settings.devices.receiptGroup")}>
      <ConnectGuide entries={PRINTER_GUIDE} />
      {scope ? (
        <SettingsRow
          label={t("settings.devices.paper")}
          description={t("settings.devices.paperHelp")}
          error={notKept ? t("settings.devices.paperNotKept") : undefined}
        >
          {(control) => (
            <RadioGroup
              {...control}
              value={paper}
              onValueChange={(value) => {
                const next = PRINT_PAPERS.find((option) => option === value)
                if (next) changePaper(next)
              }}
              className="grid sm:grid-cols-3"
            >
              {PRINT_PAPERS.map((value) => (
                <FieldLabel
                  key={value}
                  htmlFor={`print-paper-${value}`}
                  className="*:data-[slot=field]:min-h-11"
                >
                  <Field orientation="horizontal">
                    <RadioGroupItem id={`print-paper-${value}`} value={value} />
                    <span className="font-medium">{paperLabel(value, t)}</span>
                  </Field>
                </FieldLabel>
              ))}
            </RadioGroup>
          )}
        </SettingsRow>
      ) : null}
      <SettingsRow
        label={t("settings.devices.testPage")}
        description={t("settings.devices.testPageHelp")}
      >
        <div>
          <Button type="button" variant="outline" onClick={testPrint.print}>
            <HugeiconsIcon
              icon={PrinterIcon}
              data-icon="inline-start"
              aria-hidden="true"
            />
            {t("settings.devices.printTestPage")}
          </Button>
        </div>
      </SettingsRow>
      {testPrint.printing ? <TestPrintPage paper={paper} /> : null}
    </SettingsGroup>
  )
}

function LabelPrinterGroup() {
  const t = useT()
  return (
    <SettingsGroup title={t("settings.devices.printerGroup")}>
      <ol className="flex list-decimal flex-col gap-2 ps-4 text-sm text-muted-foreground">
        <li>{t("settings.devices.step1")}</li>
        <li>{t("settings.devices.step2")}</li>
        <li>{t("settings.devices.step3")}</li>
      </ol>
      <div>
        <Button
          variant="outline"
          nativeButton={false}
          render={<Link to="/catalog" />}
        >
          {t("settings.devices.openCatalog")}
        </Button>
      </div>
    </SettingsGroup>
  )
}
