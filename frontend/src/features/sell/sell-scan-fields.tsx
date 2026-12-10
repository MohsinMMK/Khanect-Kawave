import type { ChangeEvent } from "react"
import { HugeiconsIcon } from "@hugeicons/react"
import { BarcodeScanIcon, Camera01Icon } from "@hugeicons/core-free-icons"
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/components/ui/field"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group"
import { Spinner } from "@/components/ui/spinner"
import {
  readKeyboardWedgeConfig,
  shouldSubmitKeyboardWedge,
} from "@/lib/keyboard-wedge"
import { IdentifierCameraScanner } from "./identifier-camera-scanner"

/** The scan field above keys and cards, where a scanner types on arrival. */
export const PAGE_SCAN_ID = "sell-page-scan"

/**
 * The search-or-scan field above the Sell tabs. Typing searches the cards;
 * Enter or a scanner's suffix on text that reads as a code scans it. The
 * Sell workspace owns the search, the error and the scan flow.
 */
export function SellPageScanField({
  deviceIdentity,
  isPhone,
  value,
  onFocus,
  onBlur,
  onChange,
  error,
  pending,
  readsAsCode,
  onScan,
  cameraOpen,
  onCameraOpenChange,
}: {
  deviceIdentity: boolean
  isPhone: boolean
  value: string
  onFocus: () => void
  onBlur: () => void
  onChange: (event: ChangeEvent<HTMLInputElement>) => void
  error: string | null
  /** A scan or device add is running; the field stays focused, read-only. */
  pending: boolean
  /** Whether Enter on this text is a scan rather than a search. */
  readsAsCode: (text: string) => boolean
  onScan: (code: string) => void
  cameraOpen: boolean
  onCameraOpenChange: (open: boolean) => void
}) {
  return (
    <Field data-invalid={Boolean(error)}>
      <InputGroup>
        <InputGroupAddon align="inline-start">
          <HugeiconsIcon icon={BarcodeScanIcon} aria-hidden="true" />
        </InputGroupAddon>
        <InputGroupInput
          id={PAGE_SCAN_ID}
          aria-label="Search or scan"
          value={value}
          autoComplete="off"
          spellCheck={false}
          dir="auto"
          enterKeyHint="search"
          // Phones keep the field's own name; it is too narrow for more.
          placeholder={
            isPhone
              ? "Search or scan"
              : deviceIdentity
                ? "Search, or scan IMEI, serial or barcode"
                : "Search or scan barcode"
          }
          aria-invalid={Boolean(error)}
          aria-describedby={error ? "sell-page-scan-note" : undefined}
          onFocus={onFocus}
          onBlur={onBlur}
          onChange={onChange}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || event.repeat) return
            if (pending) {
              if (event.key === "Enter") event.preventDefault()
              return
            }
            const submit = shouldSubmitKeyboardWedge({
              key: event.key,
              suffix: readKeyboardWedgeConfig().suffix,
              value,
              shiftKey: event.shiftKey,
              altKey: event.altKey,
              ctrlKey: event.ctrlKey,
              metaKey: event.metaKey,
            })
            if (event.key === "Enter" || submit) event.preventDefault()
            const text = value.trim()
            if (
              (submit || (event.key === "Enter" && text)) &&
              (!text || readsAsCode(text))
            )
              onScan(text)
          }}
          // Read-only, not disabled, so focus stays for the next scan.
          readOnly={pending}
          aria-busy={pending}
        />
        <InputGroupAddon align="inline-end">
          <InputGroupButton
            type="button"
            size="icon-sm"
            variant="ghost"
            aria-label={pending ? "Finding item" : "Scan with camera"}
            aria-haspopup="dialog"
            aria-expanded={cameraOpen}
            disabled={pending}
            onClick={() => onCameraOpenChange(true)}
          >
            {pending ? (
              <Spinner aria-hidden="true" />
            ) : (
              <HugeiconsIcon icon={Camera01Icon} aria-hidden="true" />
            )}
          </InputGroupButton>
        </InputGroupAddon>
      </InputGroup>
      {error ? <FieldError id="sell-page-scan-note">{error}</FieldError> : null}
      {cameraOpen ? (
        <IdentifierCameraScanner
          title={
            deviceIdentity ? "Scan IMEI, serial or barcode" : "Scan barcode"
          }
          description="Point the camera at the code on the device or box."
          onOpenChange={onCameraOpenChange}
          onScan={onScan}
        />
      ) : null}
    </Field>
  )
}

