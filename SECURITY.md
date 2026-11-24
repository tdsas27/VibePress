# Security policy

VibePress is a self-hosted website builder, so a security problem in it can affect every site that runs it. If you think you have found one, please tell us privately first and give us a chance to fix it.

## How to report

Email **sasquatch@tiedyesasquatch.online** with the subject **VibePress security**. This is the developer's address (the same one named in the README). Please include:

* what you found and which version (`VERSION` file, or Admin > Changelog);
* where it is (file, admin page or address) and the steps to repeat it, or a short proof of concept;
* what you think the impact is, and whether you want to be named in the release notes.

Please do **not** open a public issue or post the details before a fix is out. There is no PGP key yet; if you need an encrypted channel, say so in a first short message that has no details and we will arrange one.

## What to expect

This is a small project run by one person, so these are aims, not guarantees:

* We aim to **acknowledge** your report within **7 days**.
* We aim to tell you whether we can reproduce it, and how serious we think it is, within **14 days**.
* We fix confirmed problems in a new release (see `CHANGELOG.md`; security fixes are named as such) and credit you there unless you prefer not to be named.
* We ask you to wait for the fix, or **90 days**, whichever comes first, before sharing details publicly. If we are slow, tell us and we will agree a date with you.
* We do not run a bounty programme.

## Which versions get fixes

Only the **latest release** is supported. Update with `update.sh` or Admin > Updates; the release history is in `CHANGELOG.md`.

## What is in scope

* The VibePress program: the app in `app/`, the installer and updater (`install.sh`, `update.sh`), the Nginx templates, the backup and restore code and the shared site scripts.
* The **plugin sandbox**: anything that lets a plugin do more than it was granted (read other files, reach the network, see secrets, escape its folder).
* Anything that lets someone who is not signed in reach the admin, or lets one visitor harm another (cross-site scripting, request forgery, path traversal, injection).

## What is not in scope

* **A site run by someone else.** If the problem is in a particular website, report it to that site's owner (look for its `/.well-known/security.txt` or `/security/` page). We cannot fix other people's servers.
* **A plugin written by a third party.** Report it to that plugin's author; tell us if the plugin shows a hole in the sandbox itself.
* **A library VibePress uses.** Report it to that library; tell us too, so we can update (the list is in `THIRD-PARTY-LICENSES.md`).
* Reports that need physical access, an already-compromised server, or a stolen admin password and authenticator; denial of service by sheer volume; social engineering of the owner.
* Scanner output with no way to reproduce it. These are welcome but slow to handle. `SECURITY-REPORT-0.7.2.md` and `security-ignore.json` explain findings that earlier scans raised and we reviewed.

## Safe harbour

If you look for problems in good faith, stay inside this policy (no reading or changing other people's data, no overloading a live site, no pressure on us or on site owners) and give us time to respond, we will not take action against you for it.

## For people who run VibePress

Your own site can publish a `security.txt` and a security policy page so that people know how to reach **you**: see **Admin > SEO > Security contact** and `Documentation/security-policy-and-security-txt.html`.
