/**
 * Console words shown outside the Console: its name and loading label in the
 * shell, and the waiting page link. The Console's own pages load their text
 * with the route (`console-pages-en.ts`).
 */
export const consoleEn = {
  "console.title": "Console",
  "console.opening": "Opening the Console",

  // Waiting page link
  "console.access.note": "Your Console stays open while this shop waits.",
  "console.access.open": "Open Console",
}

export const consoleAr: Record<keyof typeof consoleEn, string> = {
  "console.title": "وحدة التحكم",
  "console.opening": "جارٍ فتح وحدة التحكم",

  // Waiting page link
  "console.access.note": "تبقى وحدة التحكم مفتوحة لك أثناء انتظار هذا المتجر.",
  "console.access.open": "فتح وحدة التحكم",
}
