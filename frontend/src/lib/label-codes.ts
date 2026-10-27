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
 * A retail barcode (GTIN-8, UPC-A or EAN-13) with a valid check digit, which
 * outside sources may know. A shop's own codes are never sent. A 14-digit
 * code is none of these: it may be an IMEI missing its check digit.
 */
export function isRetailBarcode(code: string): boolean {
  if (!/^(?:\d{8}|\d{12,13})$/.test(code)) return false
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
  /**
   * Its place in the list, lowest first. It starts as the order the code was
   * first read in; a frame that shows two codes of a kind together puts them
   * in the order they sit on the label (see `addLabelFrame`).
   */
  order: number
}

/** One code a frame read, and how far down the frame it sits if known. */
export type LabelRead = {
  text: string
  /** 0 at the top of the frame, 1 at the bottom; null when the reader can't say. */
  top: number | null
}

/** Frames that must read a code before it is listed. */
export const LABEL_SIGHTINGS = 2

const KIND_ORDER: readonly LabelCodeKind[] = [
  "imei",
  "barcode",
  "serial",
  "part",
  "eid",
  "other",
]

/**
 * Adds what one camera frame read to the sightings, by value. Heights are
 * only comparable inside a frame, because the camera moves between frames,
 * so only codes of one kind that a single frame shows together can be put in
 * label order; the order they were first read in is kept until then, and
 * kept after, however the camera pans.
 */
export function addLabelFrame(
  sightings: readonly LabelSighting[],
  reads: readonly LabelRead[]
): LabelSighting[] {
  const next = sightings.map((sighting) => ({ ...sighting }))
  const inFrame = new Set<string>()
  const tops = new Map<string, number>()
  for (const { text, top } of reads) {
    const code = classifyLabelCode(text)
    // A frame counts a code once, however many times it shows it.
    if (!code || inFrame.has(code.value)) continue
    inFrame.add(code.value)
    const known = next.find((sighting) => sighting.value === code.value)
    if (known) known.seen += 1
    else next.push({ ...code, seen: 1, order: next.length })
    if (top !== null) tops.set(code.value, top)
  }
  const topOf = (sighting: LabelSighting) => tops.get(sighting.value) ?? 0
  for (const kind of KIND_ORDER) {
    const together = next.filter(
      (sighting) => sighting.kind === kind && tops.has(sighting.value)
    )
    if (together.length < 2) continue
    // The places these codes held, handed out again from the top down.
    const places = together
      .map((sighting) => sighting.order)
      .toSorted((a, b) => a - b)
    together
      .toSorted((a, b) => topOf(a) - topOf(b))
      .forEach((sighting, index) => {
        sighting.order = places[index]
      })
  }
  return next
}

/**
 * The codes read often enough to trust, sorted the way a form takes them:
 * IMEIs first, the higher one on the label as IMEI 1 (the order they were
 * read in until a frame shows both), then barcode, serial, part number, EID
 * and anything else.
 */
export function trustedLabelCodes(
  sightings: readonly LabelSighting[]
): LabelCode[] {
  return sightings
    .filter((sighting) => sighting.seen >= LABEL_SIGHTINGS)
    .toSorted(
      (a, b) =>
        KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) ||
        a.order - b.order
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
