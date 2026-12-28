import { loadMessages } from "./i18n"

// Tests render screens without their route loaders, so every screen catalog
// is ready in both languages before the first test.
await Promise.all([
  loadMessages("settings", "en"),
  loadMessages("settings", "ar"),
  loadMessages("console", "en"),
  loadMessages("console", "ar"),
  loadMessages("calendar", "en"),
  loadMessages("calendar", "ar"),
  loadMessages("home", "en"),
  loadMessages("home", "ar"),
  loadMessages("dashboard", "en"),
  loadMessages("dashboard", "ar"),
  loadMessages("agents", "en"),
  loadMessages("agents", "ar"),
  loadMessages("onboarding", "en"),
  loadMessages("onboarding", "ar"),
  loadMessages("art", "en"),
  loadMessages("art", "ar"),
  loadMessages("integrations", "en"),
  loadMessages("integrations", "ar"),
])
