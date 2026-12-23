import { useState, type ReactElement } from "react"
import { BarcodeScanIcon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import { InputGroupButton } from "@/components/ui/input-group"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { IdentifierCameraScanner } from "@/features/sell/identifier-camera-scanner"

/**
 * The camera beside a field that takes a scanned code: a handheld scanner
 * types into the field, this reads the same code with the phone's camera, a
 * laptop's or a webcam. The code goes to `onScan`; nothing is saved here.
 */
export function ScanCameraButton({
  label = "Scan IMEI or serial with camera",
  title = "Scan IMEI or serial",
  description = "Point the camera at the barcode on the device or its box.",
  onScan,
  disabled = false,
  button = <InputGroupButton type="button" size="icon-sm" variant="ghost" />,
}: {
  /** Names the button. The words are for a device unless told otherwise. */
  label?: string
  title?: string
  description?: string
  onScan: (code: string) => void
  disabled?: boolean
  /** The button itself, where it sits outside an input group. */
  button?: ReactElement
}) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Tooltip>
        <TooltipTrigger
          render={button}
          aria-label={label}
          aria-haspopup="dialog"
          aria-expanded={open}
          disabled={disabled}
          onClick={() => setOpen(true)}
        >
          <HugeiconsIcon icon={BarcodeScanIcon} aria-hidden="true" />
        </TooltipTrigger>
        <TooltipContent>{label}</TooltipContent>
      </Tooltip>
      {open ? (
        <IdentifierCameraScanner
          title={title}
          description={description}
          onOpenChange={setOpen}
          onScan={onScan}
        />
      ) : null}
    </>
  )
}
