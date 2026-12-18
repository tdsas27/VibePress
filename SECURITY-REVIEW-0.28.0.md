# VibePress 0.28.0 security review

Scope: the parts of 0.28.0 that put **text typed by people into public pages** (search title and description, sharing picture, canonical address, series, bio, public name, links), that **publish information about people** (author profiles and author pages), and that **rewrite published page files** (search and sharing fields, breadcrumb data, the visible breadcrumb line).

Method: every new and changed code path was read line by line and then attacked with a test (see the table of checks). This is a review by the author of the code, run against the real routers and the real server; it is **not** an outside penetration test.

**Result: 2 findings fixed, 2 accepted by design (documented), 2 limits written down. No critical or high finding.**

| # | Area | Finding | Outcome |
|---|---|---|---|
| 1 | Pages | The first version of the page rewriter used regular expressions such as `<meta[^>]*>` on the HTML of a page. A page made of tens of thousands of unfinished tags took 2 to 12 seconds to process, on every save and every rebuild (found by timing, not by reading). | **Fixed.** Replaced by a scanner that walks the text once and ignores any tag longer than 4000 characters (`findTags`, `cutRanges`, `closeOf` in `postfields.js`). The same hostile pages now take about 100 ms, and tests keep it that way. |
| 2 | Author profiles | The refusal "cannot be the same as a sign-in user name" would have let any signed-in author test which words are other people's sign-in names. | **Fixed.** One neutral message ("not available") for a reserved word, another person's handle or any sign-in name. A test checks the three messages are identical. |
| 3 | Author pages | A public handle can be guessed and visited: that is what a public author page is. An unknown handle, a switched-off profile and a deactivated person all answer the same redirect to `/blog/`, so a visitor cannot tell "never existed" from "switched off". | **Accepted by design.** Only people who tick "show my profile" have a page, and it shows only the fields they typed. |
| 4 | Canonical address | Anyone who can edit a post or page can point its canonical address at any https address. | **Accepted.** It changes only the head of that one page and removes it from the sitemap; it is the same trust as being allowed to edit the page's text. Credentials, spaces, quotes, `javascript:` and plain http to other sites are refused. |
| 5 | Backups | Profiles are kept in `data/authors.json` by user id. Restoring onto a site whose accounts have other ids leaves the profiles unmatched (they stay private, never wrongly shown). | **Limit.** Written in the author profiles documentation. |
| 6 | Related posts | Related posts, previous/next and series are worked out per index version and cached; a tag shared by thousands of posts is read only to its newest 300 posts. | **Limit.** Bounds the work per page view; the lists may be a few seconds old after an edit. |

## What was checked and found sound

| Question | Answer | Where |
|---|---|---|
| Can typed search text, series names or titles break out of the page head or the structured data? | No. Attribute text goes through one escaper; structured data escapes `<`, `>`, `&` and the two line separators as JSON escapes. A test saves a post titled `</script><img onerror=...>` with the same text in the tags and description and checks the page. | `postfields.js` (`escAttr`, `ldTag`), `postpass.unit.js` |
| Can the canonical address or the sharing picture point somewhere harmful? | Canonical: https (or this site), no credentials, no spaces, quotes or angle brackets, at most 300 characters, fragment removed. Picture: only `/uploads/<16 hex>.<jpg|png|webp|gif>`, so no other site and no path tricks. Both are checked again when a page is drawn, so a hand-edited record cannot bypass them. | `postfields.js` (`oneSeo`, `pick`) |
| Do the new forms need a signed-in person with the right role and a CSRF token? | Yes. `/admin/pages/seo` (editors and administrators), `/admin/layout/post-pages` (administrators) and `/admin/account/profile` (everyone, own profile only) all use the CSRF check and the default-deny role table; the profile route can only change the signed-in person's own profile, taken from the session. | `roles.js` (`canDo`), `users.js`, `pages.js`, `layout.js` |
| Can an author feature a post or change another person's post fields? | No. An author's form cannot set or clear Featured (the stored value is kept); the existing rule that authors edit only their own posts still applies. | `blog.js` save, `postpass.unit.js` |
| Is a sign-in name ever public? | No. Profiles have their own name and handle; a handle cannot equal any sign-in name; the author page, the byline and article data, the post page and the list of public profiles are checked for the sign-in names of the test users. (The sitemap and JSON API use the same public handle; they are not separately searched for sign-in names.) | `authors.js`, `postpass.unit.js`, `users.e2e.js` |
| Does switching a person off or deleting them remove their public page? | Yes, immediately: a profile is public only while the account exists and is active (checked on every request from a cache keyed on the file times). Their posts stay, with no name. | `authors.js`, `users.e2e.js` |
| Do hidden pages really stay out of the lists? | A post or page marked noindex, or whose canonical is another address, is left out of the sitemap, the site search and the JSON API lists; the page itself carries a robots noindex tag and no hreflang that would contradict the canonical. | `site.js`, `search.js`, `jsonapi.js`, `postpass.unit.js` |
| Can rebuilding pile up tags, or damage what a page author wrote? | No. Everything added to a published page carries a marker and is removed before the next build; the stored page text is never changed; a tag the page already had (its own description, for example) is replaced only when you set that field. | `pages.js` (`seoFinish`), `postpass.unit.js` |
| Do the new files leak? | `postextras.json` holds six on/off values. `authors.json` holds only what people chose to publish, plus the private fields of people who did not tick show. Both are written with `store.write` (owner-only) and are not served from the web folder. | `postextras.js`, `authors.js` |

## What changed in the code for this review

| File | Change |
|---|---|
| `app/postfields.js` (new) | SEO field checks, linear tag scanner, structured data, contents, related, series. |
| `app/authors.js` (new) | Profiles; one neutral refusal message (finding 2). |
| `app/pages.js` | Scanner instead of regular expressions (finding 1). |

## Not covered

- No outside test with a search engine's structured-data tool, a social network's share debugger or a real crawler: the data is checked as valid JSON with the expected fields only.
- No test of the editor previews in more than the one accessibility run of the account and admin pages; the preview script uses `textContent` only and makes no requests.
- `npm audit` was not run for this release; 0.28.0 adds no new library.
- The new public words are not yet translated in the shipped language files; they show in English.
