/** Settings › Profile: the signed-in person's own name, sign-in and shops. */
export const settingsProfileEn = {
  "settings.profile.description":
    "Your name, sign-in and the shops you work in.",

  // You
  "settings.profile.you": "You",
  "settings.profile.name": "Name",
  "settings.profile.nameHelp":
    "Shown to your team in every shop you belong to.",
  "settings.profile.nameRequired": "Enter your name.",
  "settings.profile.nameTooLong": "Use up to {max} characters.",
  "settings.profile.nameNotAllowed":
    "Remove the special characters from your name.",
  "settings.profile.nameSaved": "Name saved",
  "settings.profile.nameNotSaved": "Your name was not saved. {reason}",
  "settings.profile.username": "Username",
  "settings.profile.usernameHelp": "The name you sign in with.",
  "settings.profile.email": "Email",
  "settings.profile.emailHelp": "You sign in with this email address.",
  "settings.profile.verified": "Verified",
  "settings.profile.notVerified": "Not verified",
  "settings.profile.role": "Role in this shop",
  "settings.profile.roleHelp": "Your role in {shop} sets what you can do.",
  "settings.profile.roleHelpLegacy": "Your role sets what you can do.",
  "settings.profile.whatYouCanDo": "What you can do",

  // What you can do
  "settings.profile.permissions.description": "As {role} in {shop}.",
  "settings.profile.permissions.descriptionLegacy": "As {role}.",
  "settings.profile.permissions.owner":
    "Owners can do everything in this shop.",
  "settings.profile.permissions.setByOwner":
    "The owner chooses these in Settings › Team.",
  "settings.profile.permissions.allowed": "Allowed",
  "settings.profile.permissions.notAllowed": "Not allowed",
  "settings.profile.permissions.close": "Close",

  // Sign-in
  "settings.profile.signIn": "Sign-in",
  "settings.profile.password": "Password",
  "settings.profile.passwordHelp":
    "Changing it signs you out on every device, including this one.",
  "settings.profile.changePassword": "Change password",
  "settings.profile.setPassword": "Set a password",
  "settings.profile.passwordNoneHelp":
    "You sign in with Google. Set a password to sign in with your email too.",

  // Google
  "settings.profile.google": "Google",
  "settings.profile.googleConnected": "Connected",
  "settings.profile.googleConnectedHelp":
    "You can sign in with Google. Disconnecting signs you out on every device.",
  "settings.profile.googleOnlyHelp":
    "You sign in with Google. Set a password before you disconnect it.",
  "settings.profile.googleNotConnectedHelp":
    "Connect Google to sign in without typing your password.",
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

  // Confirm with Google, for people with no password

  // Change password dialog
  "settings.profile.passwordDialog.description":
    "This signs you out on every device, including this one. Then sign in again with the new password.",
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
  "settings.profile.passwordDialog.cancel": "Cancel",
  "settings.profile.passwordDialog.submit": "Change password",
  "settings.profile.passwordDialog.pending": "Changing…",
  "settings.profile.passwordChanged":
    "Password changed. Sign in with your new password.",

  // Signed-in devices
  "settings.profile.sessions": "Signed-in devices",
  "settings.profile.sessionsHelp":
    "Where you are signed in now, in Qatar time. Sign out any you don’t recognise.",
  "settings.profile.sessionsLoading": "Loading signed-in devices",
  "settings.profile.sessionsUnavailable":
    "Signed-in devices could not be loaded",
  "settings.profile.sessionsEmpty": "No other signed-in devices.",
  "settings.profile.retry": "Try again",
  "settings.profile.signedIn": "Signed in {date}",
  "settings.profile.active": "Active {time}",
  "settings.profile.activeWithShop": "Active {time} · {shop}",
  "settings.profile.justNow": "just now",
  "settings.profile.thisDevice": "This device",
  "settings.profile.signOut": "Sign out",
  "settings.profile.signOutNamed": "Sign out the device signed in {date}",
  "settings.profile.signOutOthers": "Sign out other devices",
  "settings.profile.signingOut": "Signing out…",
  "settings.profile.signedOutOne": "Device signed out",
  "settings.profile.signedOutOthers": "Other devices signed out",
  "settings.profile.signOutFailed": "Not every device was signed out",

  // Shops
  "settings.profile.shops": "Shops",
  "settings.profile.shopsHelp":
    "The shops you belong to. Open drafts close when you switch; saved documents stay with their shop.",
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
  "settings.profile.leaveHelp":
    "You stop having access to {shop}. Your saved work stays with the shop.",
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
} satisfies Record<string, string>
