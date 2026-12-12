/** Settings › Profile: the signed-in person's own name, sign-in and shops. */
export const settingsProfileEn = {
  // You
  "settings.profile.you": "You",
  "settings.profile.nameRequired": "Enter your name.",
  "settings.profile.nameTooLong": "Use up to {max} characters.",
  "settings.profile.nameNotAllowed":
    "Remove the special characters from your name.",
  "settings.profile.nameSaved": "Name saved",
  "settings.profile.nameNotSaved": "Your name was not saved. {reason}",
  "settings.profile.username": "Username",
  "settings.profile.email": "Email",
  "settings.profile.verified": "Verified",
  "settings.profile.notVerified": "Not verified",

  // Security
  "settings.security.updatePassword": "Update password",
  "settings.security.google": "Sign in with Google",
  "settings.profile.password": "Password",
  "settings.profile.passwordHelp": "Changing it signs you out on every device.",
  "settings.profile.changePassword": "Change password",

  // Google
  "settings.profile.google": "Google",
  "settings.profile.googleConnected": "Connected",
  "settings.profile.googleConnectedHelp":
    "Disconnecting signs you out on every device.",
  "settings.profile.googleOnlyHelp": "Set a password before you disconnect it.",
  "settings.profile.googleConnect": "Connect Google",
  "settings.profile.googleDisconnect": "Disconnect",
  "settings.profile.googleConnectDescription":
    "Enter your password. Then choose your Google account in the small window that opens. It must use a verified email.",
  "settings.profile.googleConnectSubmit": "Continue with Google",
  "settings.profile.googleWaiting": "Waiting for Google…",
  "settings.profile.googleConnectedToast": "Google connected",
  "settings.profile.googleNotConnected": "Google not connected",
  "settings.profile.googleDisconnectTitle": "Disconnect Google?",
  "settings.profile.googleDisconnectDescription":
    "You will sign in with your password only. This signs you out on every device, including this one.",
  "settings.profile.googleDisconnecting": "Disconnecting…",
  "settings.profile.googleDisconnectedToast":
    "Google disconnected. Sign in with your password.",
  "settings.profile.googleNotDisconnected": "Google not disconnected",
  "settings.profile.googleCancel": "Cancel",

  // Change password
  "settings.profile.passwordDialog.current": "Current password",
  "settings.profile.passwordDialog.new": "New password",
  "settings.profile.passwordDialog.newHelp": "Use {min} to {max} characters.",
  "settings.profile.passwordDialog.confirm": "Confirm new password",
  "settings.profile.passwordDialog.length": "Use {min} to {max} characters.",
  "settings.profile.passwordDialog.notAllowed":
    "This password has characters that are not allowed.",
  "settings.profile.passwordDialog.mismatch": "The passwords don’t match.",
  "settings.profile.passwordDialog.notChanged": "Password not changed",
  "settings.profile.passwordDialog.unconfirmed":
    "We couldn’t confirm the change. Sign in again to check which password works.",
  "settings.profile.passwordDialog.pending": "Changing…",
  "settings.profile.passwordChanged":
    "Password changed. Sign in with your new password.",

  "settings.twoFactor.title": "Two-factor sign-in",
  "settings.twoFactor.help":
    "Uses an authenticator app, such as Google Authenticator.",
  "settings.twoFactor.switch": "Ask for a code when I sign in",
  "settings.twoFactor.offHelp": "Signing in with Google never asks for a code.",
  "settings.twoFactor.onHelp": "{count} recovery codes left.",
  "settings.twoFactor.onShort": "A code from an app each time you sign in.",
  "settings.twoFactor.loading": "Loading two-factor sign-in",
  "settings.twoFactor.unavailable": "Two-factor sign-in could not be loaded",
  "settings.twoFactor.failed": "That did not work. Try again.",
  "settings.twoFactor.newCodes": "New recovery codes",
  "settings.twoFactor.code": "6-digit code",
  "settings.twoFactor.codeOrRecovery": "6-digit code or recovery code",
  "settings.twoFactor.digit": "Digit {number} of {count}",
  "settings.twoFactor.codeRequired": "Enter the code from your app.",
  "settings.twoFactor.codeInvalid":
    "That code did not work. Check the time on your phone and try the newest code.",
  "settings.twoFactor.setupMissing":
    "Setup expired. Close this and start again.",
  "settings.twoFactor.locked":
    "Too many wrong codes. Wait 15 minutes and try again.",
  "settings.twoFactor.setupTitle": "Turn on two-factor sign-in",
  "settings.twoFactor.passwordHelp": "Enter your password to start.",
  "settings.twoFactor.continue": "Continue",
  "settings.twoFactor.setupHelp":
    "Scan the code with your authenticator app, then enter the 6 digits it shows.",
  "settings.twoFactor.qrLabel": "QR code for your authenticator app",
  "settings.twoFactor.manualKey": "Can’t scan? Type this key into the app:",
  "settings.twoFactor.turnOn": "Turn on",
  "settings.twoFactor.cancel": "Cancel",
  "settings.twoFactor.enabled": "Two-factor sign-in is on",
  "settings.twoFactor.saveCodesTitle": "Save your recovery codes",
  "settings.twoFactor.saveCodesHelp":
    "Each code signs you in once if you lose your phone. They are shown only now, so copy or download them and keep them somewhere safe.",
  "settings.twoFactor.newCodesSaved":
    "Your old recovery codes no longer work. These are shown only now, so copy or download them.",
  "settings.twoFactor.recoveryCodes": "Recovery codes",
  "settings.twoFactor.copy": "Copy",
  "settings.twoFactor.copied": "Recovery codes copied",
  "settings.twoFactor.copyFailed":
    "Could not copy. Download the codes instead.",
  "settings.twoFactor.download": "Download",
  "settings.twoFactor.done": "Done",
  "settings.twoFactor.disableTitle": "Turn off two-factor sign-in",
  "settings.twoFactor.disableHelp":
    "Enter a code from your app, or a recovery code, to confirm it’s you.",
  "settings.twoFactor.turnOff": "Turn off",
  "settings.twoFactor.disabled": "Two-factor sign-in is off",
  "settings.twoFactor.newCodesTitle": "Make new recovery codes",
  "settings.twoFactor.newCodesHelp":
    "Enter a code from your app to confirm. Your old recovery codes will stop working.",
  "settings.twoFactor.makeCodes": "Make new codes",

  // Active sessions
  "settings.profile.sessions": "Active sessions",
  "settings.profile.sessionsHelp":
    "Times are in shop time. Sign out any you don’t recognise.",
  "settings.profile.sessionsLoading": "Loading signed-in devices",
  "settings.profile.sessionsUnavailable":
    "Signed-in devices could not be loaded",
  "settings.profile.sessionsEmpty": "No other signed-in devices.",
  "settings.profile.signedIn": "Signed in {date}",
  "settings.profile.active": "Active {time}",
  "settings.profile.activeWithShop": "Active {time} · {shop}",
  "settings.profile.justNow": "just now",
  "settings.profile.thisDevice": "This device",
  "settings.profile.signOut": "Sign out",
  "settings.profile.signOutNamed": "Sign out {device}, signed in {date}",
  "settings.profile.signOutOthers": "Sign out all other devices",
  "settings.security.device.mac": "Mac",
  "settings.security.device.windows": "Windows PC",
  "settings.security.device.chromebook": "Chromebook",
  "settings.security.device.linux": "Linux PC",
  "settings.security.device.iphone": "iPhone",
  "settings.security.device.ipad": "iPad",
  "settings.security.device.androidPhone": "Android phone",
  "settings.security.device.androidTablet": "Android tablet",
  "settings.security.device.unknown": "Unknown device",
  "settings.profile.signingOut": "Signing out…",
  "settings.profile.signedOutOne": "Device signed out",
  "settings.profile.signedOutOthers": "Other devices signed out",
  "settings.profile.signOutFailed": "Not every device was signed out",

  // Shops
  "settings.profile.shops": "Shops",
  "settings.profile.shopsLoading": "Loading your shops",
  "settings.profile.shopsUnavailable": "Your shops could not be loaded",
  "settings.profile.unnamedShop": "Unnamed shop",
  "settings.profile.currentShop": "Current shop",
  "settings.profile.switch": "Switch",
  "settings.profile.switchNamed": "Switch to {shop}",
  "settings.profile.switchTitle": "Switch to {shop}?",
  "settings.profile.switchDescription":
    "Open drafts close when you switch. Saved documents stay with their shop.",
  "settings.profile.switchCancel": "Cancel",
  "settings.profile.switchConfirm": "Open {shop}",
  "settings.profile.switching": "Switching…",
  "settings.profile.switchFailed": "We couldn’t confirm the switch",
  "settings.profile.switchFailedHelp":
    "Access was checked again. The shop shown in the sidebar is the shop you are signed in to.",

  // Leave this shop
  "settings.profile.leave": "Leave this shop",
  "settings.profile.leaveHelp": "You lose access to {shop}.",
  "settings.profile.leaveTitle": "Leave {shop}?",
  "settings.profile.leaveDescription":
    "You lose access straight away. Your saved work stays with the shop, and an owner can invite you again.",
  "settings.profile.leaveLastOwner":
    "You are the only owner of this shop. Make another staff member an owner in Settings › Team before you leave.",
  "settings.profile.leavePassword": "Current password",
  "settings.profile.leavePasswordRequired": "Enter your current password.",
  "settings.profile.leaveCancel": "Cancel",
  "settings.profile.leaveConfirm": "Leave shop",
  "settings.profile.leaving": "Leaving…",
  "settings.profile.leaveNotDone": "You did not leave the shop",
  "settings.profile.leaveUnconfirmed":
    "We couldn’t confirm that you left. Try again with your password.",
  "settings.profile.left": "You left {shop}",
  // Photo and name parts
  "settings.profile.photo": "Profile photo",
  "settings.profile.photoHelp": "PNG, JPEG or WebP.",
  "settings.profile.photoUpload": "Upload photo",
  "settings.profile.photoChange": "Change photo",
  "settings.profile.photoRemove": "Remove",
  "settings.profile.photoSaved": "Photo saved",
  "settings.profile.photoRemoved": "Photo removed",
  "settings.profile.photoNotSaved": "Your photo was not saved. {reason}",
  "settings.profile.firstName": "First name",
  "settings.profile.lastName": "Last name",

  // Preferences
  "settings.preferences.title": "Preferences",
  "settings.preferences.help": "These apply on this device only.",
  "settings.preferences.timeZone": "Time zone",
  "settings.preferences.weekStart": "Start of the week",
  "settings.preferences.weekStart.sunday": "Sunday",
  "settings.preferences.weekStart.saturday": "Saturday",
  "settings.preferences.weekStart.monday": "Monday",
  "settings.preferences.dateFormat": "Date format",
  "settings.preferences.dateFormat.medium": "14 Oct 2026",
  "settings.preferences.dateFormat.dmy": "DD/MM/YYYY",
  "settings.preferences.dateFormat.iso": "YYYY-MM-DD",
  "settings.preferences.clock": "24-hour time",
  "settings.preferences.clockHelp": "Example: {example}",
  "settings.communication.group": "Email notifications",
  "settings.communication.sendTo": "Emails go to {email}.",
  "settings.communication.noEmail": "No email to send to",
  "settings.communication.noEmailHelp":
    "Add and verify an email in Profile to get these emails.",
  "settings.communication.noSalesAccess":
    "Sent only while your role can see invoices and quotes.",
  "settings.communication.payment_received": "Payment received",
  "settings.communication.payment_receivedHelp":
    "When a customer payment or deposit is recorded",
  "settings.communication.invoice_overdue": "Invoice overdue",
  "settings.communication.invoice_overdueHelp":
    "The morning after an invoice passes its due date",
  "settings.communication.quote_decided": "Quote approved or declined",
  "settings.communication.quote_decidedHelp":
    "When a customer answers a quote from its link",
  "settings.communication.weekly_summary": "Weekly summary",
  "settings.communication.weekly_summaryHelp":
    "Every Sunday morning, last week's sales, payments and what is overdue",
  "settings.communication.loading": "Loading email choices",
  "settings.communication.unavailable": "Email choices could not load",
  "settings.communication.saved": "Email choice saved",
  "settings.communication.notSaved": "Email choice not saved: {reason}",
  "settings.profile.signOutOthersTitle": "Sign out all other devices?",
  "settings.profile.signOutOthersDescription":
    "Every other device must sign in again. This one stays signed in.",
  "settings.profile.signOutCancel": "Cancel",
} satisfies Record<string, string>
