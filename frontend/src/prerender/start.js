// Runs before the ready-made page paints (qa/prerender.ts puts it in the head).
// It is a file because the content policy refuses scripts written into a page.
//
// Turns the ready-made page off where the app will show something else: at
// another address (a server that still answers every address with index.html),
// in a browser that has signed in here before, whose `/` may be Home
// (`lib/session-notice.ts` writes that key), and in Arabic. Otherwise it only
// gives the page the saved or system theme.
;(function () {
  var root = document.documentElement
  var theme = "system"
  var off = root.dataset.prerendered !== (location.pathname || "/")
  try {
    off = off || localStorage.getItem("kawave-session-changed") !== null
    var saved = JSON.parse(
      localStorage.getItem("khanect-appearance-v1") || "null"
    )
    if (saved) {
      theme = saved.theme
      if (saved.language !== "en") off = true
      if (saved.accent) root.dataset.accent = saved.accent
      if (saved.motion) root.dataset.motion = saved.motion
    }
  } catch {
    // Storage is blocked or holds something else: keep the defaults.
  }
  if (off) root.dataset.prerendered = "off"
  var dark =
    theme === "dark" ||
    (theme !== "light" && matchMedia("(prefers-color-scheme: dark)").matches)
  root.classList.add(dark ? "dark" : "light")
})()
