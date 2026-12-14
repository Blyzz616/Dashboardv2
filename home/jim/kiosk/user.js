// Dashboard kiosk prefs (repo Dashboardv2, deploy/kiosk.sh installs this as user.js in the default Firefox profile).
// No restore/what's-new/first-run/translation/default-browser prompts over the dashboard after a reboot or crash.
user_pref("browser.sessionstore.resume_from_crash", false);
user_pref("browser.startup.page", 1);
user_pref("browser.startup.homepage", "http://127.0.0.1/");
user_pref("browser.startup.homepage_override.mstone", "ignore");
user_pref("browser.shell.checkDefaultBrowser", false);
user_pref("browser.aboutwelcome.enabled", false);
user_pref("browser.tabs.warnOnClose", false);
user_pref("browser.translations.automaticallyPopup", false);
user_pref("datareporting.policy.dataSubmissionPolicyBypassNotification", true);
user_pref("toolkit.telemetry.reportingpolicy.firstRun", false);
