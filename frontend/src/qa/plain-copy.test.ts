import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import {
  createScanner,
  type Scanner,
  SyntaxKind,
} from "typescript/unstable/ast"
import { describe, expect, it } from "vite-plus/test"

/**
 * FU-07 rendered-copy guard: staff screens must use plain words, never
 * technical wording such as "server default" or raw "idempotency". It
 * tokenizes every user-visible source string under frontend/src with the
 * TypeScript scanner from devDependencies (`typescript/unstable/ast`, whose
 * `SyntaxKind` member names differ from the classic API) and matches whole
 * words only.
 *
 * How it stays precise:
 * - test files (*.test.*, *.spec.*) and generated files never count;
 * - comments are trivia to the scanner, so a `//` inside a URL or a message
 *   never hides (or creates) a hit;
 * - `import`/`export` specifiers, `enum`/`interface`/type-alias bodies,
 *   property keys and comparison-only literals (`===`, `!==`, `case`,
 *   `.includes(...)`) never count;
 * - identifiers never count (`serverWork`, `const server`);
 * - a hit inside a larger identifier never counts (`idempotency_key`,
 *   `newIdempotencyKey`, `"idempotency_mismatch"`, `held_cart`).
 * Multi-word phrases also match their plural ("Held carts", "cash sessions").
 * JsxText is matched with whitespace normalised, so copy split across source
 * lines is still caught. `.ts` files never parse JSX, so a type assertion
 * such as `<string>value` stays code; `.tsx` files do.
 */

const BANNED_PHRASES: readonly string[] = [
  "server default",
  "Server role",
  "Server document",
  "Server Qatar",
  "idempotency",
  "provisional",
  "Review before post",
  "held cart",
  "cash session",
  "Server truth",
  "server session",
  "server",
  "Commit import",
  "Retry original request",
  "Check before posting",
  "Earliest allowed date",
]

/**
 * Shop words from the plain-language glossary (DESIGN.md "Words we use").
 * Staff screens use the new name; Accounting screens (`features/accounting/`)
 * are exempt because accountants work in these terms.
 */
const STAFF_ONLY_PHRASES: readonly string[] = [
  "Quotation",
  "Stocktake",
  "Cash shift",
  "Cash movement",
  "Tender",
  "Serialized variant",
  "Quantity variant",
  "Sellable option",
  "Individual buyback",
  "Lot tracking",
  "Lots & expiry",
  "Supplier lot",
  "Reverse invoice",
  "Command palette",
  "Party ID",
  "Add party",
  "Stock movements",
  "Return hold",
  "Hold stock",
  "Stock holds",
  "Till & clearing",
  "Card settlement",
  "Estimated gross",
  "Transaction date",
  "Recorded at (Qatar)",
  "Approve and post",
  "Issue quotation",
  "Issue revision",
  "Record acceptance",
  // October 2026 plain-copy review.
  "artifact",
  "SKU",
  "trim",
  "Daily reconciliation",
  "Historical reason",
  "Cancel draft",
  "Cancel record",
  "Removed from stock",
  "Device without identifier",
  "Legacy unattributed",
  "Billed company",
  "Reorder policy",
  "purchase reader",
  "New quotations",
  "Draft — not issued",
  "Origin document",
  "Item ID",
  "Device ID",
  "User disabled",
  "Only saved invoices",
  "Shop admin",
  "Exact device ID",
  "Live conditions",
  "Refresh current conditions",
  "Current catalog differs",
  "Paid from this entry",
  "Paid to this entry",
  "Promotion review changed",
  "Partly fulfilled",
  "Add model and options",
  "Customer PO",
  "Stock precision",
  // October 2026 browser check.
  "Sell › Held",
  "configured Enter or Tab suffix",
  "Manufacturer scope",
  "Start new draft",
  "Start draft at current location",
  "Stock count correction",
  "record the expected stock",
  "Post a pilot",
  "audit row(s)",
  "serialized variant(s)",
  "Not covered by this checklist",
  "Create user",
  "Review user",
  "snapshot version",
  "Record supplier payment",
  "Cash received QAR",
  "Receive money",
  "Send money",
  "Till and card payouts",
  "does not close the accounting period",
]

const ACCOUNTING_SCREENS = /^features[\\/]accounting[\\/]/

function isWordChar(value: string | undefined): boolean {
  return value !== undefined && /[A-Za-z0-9_$]/.test(value)
}

/** Whole-word (plus plural) matches of every banned phrase, in phrase order. */
function matchPhrases(
  text: string,
  phrases: readonly string[] = BANNED_PHRASES
): string[] {
  const found: string[] = []
  const lower = text.toLowerCase()
  for (const phrase of phrases) {
    const wanted = phrase.toLowerCase()
    let at = lower.indexOf(wanted)
    while (at !== -1) {
      const after = text[at + wanted.length]
      const plural =
        phrase.includes(" ") &&
        after === "s" &&
        !isWordChar(text[at + wanted.length + 1])
      if (!isWordChar(text[at - 1]) && (!isWordChar(after) || plural)) {
        found.push(phrase)
        break
      }
      at = lower.indexOf(wanted, at + 1)
    }
  }
  return found
}

type CopyHit = {
  file: string
  line: number
  phrase: string
  text: string
}

