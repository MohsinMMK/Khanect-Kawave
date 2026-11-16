import { toast } from "@/lib/toast"

import { labelCodeOf, type LabelCode } from "@/lib/label-codes"

/** The identifiers a box label read gives a device's fields. */
type BoxLabelRead = {
  /** IMEI 1 and IMEI 2; IMEI 2 is blank on a one-IMEI label. */
  imeis?: { first: string; second: string }
  serial?: string
}

const NOTHING_READ = {
  both: "No IMEI or serial number was read. Scan the IMEI barcode on its own.",
  imei: "No IMEI was read. Scan the IMEI barcode on its own.",
  serial: "No serial number was read. Scan the serial barcode on its own.",
} as const

/**
 * Reads the IMEIs and serial a box label carries, for the fields a device
 * takes (`wants`). IMEI 2 comes back blank on a one-IMEI label, so it never
 * keeps the earlier phone's. Says so and returns null when the label held
 * none of them. Direct purchases, order receiving and trade-ins share it.
 */
export function readBoxLabel(
  codes: readonly LabelCode[],
  wants: keyof typeof NOTHING_READ
): BoxLabelRead | null {
  const first = wants === "serial" ? null : labelCodeOf(codes, "imei", 0)
  const serial = wants === "imei" ? null : labelCodeOf(codes, "serial")
  if (!first && !serial) {
    toast.error(NOTHING_READ[wants])
    return null
  }
  return {
    imeis: first
      ? { first, second: labelCodeOf(codes, "imei", 1) ?? "" }
      : undefined,
    serial: serial ?? undefined,
  }
}
