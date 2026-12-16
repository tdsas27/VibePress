# VibePress 0.27.0 security review

Scope: the parts of 0.27.0 that touch **sign-in** and **email sending**: the per-account password pause, the sign-in alerts, the owner-alert helper (`notify.js`), the health checks (`watch.js`), the two new settings forms, and the hook added to `audit.signin()`.
Method: every new and changed code path was read line by line and then attacked with a test (see "How each point is tested"). This is a review by the author of the code, with the real server and a stand-in mail server; it is **not** an outside penetration test.

**Result: 1 finding fixed, 2 accepted by design (documented), 3 limits written down. No critical or high finding.**

| # | Area | Finding | Outcome |
|---|---|---|---|
| 1 | Alerts | A flood of wrong passwords from many different addresses could raise one alert per address and use up the site's mail allowance (60 messages an hour), starving password-reset and invitation mail. | **Fixed.** At most 12 sign-in alert mails an hour in all; past that the dashboard line and the audit entry are still made, the mail is not. |
| 2 | Pause | Someone who knows a user name can keep that person out by guessing wrong passwords. | **Accepted.** The pause is 15 minutes, it is counted per account only for accounts that exist, it never becomes permanent, the audit log and the owner's mail record it, and the second step (authenticator) is untouched. Setting 0 turns it off. Documented on the Users page and in the documentation. |
| 3 | Health checks | The certificate check connects with `rejectUnauthorized: false`. | **Accepted.** On purpose: it reads only the certificate's end date so an expired or wrong certificate can be reported (a verifying connection fails and hides the reason). Nothing is sent, no credential or content is involved, the verdict uses `sock.authorized`, and the target is the owner's own `SITE_URL`, never an address typed into a form. A comment in the code says so. |
| 4 | Pause | The pause and the many-failures counters live in memory, so a restart clears them. | **Limit.** Same as the existing code pause. An attacker cannot cause a restart. |
| 5 | Alerts | Mail goes through the normal mailer, so it is plain text and inherits the mailer's per-address and per-site limits. If the mail server is down, alerts are not queued; the dashboard line remains. | **Limit.** No queue was added, to keep the code small and avoid a file full of undelivered mail. |
| 6 | New address | "New address" compares the masked address (IPv4 last number zeroed, IPv6 first three groups). Someone on the same /24 (for example the same mobile network) is not seen as new. | **Limit.** Chosen so that privacy matches the audit log (no full address is stored). |

## What was checked and found sound

| Question | Answer | Where |
|---|---|---|
| Can the sign-in page tell an attacker that an account exists? | No. A wrong password, a paused account and a correct password during the pause all give exactly the same page text (compared character for character in the test). The password hash is always compared first, so timing does not change either. | `users.js`, `alerts.e2e.js` |
| Is a user name typed for an account that does not exist ever kept? | No. Not in the pause counters, the alerts, the audit log, the alert files or the mail log (the test searches every file for a random name). Only existing, active accounts are counted. | `users.js`, `alerts.e2e.js` |
| Does any mail hold a password, a code, a link or a full address? | No. Messages name the account and the masked address only; the test searches the mails and the files for the real passwords. | `signinalerts.unit.js`, `alerts.e2e.js` |
| Can text typed by an attacker reach a mail header or a page? | Subjects lose control characters (no header injection). Dashboard lines are escaped when drawn. User names are restricted to letters, digits, dot, dash and underscore. | `notify.js`, `server.js`, `notify.unit.js` |
| Who can change the alert settings or send a test alert? | Administrators only: the routes sit under `email` and `users` in `roles.js` (default-deny). Every change needs the form token. Changes are written to the audit log, listing which settings changed. | `roles.js`, `alerts.e2e.js` |
| Can the test button or the checks be used to make the server contact other hosts? | No. The only outgoing connection is to the site's own host from `SITE_URL`, and local, private and non-public names are skipped. No address from a form is used. | `watch.js`, `watch.unit.js` |
| Can alert mail be used to spam someone? | Each key is mailed at most once an hour (sign-in) or a week (health); the mailer limits per address (5 an hour) and per site (60 an hour) still apply; a global cap of 12 sign-in alert mails an hour was added (finding 1). | `notify.js`, `signinalerts.js` |
| Do the new data files leak? | `alerts.json` and `signin-seen.json` (what was sent when; masked addresses) are written owner-only with `store.write` and are kept out of backups. The owner's choices are in backups; they contain numbers and switches only. | `backup.js`, `notify.unit.js`, `alerts.e2e.js` |
| Can a failing alert stop a sign-in? | No. The hook is called after the audit entry is written, inside try/catch, and a rejected promise is swallowed (tested with a hook that throws and one that rejects). | `audit.js`, `signinalerts.unit.js` |

## What changed in the code for this review

| File | Change |
|---|---|
| `app/signinalerts.js` | A cap of 12 sign-in alert mails an hour (finding 1). |
| `app/notify.js` | `to: "none"` sends nothing but keeps the dashboard line and writes the audit line; the reason is logged. |
| `app/watch.js` | Comment explaining why the certificate connection does not verify (finding 3). |

## Not covered

- No outside test against a real mail provider, a real Nginx in front of the app, or a real certificate on a public site.
- No test of IPv6 addresses arriving through a real proxy (the masking is unit-tested).
- No review of the parts of 0.27.0 that do not touch sign-in or mail (for example the layout of the dashboard lines beyond escaping).
- `npm audit` was not run for this release; 0.27.0 adds no new library.