interface CopyToken {
  kind: SyntaxKind
  start: number
  end: number
  text: string
  /** Scanner-decoded value (escapes resolved) for string/template tokens. */
  value: string
}

function isStringPart(kind: SyntaxKind): boolean {
  return (
    kind === SyntaxKind.StringLiteral ||
    kind === SyntaxKind.NoSubstitutionTemplateLiteral ||
    kind === SyntaxKind.TemplateHead ||
    kind === SyntaxKind.TemplateMiddle ||
    kind === SyntaxKind.TemplateTail
  )
}

/**
 * Tokenizes with the real TypeScript scanner: strings stay atomic (a `//`
 * inside a URL never starts a comment), comments vanish as trivia, and
 * template substitutions are re-scanned so each cooked chunk is exact.
 */
function pullTokens(source: string): CopyToken[] {
  const scanner: Scanner = createScanner(true)
  scanner.setText(source)
  const tokens: CopyToken[] = []
  // Brace/paren/bracket levels where each open `${ ... }` substitution
  // started. A `}` closes a substitution exactly when all three levels are
  // back at the head's levels; anything else is an ordinary close brace.
  const templateStack: Array<{
    brace: number
    paren: number
    bracket: number
  }> = []
  let brace = 0
  let paren = 0
  let bracket = 0
  const levels = (): { brace: number; paren: number; bracket: number } => ({
    brace,
    paren,
    bracket,
  })
  while (true) {
    const kind = scanner.scan()
    if (kind === SyntaxKind.EndOfFile) break
    const start = scanner.getTokenStart()
    const text = scanner.getTokenText()
    if (text.length === 0) {
      // Defensive: the scanner can stall with a zero-width token (for
      // example a bare `#` inside JSX text, which is not a private
      // identifier). Skip one character so the scan always moves forward;
      // source slices used for JsxText still cover the skipped character.
      scanner.setText(source, start + 1)
      continue
    }
    tokens.push({
      kind,
      start,
      end: start + text.length,
      text,
      value: scanner.getTokenValue(),
    })
    if (
      kind === SyntaxKind.OpenBraceToken ||
      kind === SyntaxKind.OpenParenToken ||
      kind === SyntaxKind.OpenBracketToken
    ) {
      if (kind === SyntaxKind.OpenBraceToken) brace += 1
      else if (kind === SyntaxKind.OpenParenToken) paren += 1
      else bracket += 1
    } else if (
      kind === SyntaxKind.CloseBraceToken ||
      kind === SyntaxKind.CloseParenToken ||
      kind === SyntaxKind.CloseBracketToken
    ) {
      const head = templateStack[templateStack.length - 1]
      if (
        kind === SyntaxKind.CloseBraceToken &&
        head !== undefined &&
        head.brace === brace &&
        head.paren === paren &&
        head.bracket === bracket
      ) {
        // Closes the `${ ... }` substitution: the `{` lived inside the
        // template head token, so levels stay put while the template text
        // (which may itself hold `{`/`}` characters) is re-scanned.
        templateStack.pop()
        // The re-scanned template token starts at this same `}`, so drop the
        // plain close brace; keeping both would unbalance brace matching for
        // an enclosing JSX attribute such as {`id-${value}`}.
        tokens.pop()
        const resumed = scanner.reScanTemplateToken(false)
        const resumedStart = scanner.getTokenStart()
        const resumedText = scanner.getTokenText()
        tokens.push({
          kind: resumed,
          start: resumedStart,
          end: resumedStart + resumedText.length,
          text: resumedText,
          value: scanner.getTokenValue(),
        })
        if (resumed === SyntaxKind.TemplateMiddle) templateStack.push(levels())
      } else if (kind === SyntaxKind.CloseBraceToken) {
        brace -= 1
      } else if (kind === SyntaxKind.CloseParenToken) {
        paren -= 1
      } else {
        bracket -= 1
      }
    } else if (kind === SyntaxKind.TemplateHead) {
      templateStack.push(levels())
    }
  }
  return tokens
}

function lineStarts(source: string): number[] {
  const starts = [0]
  for (let i = 0; i < source.length; i++) {
    if (source.charCodeAt(i) === 10) starts.push(i + 1)
  }
  return starts
}

function lineAt(starts: number[], pos: number): number {
  let low = 0
  let high = starts.length - 1
  while (low < high) {
    const mid = (low + high + 1) >> 1
    if (starts[mid] <= pos) low = mid
    else high = mid - 1
  }
  return low + 1
}

/**
 * Token kinds that never appear raw inside a JSX tag: reaching one while
 * scanning attributes (for example the `,` of an arrow-function generic such
 * as `<T,>`) proves the `<` opened code, not an element.
 */
const TAG_BAIL: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.CommaToken,
  SyntaxKind.SemicolonToken,
  SyntaxKind.OpenParenToken,
  SyntaxKind.CloseParenToken,
  SyntaxKind.EqualsGreaterThanToken,
  SyntaxKind.GreaterThanEqualsToken,
  SyntaxKind.QuestionToken,
  SyntaxKind.QuestionDotToken,
])