/**
 * Scan to fill on the Accessory tab: a scanner, the camera or a typed code
 * and Enter finds the accessory in place, with no dialog over the sale sheet.
 */
export function SellBarcodeScanField({
  deviceIdentity,
  value,
  onValueChange,
  error,
  scanPending,
  addPending,
  onSubmit,
  onCameraScan,
  cameraOpen,
  onCameraOpenChange,
}: {
  deviceIdentity: boolean
  value: string
  onValueChange: (value: string) => void
  error: string | null
  scanPending: boolean
  /** An accessory is being added; the field stays focused, read-only. */
  addPending: boolean
  onSubmit: () => void
  onCameraScan: (code: string) => void
  cameraOpen: boolean
  onCameraOpenChange: (open: boolean) => void
}) {
  return (
    <Field data-invalid={Boolean(error)}>
      <FieldLabel htmlFor="sell-barcode-scan">Scan to fill</FieldLabel>
      <InputGroup>
        <InputGroupInput
          id="sell-barcode-scan"
          value={value}
          autoComplete="off"
          spellCheck={false}
          dir="ltr"
          enterKeyHint="search"
          placeholder={deviceIdentity ? "Accessory barcode" : "Barcode"}
          aria-invalid={Boolean(error)}
          aria-describedby="sell-barcode-scan-note"
          onChange={(event) => onValueChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || event.repeat) return
            if (addPending) {
              if (event.key === "Enter") event.preventDefault()
              return
            }
            const submit = shouldSubmitKeyboardWedge({
              key: event.key,
              suffix: readKeyboardWedgeConfig().suffix,
              value: value,
              shiftKey: event.shiftKey,
              altKey: event.altKey,
              ctrlKey: event.ctrlKey,
              metaKey: event.metaKey,
            })
            if (event.key === "Enter" || submit) event.preventDefault()
            if (submit || (event.key === "Enter" && value.trim())) onSubmit()
          }}
          // Read-only, not disabled, while an accessory is added so focus
          // stays in the field for the next scan.
          readOnly={scanPending || addPending}
          aria-busy={scanPending || addPending}
        />
        <InputGroupAddon align="inline-end">
          <InputGroupButton
            type="button"
            size="icon-sm"
            variant="ghost"
            aria-label={
              scanPending
                ? deviceIdentity
                  ? "Finding accessory"
                  : "Finding item"
                : deviceIdentity
                  ? "Scan accessory barcode with camera"
                  : "Scan barcode with camera"
            }
            aria-haspopup="dialog"
            aria-expanded={cameraOpen}
            disabled={scanPending || addPending}
            onClick={() => onCameraOpenChange(true)}
          >
            {scanPending ? (
              <Spinner aria-hidden="true" />
            ) : (
              <HugeiconsIcon icon={BarcodeScanIcon} aria-hidden="true" />
            )}
          </InputGroupButton>
        </InputGroupAddon>
      </InputGroup>
      {error ? (
        <FieldError id="sell-barcode-scan-note">{error}</FieldError>
      ) : (
        <FieldDescription id="sell-barcode-scan-note">
          Scan or type the barcode and press Enter to pick the{" "}
          {deviceIdentity ? "accessory" : "item"}. A scanner ends each code with
          the key chosen in Settings → Printer and scanner.
        </FieldDescription>
      )}
      {cameraOpen ? (
        <IdentifierCameraScanner
          title={deviceIdentity ? "Scan accessory barcode" : "Scan barcode"}
          description="Point the camera at the barcode on the box."
          onOpenChange={onCameraOpenChange}
          onScan={onCameraScan}
        />
      ) : null}
    </Field>
  )
}
