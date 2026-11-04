// Class extraction shared by the preset baseline script and the drift test.

const quotedString = /"([^"\\\n]*)"/g
const declaration = /^(?:export\s+)?(?:function|const)\s+(\w+)/
const classToken = /^[!a-z*@[\-(]/

const utility = /[-:[/]/
// Module paths (`from "@/components/ui/button"`) are not classes.
const importLine = /^\s*import\s+"|\bfrom\s+"/
// A class quoted in a comment is not on the component.
const commentLine = /^\s*(?:\/\/|\/\*|\*|\{\/\*)/

/** Quoted tokens per top-level declaration, keyed by its name. */
export function tokensByDeclaration(
  source: string
): Record<string, Set<string>> {
  const groups: Record<string, Set<string>> = {}
  let current = "(module)"
  for (const line of source.split("\n")) {
    const name = line.match(declaration)?.[1]
    if (name) current = name
    if (commentLine.test(line)) continue
    const group = (groups[current] ??= new Set())
    for (const match of line.matchAll(quotedString)) {
      for (const token of match[1]!.split(/\s+/)) if (token) group.add(token)
    }
  }
  return groups
}

/**
 * Class tokens per top-level declaration. A string counts when every token
 * looks like a class and it has three tokens or a utility (`size-9`), which
 * skips directives such as "use client" and plain words such as "button".
 */
export function classesByDeclaration(source: string): Record<string, string[]> {
  const groups: Record<string, Set<string>> = {}
  let current = "(module)"
  for (const line of source.split("\n")) {
    const name = line.match(declaration)?.[1]
    if (name) current = name
    if (importLine.test(line) || commentLine.test(line)) continue
    for (const match of line.matchAll(quotedString)) {
      const tokens = match[1]!.split(/\s+/).filter(Boolean)
      if (
        tokens.length === 0 ||
        !tokens.every((token) => classToken.test(token)) ||
        (tokens.length < 3 && !tokens.some((token) => utility.test(token)))
      )
        continue
      const group = (groups[current] ??= new Set())
      for (const token of tokens) group.add(token)
    }
  }
  return Object.fromEntries(
    Object.entries(groups).map(([name, tokens]) => [name, [...tokens].sort()])
  )
}

/** Names of the top-level functions and constants a source declares. */
export function declarationNames(source: string): Set<string> {
  const names = new Set<string>()
  for (const line of source.split("\n")) {
    const name = line.match(declaration)?.[1]
    if (name) names.add(name)
  }
  return names
}