/** Token kinds after which `<` cannot open a JSX element in valid code. */
const NON_JSX_PREV: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.Identifier,
  SyntaxKind.PrivateIdentifier,
  SyntaxKind.StringLiteral,
  SyntaxKind.NoSubstitutionTemplateLiteral,
  SyntaxKind.TemplateTail,
  SyntaxKind.NumericLiteral,
  SyntaxKind.BigIntLiteral,
  SyntaxKind.CloseParenToken,
  SyntaxKind.CloseBracketToken,
  SyntaxKind.ThisKeyword,
  SyntaxKind.TrueKeyword,
  SyntaxKind.FalseKeyword,
  SyntaxKind.NullKeyword,
  SyntaxKind.SuperKeyword,
])

class CopyScan {
  private readonly skipped = new Set<number>()
  readonly hits: CopyHit[] = []

  private readonly file: string
  private readonly source: string
  private readonly tokens: CopyToken[]
  private readonly starts: number[]
  private readonly isTsx: boolean

  constructor(file: string, source: string, isTsx: boolean) {
    this.file = file
    this.source = source
    this.tokens = pullTokens(source)
    this.starts = lineStarts(source)
    this.isTsx = isTsx
  }

  run(): CopyHit[] {
    this.markSkippedRanges()
    this.walkCode()
    return this.hits
  }

  private markStrings(from: number, to: number): void {
    for (let i = from; i <= to && i < this.tokens.length; i++) {
      if (isStringPart(this.tokens[i].kind)) this.skipped.add(i)
    }
  }

  /** Index of the token closing the opener at `from`, or -1. */
  private matchClose(from: number): number {
    const open = this.tokens[from]
    if (open === undefined) return -1
    const closeKind =
      open.kind === SyntaxKind.OpenBraceToken
        ? SyntaxKind.CloseBraceToken
        : open.kind === SyntaxKind.OpenParenToken
          ? SyntaxKind.CloseParenToken
          : open.kind === SyntaxKind.OpenBracketToken
            ? SyntaxKind.CloseBracketToken
            : undefined
    if (closeKind === undefined) return -1
    let depth = 0
    for (let i = from; i < this.tokens.length; i++) {
      const kind = this.tokens[i].kind
      if (kind === open.kind) depth += 1
      else if (kind === closeKind) {
        depth -= 1
        if (depth === 0) return i
      }
    }
    return -1
  }

  /** True when a newline sits between tokens `a` and `b`. */
  private newlineBetween(a: number, b: number): boolean {
    const first = this.tokens[a]
    const second = this.tokens[b]
    if (first === undefined || second === undefined) return true
    return lineAt(this.starts, second.start) > lineAt(this.starts, first.end)
  }

  private isFromKeyword(index: number): boolean {
    const token = this.tokens[index]
    return (
      token !== undefined &&
      (token.kind === SyntaxKind.FromKeyword ||
        (token.kind === SyntaxKind.Identifier && token.text === "from"))
    )
  }

  private isTypeKeyword(index: number): boolean {
    const token = this.tokens[index]
    return (
      token !== undefined &&
      (token.kind === SyntaxKind.TypeKeyword ||
        (token.kind === SyntaxKind.Identifier && token.text === "type"))
    )
  }

  /**
   * End index (inclusive) of an `import`/`export ... from "specifier"` tail
   * searched from `from`. The tail closes at `;`, else (this repo omits
   * semicolons) at the end of the specifier's line, stretched through an
   * `assert`/`with` clause when one follows on the next tokens.
   */
  private moduleTailEnd(from: number): number {
    const tokens = this.tokens
    let brace = 0
    let paren = 0
    let bracket = 0
    const atZero = (): boolean => brace === 0 && paren === 0 && bracket === 0
    for (let j = from; j < tokens.length; j++) {
      const kind = tokens[j].kind
      if (
        kind === SyntaxKind.OpenBraceToken ||
        kind === SyntaxKind.OpenParenToken ||
        kind === SyntaxKind.OpenBracketToken
      ) {
        if (kind === SyntaxKind.OpenBraceToken) brace += 1
        else if (kind === SyntaxKind.OpenParenToken) paren += 1
        else bracket += 1
      } else if (
        kind === SyntaxKind.CloseBraceToken ||
        kind === SyntaxKind.CloseParenToken ||
        kind === SyntaxKind.CloseBracketToken
      ) {
        if (kind === SyntaxKind.CloseBraceToken) brace -= 1
        else if (kind === SyntaxKind.CloseParenToken) paren -= 1
        else bracket -= 1
      } else if (kind === SyntaxKind.SemicolonToken && atZero()) {
        return j
      } else if (
        this.isFromKeyword(j) &&
        atZero() &&
        isStringPart(tokens[j + 1]?.kind ?? SyntaxKind.Unknown)
      ) {
        let end = j + 1
        const clause = tokens[j + 2]
        if (
          clause !== undefined &&
          (clause.text === "assert" || clause.text === "with") &&
          tokens[j + 3]?.kind === SyntaxKind.OpenBraceToken
        ) {
          const close = this.matchClose(j + 3)
          end = close === -1 ? j + 2 : close
        }
        if (
          tokens[end + 1]?.kind === SyntaxKind.SemicolonToken &&
          !this.newlineBetween(end, end + 1)
        ) {
          end += 1
        }
        return end
      } else if (isStringPart(kind) && atZero() && !this.fromSeen(from, j)) {
        // A bare `import "specifier"`: no `from` precedes it.
        let end = j
        if (
          tokens[end + 1]?.kind === SyntaxKind.SemicolonToken &&
          !this.newlineBetween(end, end + 1)
        ) {
          end += 1
        }
        return end
      }
    }
    return tokens.length - 1
  }

