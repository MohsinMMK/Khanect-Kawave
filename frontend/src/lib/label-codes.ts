/**
 * Codes read from a phone box or device label, and what each one is. A box
 * label carries several barcodes side by side: IMEI 1 and IMEI 2 on a
 * dual-SIM phone, the retail barcode, the serial number, the part or model
 * number and sometimes the eSIM's EID. The camera reads them in any order;
 * these helpers name and sort them so each lands in the right field.
 */

/** A 15-digit IMEI whose last digit is its Luhn check digit. */
export function isValidImei(code: string): boolean {
  if (!/^\d{15}$/.test(code)) return false
  let sum = 0
  for (let index = 0; index < code.length; index += 1) {
    // Counting from the check digit on the right, every second digit doubles.
    let digit = Number(code[code.length - 1 - index])
    if (index % 2 === 1) {
      digit *= 2
      if (digit > 9) digit -= 9
    }
    sum += digit
  }
  return sum % 10 === 0
}

/**
 * A retail barcode (GTIN-8, UPC-A, EAN-13 or GTIN-14) with a valid check
 * digit, which outside sources may know. A shop's own codes are never sent.
 */
export function isRetailBarcode(code: string): boolean {
  if (!/^(?:\d{8}|\d{12,14})$/.test(code)) return false
  let sum = 0
  // From the right, after the check digit: weights 3, 1, 3, 1…
  for (let index = 1; index < code.length; index += 1) {
    const digit = Number(code[code.length - 1 - index])
    sum += index % 2 === 1 ? digit * 3 : digit
  }
  return (10 - (sum % 10)) % 10 === Number(code[code.length - 1])
}

/** An eSIM's 32-digit EID, whose number leaves 1 when divided by 97. */
function isEid(code: string): boolean {
  return /^\d{32}$/.test(code) && BigInt(code) % 97n === 1n
}

export type LabelCodeKind =
  | "imei"
  | "barcode"
  | "serial"
  | "part"
  | "eid"
  | "other"

export type LabelCode = { kind: LabelCodeKind; value: string }

/**
 * What one scanned code is. Apple prints the serial as "S" and the part
 * number as "1P" in front of the value; both are dropped. A code that fits
 * nothing known is kept as "other" so staff still see it.
 */
export function classifyLabelCode(text: string): LabelCode | null {
  const value = text.trim()
  if (!value) return null
  const part = /^1P([A-Z0-9][A-Z0-9/-]{2,30})$/i.exec(value)
  if (part) return { kind: "part", value: part[1] }
  if (isValidImei(value)) return { kind: "imei", value }
  if (isEid(value)) return { kind: "eid", value }
  if (isRetailBarcode(value)) return { kind: "barcode", value }
  const apple = /^S([A-Z0-9]{10,14})$/.exec(value)
  if (apple) return { kind: "serial", value: apple[1] }
  // A model number such as "SM-S931B/DS" or "MYMJ3AA/A".
  if (/^[A-Z0-9]{2,}[-/][A-Z0-9/-]+$/i.test(value) && /[A-Z]/i.test(value))
    return { kind: "part", value }
  if (
    /^[A-Z0-9]{8,20}$/i.test(value) &&
    /\d/.test(value) &&
    /[A-Z]/i.test(value)
  )
    return { kind: "serial", value }
  return { kind: "other", value }
}

/** One code as the camera keeps seeing it. */
export type LabelSighting = LabelCode & {
  /** How many frames read it. One read can be a misread; two are trusted. */
  seen: number
  /** How far down the label it sits, 0 at the top, when the reader says. */
  top: number | null
  /** The order it was first read in. */
  first: number
}

/** Frames that must read a code before it is listed. */
export const LABEL_SIGHTINGS = 2

/** Adds one read to the sightings, by value. */
export function addLabelSighting(
  sightings: readonly LabelSighting[],
  text: string,
  top: number | null
): LabelSighting[] {
  const code = classifyLabelCode(text)
  if (!code) return [...sightings]
  const known = sightings.find((sighting) => sighting.value === code.value)
  if (!known)
    return [...sightings, { ...code, seen: 1, top, first: sightings.length }]
  return sightings.map((sighting) =>
    sighting === known
      ? { ...sighting, seen: sighting.seen + 1, top: top ?? sighting.top }
      : sighting
  )
}

const KIND_ORDER: readonly LabelCodeKind[] = [
  "imei",
  "barcode",
  "serial",
  "part",
  "eid",
  "other",
]

/**
 * The codes read often enough to trust, sorted the way a form takes them:
 * IMEIs first, the higher one on the label as IMEI 1 (the order they were
 * read in when the reader gives no position), then barcode, serial, part
 * number, EID and anything else.
 */
export function trustedLabelCodes(
  sightings: readonly LabelSighting[]
): LabelCode[] {
  return sightings
    .filter((sighting) => sighting.seen >= LABEL_SIGHTINGS)
    .toSorted(
      (a, b) =>
        KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) ||
        (a.top !== null && b.top !== null ? a.top - b.top : 0) ||
        a.first - b.first
    )
    .map(({ kind, value }) => ({ kind, value }))
}

/** What staff see for each code: "IMEI 1", "IMEI 2", "Barcode"… */
export function labelCodeNames(codes: readonly LabelCode[]): string[] {
  const imeis = codes.filter((code) => code.kind === "imei").length
  let imei = 0
  return codes.map((code) => {
    if (code.kind === "imei") {
      imei += 1
      return imeis > 1 ? `IMEI ${imei}` : "IMEI"
    }
    return {
      barcode: "Barcode",
      serial: "Serial number",
      part: "Part number",
      eid: "EID",
      other: "Other code",
    }[code.kind]
  })
}

/** The first code of a kind, or the IMEI at `index` (0 for IMEI 1). */
export function labelCodeOf(
  codes: readonly LabelCode[],
  kind: LabelCodeKind,
  index = 0
): string | null {
  return codes.filter((code) => code.kind === kind)[index]?.value ?? null
}