  /**
   * End index (inclusive) of an `import Name = ...` statement searched from
   * the `import` at `from`: `;` at depth 0, else the end of the first
   * string's line (the `require("specifier")` form lives on one line).
   */
  private importEqualsEnd(from: number): number {
    const tokens = this.tokens
    let brace = 0
    let paren = 0
    let bracket = 0
    let stringLine = -1
    for (let j = from; j < tokens.length; j++) {
      const kind = tokens[j].kind
      if (
        kind === SyntaxKind.OpenBraceToken ||
        kind === SyntaxKind.OpenParenToken ||
        kind === SyntaxKind.OpenBracketToken
      ) {
        if (kind === SyntaxKind.OpenBraceToken) brace += 1
        else if (kind === SyntaxKind.OpenParenToken) paren += 1
        else bracket += 1
      } else if (
        kind === SyntaxKind.CloseBraceToken ||
        kind === SyntaxKind.CloseParenToken ||
        kind === SyntaxKind.CloseBracketToken
      ) {
        if (kind === SyntaxKind.CloseBraceToken) brace -= 1
        else if (kind === SyntaxKind.CloseParenToken) paren -= 1
        else bracket -= 1
      } else if (
        kind === SyntaxKind.SemicolonToken &&
        brace === 0 &&
        paren === 0 &&
        bracket === 0
      ) {
        return j
      }
      if (stringLine === -1) {
        if (isStringPart(kind)) {
          stringLine = lineAt(this.starts, tokens[j].start)
        }
      } else if (lineAt(this.starts, tokens[j].start) > stringLine) {
        return j - 1
      }
    }
    return tokens.length - 1
  }

  private fromSeen(from: number, before: number): boolean {
    for (let j = from; j < before; j++) {
      if (this.isFromKeyword(j)) return true
    }
    return false
  }

  private static readonly ALIAS_CONTINUATION: ReadonlySet<SyntaxKind> = new Set(
    [
      SyntaxKind.BarToken,
      SyntaxKind.AmpersandToken,
      SyntaxKind.CommaToken,
      SyntaxKind.EqualsToken,
      SyntaxKind.OpenParenToken,
      SyntaxKind.OpenBracketToken,
      SyntaxKind.OpenBraceToken,
      SyntaxKind.ColonToken,
      SyntaxKind.QuestionToken,
      SyntaxKind.LessThanToken,
    ]
  )

  private static readonly ALIAS_CONTINUATION_WORDS: ReadonlySet<string> =
    new Set(["extends", "keyof", "infer"])

  private static readonly ALIAS_NEXT_LINE_START: ReadonlySet<SyntaxKind> =
    new Set([
      SyntaxKind.BarToken,
      SyntaxKind.AmpersandToken,
      SyntaxKind.QuestionToken,
      SyntaxKind.ColonToken,
    ])

  /**
   * End index (inclusive) of a `type Name ... = ...` alias body searched
   * from `from` (the alias keyword). The body closes at `;`, else at the end
   * of a line that neither stays inside grouping nor ends (or resumes) with
   * a type continuation.
   */
  private aliasEnd(from: number): number {
    const tokens = this.tokens
    let brace = 0
    let paren = 0
    let bracket = 0
    let angle = 0
    for (let j = from; j < tokens.length; j++) {
      const kind = tokens[j].kind
      if (
        kind === SyntaxKind.OpenBraceToken ||
        kind === SyntaxKind.OpenParenToken ||
        kind === SyntaxKind.OpenBracketToken
      ) {
        if (kind === SyntaxKind.OpenBraceToken) brace += 1
        else if (kind === SyntaxKind.OpenParenToken) paren += 1
        else bracket += 1
      } else if (
        kind === SyntaxKind.CloseBraceToken ||
        kind === SyntaxKind.CloseParenToken ||
        kind === SyntaxKind.CloseBracketToken
      ) {
        if (kind === SyntaxKind.CloseBraceToken) brace -= 1
        else if (kind === SyntaxKind.CloseParenToken) paren -= 1
        else bracket -= 1
      } else if (kind === SyntaxKind.LessThanToken) {
        angle += 1
      } else if (kind === SyntaxKind.GreaterThanToken) {
        angle -= 1
      }
      const grouped = brace !== 0 || paren !== 0 || bracket !== 0 || angle !== 0
      if (kind === SyntaxKind.SemicolonToken && !grouped) return j
      if (!grouped && this.newlineBetween(j, j + 1)) {
        const endsOpen =
          CopyScan.ALIAS_CONTINUATION.has(kind) ||
          CopyScan.ALIAS_CONTINUATION_WORDS.has(tokens[j].text)
        const resumesOpen = CopyScan.ALIAS_NEXT_LINE_START.has(
          tokens[j + 1]?.kind ?? SyntaxKind.Unknown
        )
        if (!endsOpen && !resumesOpen) return j
      }
    }
    return tokens.length - 1
  }

  private markBlockBody(keywordIndex: number): void {
    let depth = 0
    for (let j = keywordIndex + 1; j < this.tokens.length; j++) {
      const kind = this.tokens[j].kind
      if (
        kind === SyntaxKind.OpenBraceToken ||
        kind === SyntaxKind.OpenParenToken ||
        kind === SyntaxKind.OpenBracketToken
      ) {
        if (kind === SyntaxKind.OpenBraceToken && depth === 0) {
          const close = this.matchClose(j)
          if (close !== -1) this.markStrings(keywordIndex, close)
          return
        }
        depth += 1
      } else if (
        kind === SyntaxKind.CloseBraceToken ||
        kind === SyntaxKind.CloseParenToken ||
        kind === SyntaxKind.CloseBracketToken
      ) {
        depth -= 1
      } else if (kind === SyntaxKind.SemicolonToken && depth === 0) {
        return
      }
    }
  }

  /** Index of the opener matching the closer at `closeIndex`, or -1. */
  private matchOpen(closeIndex: number): number {
    const close = this.tokens[closeIndex]
    if (close === undefined) return -1
    const openKind =
      close.kind === SyntaxKind.CloseBraceToken
        ? SyntaxKind.OpenBraceToken
        : close.kind === SyntaxKind.CloseParenToken
          ? SyntaxKind.OpenParenToken
          : close.kind === SyntaxKind.CloseBracketToken
            ? SyntaxKind.OpenBracketToken
            : undefined
    if (openKind === undefined) return -1
    let depth = 0
    for (let i = closeIndex; i >= 0; i--) {
      const kind = this.tokens[i].kind
      if (kind === close.kind) depth += 1
      else if (kind === openKind) {
        depth -= 1
        if (depth === 0) return i
      }
    }
    return -1
  }

  /**
   * Marks string/template tokens that are never rendered copy: module
   * specifiers, type bodies, property keys and comparison-only literals.
   */
  private markSkippedRanges(): void {
    const tokens = this.tokens
    for (let i = 0; i < tokens.length; i++) {
      const token = tokens[i]
      if (token.kind === SyntaxKind.ImportKeyword) {
        const next = tokens[i + 1]
        if (next?.kind === SyntaxKind.OpenParenToken) {
          const close = this.matchClose(i + 1)
          if (close !== -1) this.markStrings(i, close)
        } else if (
          next?.kind === SyntaxKind.EqualsToken &&
          tokens[i + 2]?.kind !== undefined
        ) {
          // `import Name = require("specifier")`: the statement ends at `;`
          // or, without semicolons, at the end of the specifier's line.
          const end = this.importEqualsEnd(i)
          this.markStrings(i, end)
        } else {
          this.markStrings(i, this.moduleTailEnd(i + 1))
        }
      } else if (token.kind === SyntaxKind.ExportKeyword) {
        let list = i + 1
        if (this.isTypeKeyword(list)) list += 1
        const head = tokens[list]
        if (
          head?.kind === SyntaxKind.AsteriskToken ||
          (head === undefined ? false : this.isFromKeyword(list))
        ) {
          this.markStrings(i, this.moduleTailEnd(list))
        } else if (head?.kind === SyntaxKind.OpenBraceToken) {
          const close = this.matchClose(list)
          if (close === -1) {
            this.markStrings(i, this.moduleTailEnd(list))
          } else if (this.isFromKeyword(close + 1)) {
            this.markStrings(i, this.moduleTailEnd(close + 1))
          } else {
            this.markStrings(i, close)
          }
        } else if (
          this.isTypeKeyword(i + 1) &&
          tokens[i + 2]?.kind === SyntaxKind.Identifier &&
          (tokens[i + 3]?.kind === SyntaxKind.EqualsToken ||
            tokens[i + 3]?.kind === SyntaxKind.LessThanToken)
        ) {
          this.markStrings(i, this.aliasEnd(i))
        }
      } else if (
        token.kind === SyntaxKind.EnumKeyword ||
        token.kind === SyntaxKind.InterfaceKeyword
      ) {
        this.markBlockBody(i)
      } else if (
        token.text === "module" &&
        tokens[i - 1]?.text === "declare" &&
        isStringPart(tokens[i + 1]?.kind ?? SyntaxKind.Unknown)
      ) {
        // `declare module "specifier" { ... }`: neither the name nor the
        // ambient body is rendered copy.
        this.skipped.add(i + 1)
        if (tokens[i + 2]?.kind === SyntaxKind.OpenBraceToken) {
          const close = this.matchClose(i + 2)
          if (close !== -1) this.markStrings(i + 2, close)
        }
      } else if (
        this.isTypeKeyword(i) &&
        tokens[i + 1]?.kind === SyntaxKind.Identifier &&
        (tokens[i + 2]?.kind === SyntaxKind.EqualsToken ||
          tokens[i + 2]?.kind === SyntaxKind.LessThanToken)
      ) {
        this.markStrings(i, this.aliasEnd(i))
      } else if (token.kind === SyntaxKind.CaseKeyword) {
        let depth = 0
        for (let j = i + 1; j < tokens.length; j++) {
          const kind = tokens[j].kind
          if (
            kind === SyntaxKind.OpenBraceToken ||
            kind === SyntaxKind.OpenParenToken ||
            kind === SyntaxKind.OpenBracketToken
          ) {
            depth += 1
          } else if (
            kind === SyntaxKind.CloseBraceToken ||
            kind === SyntaxKind.CloseParenToken ||
            kind === SyntaxKind.CloseBracketToken
          ) {
            depth -= 1
          } else if (kind === SyntaxKind.ColonToken && depth === 0) {
            this.markStrings(i + 1, j)
            break
          }
        }
      } else if (
        token.kind === SyntaxKind.Identifier &&
        token.text === "includes" &&
        tokens[i - 1]?.kind === SyntaxKind.DotToken &&
        tokens[i + 1]?.kind === SyntaxKind.OpenParenToken
      ) {
        const close = this.matchClose(i + 1)
        if (close !== -1) this.markStrings(i + 1, close)
        if (tokens[i - 2]?.kind === SyntaxKind.CloseBracketToken) {
          const open = this.matchOpen(i - 2)
          if (open !== -1) this.markStrings(open, i - 2)
        }
      } else if (isStringPart(token.kind)) {
        const prev = tokens[i - 1]
        const next = tokens[i + 1]
        const strictEquals =
          prev?.kind === SyntaxKind.EqualsEqualsEqualsToken ||
          prev?.kind === SyntaxKind.ExclamationEqualsEqualsToken ||
          next?.kind === SyntaxKind.EqualsEqualsEqualsToken ||
          next?.kind === SyntaxKind.ExclamationEqualsEqualsToken
        if (strictEquals) {
          this.skipped.add(i)
          continue
        }
        const keyBefore =
          prev?.kind === SyntaxKind.OpenBraceToken ||
          prev?.kind === SyntaxKind.CommaToken ||
          prev?.kind === SyntaxKind.SemicolonToken
        if (
          next?.kind === SyntaxKind.ColonToken ||
          (next?.kind === SyntaxKind.QuestionToken &&
            tokens[i + 2]?.kind === SyntaxKind.ColonToken)
        ) {
          if (keyBefore) this.skipped.add(i)
        } else if (
          next?.kind === SyntaxKind.OpenParenToken &&
          keyBefore &&
          token.kind === SyntaxKind.StringLiteral
        ) {
          // A string-named method (`{ "name"() {} }`): the name is a key.
          this.skipped.add(i)
        }
      }
    }
  }

  private checkString(token: CopyToken): void {
    const normalised = token.value.replace(/\s+/g, " ").trim()
    if (normalised === "") return
    // Lowercase single tokens (`"quotation"`, `"stocktake-note"`) are API
    // values and test ids, not words on screen.
    const codeValue = /^[a-z0-9_-]+$/.test(normalised)
    const phrases =
      codeValue || ACCOUNTING_SCREENS.test(this.file)
        ? BANNED_PHRASES
        : [...BANNED_PHRASES, ...STAFF_ONLY_PHRASES]
    for (const phrase of matchPhrases(normalised, phrases)) {
      this.hits.push({
        file: this.file,
        line: lineAt(this.starts, token.start),
        phrase,
        text: normalised,
      })
    }
  }

  private flushText(runFirst: number, before: number): void {
    if (before <= runFirst || runFirst >= this.tokens.length) return
    const startPos = this.tokens[runFirst].start
    const endPos = this.tokens[Math.min(before, this.tokens.length) - 1].end
    if (endPos <= startPos) return
    const normalised = this.source
      .slice(startPos, endPos)
      .replace(/\s+/g, " ")
      .trim()
    if (normalised === "") return
    // Lowercase single tokens (`"quotation"`, `"stocktake-note"`) are API
    // values and test ids, not words on screen.
    const codeValue = /^[a-z0-9_-]+$/.test(normalised)
    const phrases =
      codeValue || ACCOUNTING_SCREENS.test(this.file)
        ? BANNED_PHRASES
        : [...BANNED_PHRASES, ...STAFF_ONLY_PHRASES]
    for (const phrase of matchPhrases(normalised, phrases)) {
      this.hits.push({
        file: this.file,
        line: lineAt(this.starts, startPos),
        phrase,
        text: normalised,
      })
    }
  }

  /**
   * Consumes a `{ ... }` expression starting at `openIndex` (which points at
   * the brace), checking the strings and nested elements inside. Returns the
   * index after the matching close brace.
   */
  private scanBalancedAt(openIndex: number): number {
    let i = openIndex + 1
    let depth = 1
    while (i < this.tokens.length && depth > 0) {
      const token = this.tokens[i]
      if (!this.skipped.has(i)) {
        if (isStringPart(token.kind)) {
          this.checkString(token)
        } else if (token.kind === SyntaxKind.OpenBraceToken) {
          depth += 1
        } else if (token.kind === SyntaxKind.CloseBraceToken) {
          depth -= 1
          if (depth === 0) return i + 1
        } else if (token.kind === SyntaxKind.LessThanToken && this.isTsx) {
          const end = this.tryElementAt(i, true)
          if (end !== -1) {
            // A bail-out may return the same index (a literal `<` in text):
            // always move forward so the `<` rejoins the text run instead.
            i = end > i ? end : i + 1
            continue
          }
        }
      }
      i += 1
    }
    return i
  }

  /**
   * Attempts to parse a JSX element starting at `at` (which points at `<`).
   * Returns the index after the element, or -1 when it is really code.
   */
  private tryElementAt(at: number, inJsx: boolean): number {
    if (!inJsx) {
      const prev = this.tokens[at - 1]
      if (prev !== undefined && NON_JSX_PREV.has(prev.kind)) return -1
    }
    const next = this.tokens[at + 1]
    if (next === undefined || next.kind === SyntaxKind.SlashToken) return -1
    if (
      next.kind !== SyntaxKind.GreaterThanToken &&
      next.kind !== SyntaxKind.Identifier
    ) {
      return -1
    }
    return this.parseElementAt(at)
  }

  private parseElementAt(at: number): number {
    const tokens = this.tokens
    let i = at + 1
    if (tokens[i]?.kind === SyntaxKind.SlashToken) return -1
    if (tokens[i]?.kind !== SyntaxKind.GreaterThanToken) {
      if (tokens[i]?.kind !== SyntaxKind.Identifier) return -1
      i += 1
      while (
        (tokens[i]?.kind === SyntaxKind.DotToken ||
          tokens[i]?.kind === SyntaxKind.ColonToken) &&
        tokens[i + 1]?.kind === SyntaxKind.Identifier
      ) {
        i += 2
      }
    }
    for (;;) {
      const token = tokens[i]
      if (token === undefined) return tokens.length
      if (token.kind === SyntaxKind.GreaterThanToken) {
        return this.parseChildrenAt(i + 1)
      }
      if (
        token.kind === SyntaxKind.SlashToken &&
        tokens[i + 1]?.kind === SyntaxKind.GreaterThanToken
      ) {
        return i + 2
      }
      if (token.kind === SyntaxKind.OpenBraceToken) {
        i = this.scanBalancedAt(i)
        continue
      }
      if (
        token.kind === SyntaxKind.LessThanToken ||
        token.kind === SyntaxKind.CloseBraceToken ||
        token.kind === SyntaxKind.CloseParenToken ||
        TAG_BAIL.has(token.kind)
      ) {
        return -1
      }
      if (isStringPart(token.kind) && !this.skipped.has(i)) {
        this.checkString(token)
      }
      i += 1
    }
  }

  /**
   * Parses JSX children starting at `from`, flushing each raw-text run with
   * whitespace normalised. Returns the index after the matching close tag,
   * or the bail-out index when the markup ends unexpectedly.
   */
  private parseChildrenAt(from: number): number {
    let i = from
    let runFirst = from
    for (;;) {
      const token = this.tokens[i]
      if (token === undefined) {
        this.flushText(runFirst, i)
        return i
      }
      if (token.kind === SyntaxKind.OpenBraceToken) {
        this.flushText(runFirst, i)
        i = this.scanBalancedAt(i)
        runFirst = i
        continue
      }
      if (token.kind === SyntaxKind.CloseBraceToken) {
        this.flushText(runFirst, i)
        return i
      }
      if (token.kind === SyntaxKind.LessThanToken) {
        if (this.tokens[i + 1]?.kind === SyntaxKind.SlashToken) {
          this.flushText(runFirst, i)
          let j = i + 2
          if (this.tokens[j]?.kind === SyntaxKind.Identifier) j += 1
          while (
            (this.tokens[j]?.kind === SyntaxKind.DotToken ||
              this.tokens[j]?.kind === SyntaxKind.ColonToken) &&
            this.tokens[j + 1]?.kind === SyntaxKind.Identifier
          ) {
            j += 2
          }
          if (this.tokens[j]?.kind === SyntaxKind.GreaterThanToken) return j + 1
          return j
        }
        const nested = this.tryElementAt(i, true)
        if (nested !== -1) {
          this.flushText(runFirst, i)
          i = nested > i ? nested : i + 1
          runFirst = i
          continue
        }
        this.flushText(runFirst, i)
        return i
      }
      i += 1
    }
  }

  private walkCode(): void {
    let i = 0
    while (i < this.tokens.length) {
      const token = this.tokens[i]
      if (!this.skipped.has(i)) {
        if (isStringPart(token.kind)) {
          this.checkString(token)
        } else if (this.isTsx && token.kind === SyntaxKind.LessThanToken) {
          const end = this.tryElementAt(i, false)
          if (end !== -1) {
            i = end > i ? end : i + 1
            continue
          }
        }
      }
      i += 1
    }
  }
}

function scanSource(relative: string, source: string): CopyHit[] {
  return new CopyScan(relative, source, relative.endsWith(".tsx")).run()
}

function scanFile(root: string, relative: string): CopyHit[] {
  return scanSource(
    relative,
    fs.readFileSync(path.join(root, relative), "utf8")
  )
}

const KLOQ_DESIGN_MODE = path.join("components", "kloq", "design-mode")

function sourceFiles(root: string): string[] {
  const found: string[] = []
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        walk(full)
        continue
      }
      if (!/\.(ts|tsx)$/.test(entry.name)) continue
      if (/\.(test|spec)\./.test(entry.name)) continue
      if (entry.name === "routeTree.gen.ts") continue
      // kloq's design-mode panel never renders here (designMode={false}).
      if (path.relative(root, full).startsWith(KLOQ_DESIGN_MODE)) continue
      found.push(path.relative(root, full))
    }
  }
  walk(root)
  return found.sort()
}

const SRC_ROOT = path.dirname(
  path.dirname(fileURLToPath(new URL(import.meta.url)))
)

describe("plain staff copy (FU-07)", () => {
  it("has no banned technical wording", () => {
    const hits = sourceFiles(SRC_ROOT).flatMap((file) =>
      scanFile(SRC_ROOT, file)
    )
    expect(
      hits.map((hit) => `${hit.file}:${hit.line} [${hit.phrase}] ${hit.text}`)
    ).toEqual([])
  })
})

describe("plain-copy scanner", () => {
  it("catches banned wording split across JSX lines", () => {
    const hits = scanSource(
      "fixture.tsx",
      `export function Panel() {
  return (
    <p>
      The server snapshot is
      unavailable. Reload the document.
    </p>
  )
}
`
    )
    expect(hits.map((hit) => `${hit.line} [${hit.phrase}]`)).toEqual([
      "4 [server]",
    ])
  })

  it("catches staff-only words after a template-literal attribute", () => {
    const hits = scanSource(
      "features/purchases/fixture.tsx",
      `export function Panel({ id }: { id: string }) {
  return (
    <label htmlFor={\`receipt-lot-\${id}\`}>
      Supplier lot (if lot-tracked)
    </label>
  )
}
`
    )
    expect(hits.map((hit) => `${hit.line} [${hit.phrase}]`)).toEqual([
      "4 [Supplier lot]",
    ])
  })

  it("lets Accounting screens keep accounting words", () => {
    const source = `export const label = "Transaction date"
`
    expect(scanSource("features/accounting/fixture.tsx", source)).toEqual([])
    expect(
      scanSource("features/money/fixture.tsx", source).map((hit) => hit.phrase)
    ).toEqual(["Transaction date"])
  })

  it("ignores comments, URLs and JSX comments without missing later hits", () => {
    const clean = scanSource(
      "fixture.tsx",
      `// See https://example.com/server-setup for details.
const title = "Journal posted"
export function Panel() {
  return <p>{title}</p>
}
`
    )
    expect(clean).toEqual([])
    const flagged = scanSource(
      "fixture.tsx",
      `// See https://example.com/server-setup for details.
const title = "The server snapshot is unavailable."
export function Panel() {
  return <p>{title}</p>
}
`
    )
    expect(flagged.map((hit) => hit.phrase)).toEqual(["server"])
    // A JSX comment after an apostrophe entity is skipped too.
    const cleanJsx = scanSource(
      "fixture.tsx",
      `export function Panel({ action }: { action: string }) {
  return <p>Your role can&apos;t {action}. {/* server note */} Ask the owner.</p>
}
`
    )
    expect(cleanJsx).toEqual([])
    const flaggedJsx = scanSource(
      "fixture.tsx",
      `export function Panel() {
  return (
    <p>
      {/* server note */}
      The server snapshot is unavailable.
    </p>
  )
}
`
    )
    expect(flaggedJsx.map((hit) => hit.phrase)).toEqual(["server"])
  })

  it("ignores identifiers, code-only comparisons and multiline imports", () => {
    const identifiers = scanSource(
      "fixture.ts",
      `const server = getStatus()
const serverName = "main"
export function reload(status: string): boolean {
  return status === "main" && serverName === "main"
}
`
    )
    expect(identifiers).toEqual([])
    const comparisons = scanSource(
      "fixture.ts",
      `export function isProvisional(status: string): boolean {
  switch (status) {
    case "provisional":
      return true
    default:
      return status === "provisional"
  }
}
const known = ["draft", "provisional"].includes("draft")
`
    )
    expect(comparisons).toEqual([])
    const imports = scanSource(
      "fixture.tsx",
      `import {
  snapshotKind,
  type SnapshotKind,
} from "@/lib/idempotency"
const label = "Saved copy"
export function Panel() {
  return <p>{label}</p>
}
`
    )
    expect(imports).toEqual([])
  })

  it("scans past a bare hash in JSX text and decodes escapes before matching", () => {
    const hash = scanSource(
      "fixture.tsx",
      `export function Panel() {
  return (
    <table>
      <thead>
        <tr>
          <th>#</th>
          <th>The server snapshot is unavailable.</th>
        </tr>
      </thead>
    </table>
  )
}
`
    )
    expect(hash.map((hit) => hit.phrase)).toEqual(["server"])
    const escaped = scanSource(
      "fixture.tsx",
      String.raw`const label = "The \u0073erver \u0073napshot is unavailable."
export function Panel() {
  return <p>{label}</p>
}
`
    )
    expect(escaped.map((hit) => hit.phrase)).toEqual(["server"])
  })

  it("flags review words on screen but not API keys and values", () => {
    const hits = scanSource(
      "features/catalog/fixture.tsx",
      `const row = { sku: "A-1", trim: "pro" }
const column = "sku"
export function Panel() {
  return (
    <div>
      <label>SKU</label>
      <button>Cancel draft</button>
      <p>{row.trim} {column}</p>
    </div>
  )
}
`
    )
    expect(hits.map((hit) => `${hit.line} [${hit.phrase}]`)).toEqual([
      "6 [SKU]",
      "7 [Cancel draft]",
    ])
  })
})
