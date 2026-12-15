# Decisions

Defaults chosen while turning the single-loan mortgage tracker into AB Asset
Tracker, each with the reason in one line. Items marked **(you)** were
decided by the maintainer; the rest are defaults that can be revisited.

## Name and compatibility

- **Name AB Asset Tracker (you).** Slugs follow it: package `ab-asset-tracker`, URL prefixes `/asset-tracker-api` and `/asset-tracker-addon`, services `asset-tracker-backend` and `asset-tracker-proxy`, images `ab-asset-tracker-*:local`. Short prefixes keep URLs readable; "Actual" stays out of every name so nothing reads as an official Actual project.
- **Sidebar label "Loans".** Type-neutral and matches the list of loans shown beneath it.
- **No aliases for the old single-loan paths or the `/mortgage-*` prefixes (you).** There is one existing install and nothing else calls the old URLs, so aliases would only add code to remove later.
- **Git history left as is (you).** The only personal detail in history is commit author metadata, which is normal for a public repository.
- **Compose project name not pinned.** It keeps coming from the folder, so `--remove-orphans` finds and stops the old-named containers on upgrade.
- **Database file `asset-tracker.sqlite`, with `mortgage.sqlite` used in place when it exists.** Nothing has to be moved or copied, so an upgrade can't lose the file.
- **Internal CSS class prefix `.mt-` kept.** It lives inside a shadow root, so renaming it has no visible effect and would only churn every component.

## Configuration

- **`TZ` defaults to `Etc/UTC`.** Neutral for a public project; the previous example was one specific US zone. An invalid name stops the backend with a clear message.
- **`BACKEND_PORT`, `ACTUAL_IMAGE`, `TLS_CERT_FILE` and `TLS_KEY_FILE` are configurable.** They are host-facing or user-replaceable values; the proxy's in-container port 8443 and Docker's DNS address stay fixed because nothing outside the container sees them.
- **`TLS_CERT_FILE` / `TLS_KEY_FILE` are now passed to the proxy.** The old README documented them, but compose never forwarded them, so setting them did nothing.
- **`COMPOSE_FILE` in `.env` picks the setup, defaulting to setup A.** Every command becomes plain `docker compose ...`; without it, a setup A user who forgot `-f` started setup B by accident (a stray Actual container and a port clash on 5007, seen on the first real upgrade).
- **The add-on services use `pull_policy: build`.** Compose no longer tries to pull images that only exist locally (the "pull access denied" warnings), and `docker compose up -d` after `git pull` rebuilds what changed.
- **A `SUMMARY_TOKEN` under 16 characters is a warning, not an error.** It still works, and a startup failure over token length would be surprising.

## Data model and migration

- **Migration 1 is the old single-loan schema.** New and old databases then take the same path through migration 2, so the upgrade code runs in every test.
- **Old tables are dropped after copying, inside one transaction, only if row counts match.** The new tables hold every row and a full backup is written first, so keeping duplicates would only invite confusion.
- **Backup with `VACUUM INTO` next to the database, named `<file>.backup-v<from>-<UTC time>`.** It is a consistent copy even with a WAL file beside it, and the name says which version it came from.
- **Loan 1 keeps the old ids and timestamps; its `created_at` is the old setup's save time.** Nothing downstream can tell the data moved.
- **Asset 1 is "Home", trend `manual`, bought on the loan's open date, valued at the old original home value.** That reproduces the old equity numbers exactly.
- **Setup, settings and details are separate one-row-per-loan tables.** Each per-loan record gets its own `loan_id` foreign key with `ON DELETE CASCADE`, as the brief asked.
- **A bank transaction can be matched once per loan (unique on `loan_id, transaction_id`).** Each loan has its own category, so overlap is unlikely, and a global rule would block a legitimate split payment.
- **At most one asset per loan; assets also store `trend_rate_percent` and `acquired_date`.** One asset keeps equity unambiguous; the two extra columns drive the projected value curve.

## Backup and restore

- **One JSON file with every row of every tracker table, ids and timestamps included.** Restoring gives back exactly what was there, and loan ids stay the same, so a dashboard using `?loan=<id>` keeps working on a new install.
- **The file records its schema version; a restore loads it into a scratch database at that version, then runs the normal migrations.** A backup made today still restores after a later update changes the layout, with no separate converter to maintain.
- **Restore replaces everything rather than merging.** Merging would have to settle clashing ids and duplicate matches; replacing is predictable and matches what "restore" means.
- **The whole backup is checked (columns, constraints, references, JSON columns) before the live database is touched, and a `VACUUM INTO` copy named `<file>.backup-before-restore-<UTC time>` is written first.** A bad file changes nothing, and a good one can still be undone.
- **The restore request needs `confirm=replace` and a logged-in session, and only it accepts a body up to 50 MB, parsed after the login check.** Every other request keeps the 100 KB limit.
- **A command-line `backup-cli.js` in the backend image.** Scheduled backups can't log in to Actual, so `docker compose exec` is the way in for cron.
- **Actual's budget and `.env` are left out.** Actual has its own export, and `.env` holds passwords that shouldn't travel in a file people email to themselves.

## Engine

- **Missing `modules` means PMI and escrow are on.** Every loan saved before modules existed is a mortgage.
- **New mortgages start with PMI and escrow on; auto and personal loans have both off and can't turn them on.** PMI and escrow are mortgage concepts.
- **Non-mortgage terms are entered in months; `termYears` is still stored as months / 12 rounded up.** Car and personal loans are quoted in months, and older readers of the setup still get a sensible year count.
- **The yearly fee rides with payments 1, 13, 25 and so on; it moves to the next payment made when it falls on a skipped month; reconciled months keep whatever they were locked with.** It follows the loan year, never disappears, and never rewrites history.
- **One-off fees and the down payment are informational.** They're counted in the cost of the loan and in how equity was built, but never change the balance (a financed fee is already in the amount borrowed).
- **Payoff today is the lender's quote while it's good, else what's owed plus a 365-day per diem since the last settled due date.** That is how payoff quotes are usually built; the screen labels it an estimate.
- **Daily simple interest is implemented as an option (365-day year).** It could be done exactly and tested: interest runs between payment dates, using the bank date of matched payments (paid or flagged), and the scheduled last payment settles the loan.
- **Interest method defaults to monthly for every type in the wizard.** It is the safer guess for a schedule; the field explains when to pick daily.
- **Headline equity uses the latest entered value, or the purchase price.** As the brief asked; the projection never changes today's number.
- **Projected values compound by the day from the latest value on or before the date (or the purchase price on the acquired date), with 365.25-day years, and with a projection every point of the equity chart uses the curve.** Smooth curves that restart whenever you enter a real value, with no jump at today (a jump showed up in the first real-Actual test, when past points used the entered value and future points the curve).
- **The wizard offers 15% a year as a vehicle's starting depreciation.** A common rule of thumb for the first years; it is editable and always labeled an estimate.
- **Milestones: homes keep 20/22/25/50/75/100% (the PMI lines); other assets get 0/25/50/75/100%.** "Worth more than you owe" is the milestone that matters for vehicles.
- **A mortgage with no asset row falls back to the home described by its setup, and saving a mortgage's setup records that home.** A mortgage always has a home, and this keeps equity working for loans created by API without an asset.

- **A fourth PMI rule, `untilRemoved`, has no planned drop and no federal backstops; PMI ends only where a PMI change of zero is recorded.** Real servicers keep charging past 78% and the midpoint (the borrower wasn't current, they're slow, or the loan isn't covered by the HPA), and FHA MIP can last the life of the loan. The three original rules keep their backstops unchanged.
- **A recorded PMI removal is a PMI adjustment of 0 with no source month, at most one per loan, and it can't start on or before a reconciled month.** It reuses the adjustment the reconcile flow already writes, so the schedule logic needs no new case, and a reconciled month keeps the PMI it really paid.

## API

- **Summary is version 2.** Its shape changed (a list of loans, an `asset` block, `owed`, `payoff`, `pmi: null` without PMI), so the version had to move.
- **The all-loans summary leaves out archived loans and loans not set up yet.** A dashboard should show only loans with numbers to show.
- **`?token=` still works, with `Deprecation: true` and `Warning` headers and one log line.** Deprecated as asked, without breaking an existing dashboard overnight.
- **Deleting a loan needs `?confirm=<nickname>` and also deletes its asset, unless `keepAsset=1`.** A stray request can't delete data, and an orphaned asset would have no screen to manage it.
- **Archived loans stay in `GET /loans`, sorted last, and are hidden from the picker, sidebar and summary.** Archiving hides without losing history.
- **Escrow entries are refused (409) on loans with escrow off, and reconcile only offers escrow or PMI answers when the loan has them.** Those answers can't be right for such a loan.
- **New loans have no category until you pick one (or pass `categoryId` when creating).** Guessing a category could match the wrong payments.
- **`GET /health` says only whether Actual is connected.** It needs no login, and Actual's error text and sync times are for logged-in users (they're in the loan state).
- **A failed re-sync with Actual is a 503, like a failed first load, and is retried on the next request.** It happens on every Actual update or restart and shouldn't look like a tracker bug.
- **An asset value can be 0.** A totaled car or a written-off asset is worth nothing; the original value already allowed 0.
- **Removing a catch-up plan is refused (409) for a month that isn't a missed payment to catch up.** Otherwise it removed whichever plan came next, which may belong to another skip.

## UI

- **The chosen loan is remembered per browser in `localStorage`, and the page works without it.** It's a convenience, not data.
- **Personal loans have no asset by default, with an "Add an asset" button on their Totals screen.** Most personal loans don't buy anything with a resale value.
- **A new mortgage's original home value for PMI starts as the purchase price.** One number to type at first, editable under Setup when the lender used a lower appraisal.
- **`state.homeValues` is replaced by `state.asset.values`.** Values belong to the asset now, whatever its kind.

## Proxy

- **`PROXY_TLS=off` serves plain HTTP for a Cloudflare Tunnel or reverse proxy that handles HTTPS, and is off unless asked for.** The default stays HTTPS, because Actual needs a secure page and most installs open the port directly. With it off, no certificate is generated, and `X-Forwarded-Proto` comes from what's in front (or the connection itself).
- **Every `proxy_set_header` is at the server level.** A location with any of its own inherits none, so until now `Host`, `X-Real-IP`, `X-Forwarded-For` and `X-Forwarded-Proto` never reached Actual, and a client's own `X-Forwarded-Proto` passed straight through.
- **Listening on one address goes through `PROXY_PORT` (`127.0.0.1:5007`)** rather than a new setting. Compose already accepts it, and the default keeps listening on IPv4 and IPv6.
- **The proxy gzips responses itself.** It asks Actual for uncompressed pages so it can add the script tag, so without this Actual's large JavaScript went out uncompressed.

## Tests and docs

- **Migration golden files come from the last single-loan release, stored gzipped under `test/fixtures`.** They prove behavior to the cent and stay out of the Docker image.
- **Screenshots are generated from `dist/ui/preview.html` with Playwright at 1360 px wide.** Reproducible and always made-up data.

## v0.2.0

Defaults chosen while adding the v0.2.0 features. None of them changes the
numbers of a loan saved by v0.1.0; each new option is off until chosen.

### Loan types

- **Student loans are their own type, `student`, with no asset, PMI or escrow, like a personal loan.** A type of its own lets the picker, the sidebar icon and the summary endpoint say what the loan is. Dashboards may now see `type: "student"`; no existing value changed.
- **Migration 3 rebuilds the `loans` table to widen its type check, keeping every id and the AUTOINCREMENT counter.** SQLite can't change a CHECK in place; keeping the counter means a deleted loan's id is never handed to a new loan, so a dashboard's `?loan=<id>` can't silently point somewhere else.
- **A new student loan defaults to 120 monthly payments and monthly interest.** Ten years is the common standard plan; monthly interest stays the default for every type (the field's hint says many student loans use daily interest).

### Asset value from an Actual account

- **The link is per asset (`assets.actual_account_id`, migration 4) and empty for every existing asset.** Nothing changes until someone picks an account.
- **The balance is summed from the account's transactions up to today, with the same `getTransactions` read the reconcile screen uses.** Actual's own `getAccountBalance` runs inside its change-tracking wrapper; summing plain reads keeps every call to Actual a read. Future-dated transactions are left out, as Actual's own balance does.
- **The account's balance becomes the newest value, dated the day it was read; the values entered in the tracker stay as the fallback.** Equity, the chart, the projection and the summary endpoint all work from "the newest value" already, so nothing else had to learn about accounts, and unlinking loses nothing.
- **A negative balance is never used as a value; the entered values are used, with a note.** An asset account in Actual has a positive balance; a negative one means a debt account was picked by mistake.
- **When Actual can't be read, a balance read earlier is kept and flagged; with none, the entered values are used.** A dashboard or the Loans screen keeps working while Actual restarts, and says why the number may be old.
- **Balances are read only for linked accounts, at most every 30 seconds, and only on the loan list, loan state and summary requests.** A tracker with no links never asks Actual for a balance, so existing installs see no new traffic.
- **The summary endpoint's `valueSource` says `Actual account`, without the account's name.** The name is the user's own label and the endpoint never carried account details.

### Extra payments of their own

- **Extra payments live in their own table (`extra_payments`, migration 5), not in `months`.** A month keeps exactly one regular match, as before, and any number of extras sit beside it. Nothing about how v0.1.0 data is stored changes.
- **An extra is placed by its own date, not by the month it was added from.** On a monthly-interest loan it comes off after the last payment due on or before its date, so the next payment's interest is lower (how monthly-accrual servicers apply a curtailment). On a daily-interest loan it lands inside the interest period that contains its date, and interest is split at that day. The Reconcile screen says when an extra lands with another month.
- **Extras are part of `principal` but not of `total`.** `total` is what the regular transaction should be, so matching it is unchanged; principal, the balance, totals and every date after it include the extra.
- **A reconciled month's lock holds the regular payment only, and extras are applied on top.** Adding or removing an extra never changes a reconciled month, and undo removes exactly one extra.
- **An extra dated in a month that isn't reconciled yet still lowers today's balance, equity and payoff.** The money has left; waiting for the next reconciliation would understate equity.
- **A skipped month takes no extras; they carry to the next payment made.** Keeps the skip rules simple. On a daily loan the carried extra counts from the start of that next period (see KNOWN_LIMITATIONS).
- **Extras dated on or before the last payment made before tracking are ignored, and the service refuses them.** The statement balance used as the starting point already includes them.
- **An extra that would overpay the loan is refused.** The schedule caps extras at the balance; refusing at entry keeps the stored amount equal to what was applied.
- **Extras can come from Actual (any unused payment in the loan's category near the month) or be entered by hand.** An extra paid from another account or category still counts. A bank transaction can be used once, as a regular match or as one extra.

### Payoff date and what-if

- **Real extra principal already moved the payoff date in v0.1.0; v0.2.0 adds tests that pin it, for extras inside the regular payment and for extras of their own, along with the PMI request date.** Nothing to fix.
- **What-if runs on the server against the saved schedule, with every recorded payment, extra, skip and lock, and writes nothing.** The answer starts from where the loan really is, and a test checks the database is unchanged after it.
- **The monthly extra applies from the next payment not yet matched or skipped; the lump sum is a hypothetical extra payment on its own date.** It uses the same engine code as a real standing extra and a real extra payment, so tests prove "try it" and "make it real" give the same payoff to the cent.
- **The headline is the payoff date and how much sooner, then what's owed and equity on chosen dates; interest is shown smaller.** As asked: interest stays available but isn't the headline.
- **Comparison dates default to 1, 5 and 10 years from today, and can be changed.** Short, medium and long horizons without typing.
- **"Make this my standing extra" records a standing-extra change from the next unpaid payment, on top of any standing extra already in place, and can be removed from the same screen.** It uses the adjustment the reconcile flow already writes, so nothing new is stored; reconciled months keep what they paid. The lump sum is never saved: when it's really paid, it's recorded as an extra payment.
- **Equity on a future date uses the asset's projected curve when it has one, otherwise its value today.** The same value on both plans, so the difference is only what's owed.

### Daily interest

- **Shipped: daily accrual per loan, off by default (monthly).** It existed in v0.1.0; v0.2.0 adds dated extra payments, so a mid-month extra cuts interest only for the days after it. A three-period example worked by hand (with an extra and an early payment) is a test, to the cent.
- **Within a period with extras, balance-days are summed and rounded once.** With no extra this is exactly v0.1.0's single rounding, so existing daily loans keep every cent.

### Fees

- **One-off fees gain an optional date and "added to the balance"; existing fees keep their shape and meaning.** An undated fee is still paid at opening, `financed` still means it's in the amount borrowed. The new keys are only written when used, so a v0.1.0 setup saves byte for byte the same.
- **A dated fee paid separately is shown on the month its date falls in and counted in the totals, but is never part of the payment or the balance.** The regular payment still matches the bank; the fee is visible.
- **A fee added to the balance needs a date after the loan was opened.** One added at opening is part of the amount borrowed, which `financed` already covers; refusing the overlap keeps the two from being counted twice.
- **A fee added to the balance keeps the payment the same, so the loan runs longer; interest accrues on it from its date.** Like interest added by a skipped month. Lenders that re-amortize instead can be matched with a P&I override.
- **Fees use the same dated-event placement as extra payments.** Monthly loans apply them after the payment due on or before their date; daily loans split the interest period at the date. One rule to learn and test.
- **A yearly fee can be charged with the payment (default, v0.1.0 behavior) or separately.** Charged separately, it stays on payments 1, 13, 25 even when that month is skipped or reconciled, since it isn't part of the payment.
- **Schedule totals keep `fees` as yearly fees and add `oneOffFees` and `feesAdded`.** Existing readers of `fees` see the same number; the new totals are additions.

### Effective rate

- **The effective rate is the yearly rate, compounded monthly, that makes what was received equal what is paid back on the original schedule, and it's always labeled an estimate.** It is the effective annual rate (EAR), not a regulatory APR; it says one plain thing and a short explanation sits under it.
- **Received is the amount borrowed less fees paid at opening and fees financed into it; paid back is principal and interest, yearly fees and later one-off fees.** That's the standard way fees raise a loan's real rate. A fee added to the balance counts through the extra payments it causes.
- **PMI, escrow and extra principal are left out, and it follows the original schedule.** PMI and escrow are insurance and taxes, extra principal is a choice, and skips are events; the rate describes the loan's terms.
- **Shown on the Overview under the totals, not in the headline cards.** It's context for the cost of the loan, not something tracked month to month.

### Importing the lender's amortization table

- **CSV only; no PDF.** Lenders' PDFs differ in layout, many are scans, and pulling a table out of one reliably needs either a heavy dependency or guesswork per lender. Every spreadsheet and most lender portals can save CSV. Recorded in KNOWN_LIMITATIONS.
- **The file is read in the browser (delimiter, quotes, number and date formats guessed, every column mappable) and only the parsed months are sent.** The file never reaches the server, and the server checks every number it's sent.
- **Months are matched by payment number when the file has one, otherwise by the month of the date.** Lenders' dates can be a day or two off the due date; the month is what matters.
- **Imported months are stored per loan and payment (`bank_schedule`, migration 6); importing a month again replaces it.** Re-importing a corrected table needs no clean-up first, and removing one month or all is one click.
- **An imported month uses the lender's interest and principal exactly; penny offsets, extras and fees still apply on top, and the P&I override still sets every other month.** The table replaces only what it says.
- **Reconciled, skipped and pre-tracking months keep what they have, and the preview says so.** A reconciled month is a fact; undoing it lets the imported numbers apply.
- **The lender's balance column is a check, not a value: the tracker's balance carries on from the imported principal, and later months recalculate from the balance the table leaves.** With no extras and a table that starts where the loan did, the two agree to the cent and the preview says so; when they don't (extras recorded here, a table that starts elsewhere) the preview shows the difference instead of silently overwriting the real balance.
- **The preview runs on the server against the real schedule and saves nothing; "Use these months" saves.** Same pattern as what-if.

### README and the desktop app

- **The README now opens with what the add-on is, its requirements and its main limits, before installing.** People were installing it for setups it can't serve (a hosted Actual, the desktop app).
- **The desktop app is called "not supported (untested)", never "works".** It renders its own bundled pages, so the proxy's script tag never reaches it; supporting it would mean changing the desktop app itself, which this add-on doesn't do.

### Balance cross-check

- **One optional Actual account per loan (`loan_settings.balance_account_id`, migration 7), empty for every existing loan.** Off until someone picks one; nothing else reads it.
- **The amounts are compared without their sign.** Actual shows a loan account's balance as a negative number (what's owed); the tracker shows what's owed as a positive one.
- **The tracker's principal balance today is compared, not what's owed with deferred or past-due amounts.** A loan account in Actual normally follows principal, split out of each payment.
- **A difference is shown with the likeliest reason, never "fixed".** Read-only: the tracker can't and won't change the account.
- **`PUT /settings` still clears the category when `categoryId` is missing, as in v0.1.0; `balanceAccountId` changes only when it's sent.** The existing route and the existing UI call keep their behavior.

## v0.2.1

### Skipped months on a daily-interest loan

- **On a daily-interest loan, *interest is added to the balance* doesn't add it: the interest keeps building from the last payment made, and the next payment made pays it first.** That is how simple interest works, and how a lender treated a real skipped payment: adding a month's interest to the balance charged interest on interest, and the tracker drifted from the lender by $0.75 over one skipped month. Measured from a real statement, the fixed schedule matches every balance to the cent. Monthly-interest loans are unchanged.
- **The next payment's interest is one stretch, from the last payment made to this one, rounded once**, like the lender's. The skipped row shows the interest built up so far (`accruedInterest`) without changing the balance, and an extra paid during the skipped month counts from its own date.
- **When the built-up interest is more than the next payment, the rest is added to the balance** (`capitalizedInterest` on that payment). Keeping it as unpaid interest would need a balance of its own all the way through the summary and equity; it takes four or more skipped months in a row. Recorded in KNOWN_LIMITATIONS.
- **Rows carry `interestThrough`, the date interest is paid up to: the day the payment was made on a daily-interest loan, the due date on a monthly one, and the last payment made's date on a skipped daily month.** The payoff estimate's per diem runs from it, so it no longer counts days already paid for (it counted from the due date). The v0.1.0 golden test records this as a deliberate correction of one per diem on its daily loan.

### Recalculating reconciled months

- **Locks stay as they are until the user recalculates; nothing changes them silently.** A reconciled month is what the user agreed with their bank; a setup edit or a new version of the math shouldn't move it behind their back.
- **The state says when locks disagree with today's setup and math (`recalculation`), with the balance before and after, and the UI offers it on Overview, Reconcile and Setup.** The check regenerates the schedule without locks; it adds one schedule generation per state when nothing changed.
- **What was paid stays the bank's amount. Months are worked out again in order, each from the balance the one before leaves.** When the setup now expects a different payment, the difference goes to principal (extra principal when more, a negative offset when less), as a lender applies whatever arrives; the review shows it per month so an escrow or PMI change can be answered by undoing and matching again instead.
- **Only interest, principal, total, escrow, PMI and the fee decide whether a lock changed.** A shorter term with the same rate doesn't change what a past payment paid, so it isn't offered.
- **Nothing is saved while any month can't be recalculated** (a payment that no longer covers the interest, or a month no longer on the schedule). Partial recalculation would leave later months built on a balance the user didn't choose.
- **No undo; the review points to a backup.** Recalculating back after changing the setup back restores the amounts in practice.

### What if

- **The page leads with one question and one answer.** It shows what is paid now, takes an extra each month (with one-click amounts: round up to an even payment, or a few dollars more, sized to the payment) or a lump sum, and answers in one sentence over a two-column table: monthly payment, payoff month, payments left, interest still to pay.
- **"Interest still to pay" replaces "interest over the loan"**: it counts from the first payment the extra would go with, so already-paid interest doesn't make the saving look small. `WhatIfPlan` adds `paymentsLeft`, `interestLeft` and `payment`; the result adds `next`. Existing fields are unchanged.
- **Owed and equity on chosen dates are folded away**, and the dates are plain date inputs. They answer a narrower question than the payoff, and three "Compare on" fields next to the amounts made the page look like a form to fill in.

## v0.2.2

### Payments booked as deposits (issue #2)

- **Transactions going into an account are listed for matching too, marked *deposit*, after the payments with the same match status.** Some people book a loan payment as a deposit to the loan's own (on-budget) account in Actual, with the loan's category, instead of as a payment out of checking. Those were left out, so the month couldn't be reconciled. A deposit can also be a refund, so it never sorts above a payment unless it matches the schedule.
- **Matching and extra payments compare and store the amount without its sign.** Only a zero amount is refused.

### Lender table columns (issue #3)

- **"Payment #" and "Payment" are now "Payment number" and "Payment amount", with a note on which columns are required.** They read as the same column twice. No change to how a file is read.


## v0.2.3

### Showing Loans as the current sidebar item

- **The current link's selected look is hidden with inline styles, never by swapping classes.** Actual styles menu items, More's sub-items and account links with different classes, and an account page marks both the account and *All accounts* as current. Swapping classes gave those links the menu items' font, size and padding. Selected links keep their 4px left border (Actual takes it out of the padding), so making it transparent leaves the text in place; Loans gets the same bar as an inset shadow.

### Connection status after a restart

- **The loan state request retries a failed connection before reporting it, waiting at most 4 seconds.** The banner showed the last attempt's error however old it was, and loan screens without a linked account never ask Actual again, so an error from a few seconds before Actual started stayed until something else did. Requests arriving together share one try.
- **The startup warm-up keeps trying for about 15 minutes** (5, 10, 15 seconds apart, up to a minute), then leaves retrying to requests.
- **Old release notes live in `past-releases/`;** only the current version's notes stay at the root.


## v0.2.4

### Version, privacy and terms

- **The version comes from `package.json` at build time** (an esbuild define in `scripts/build-ui.mjs`), so the footer always matches the image that is running, and bumping `package.json` is the only step at release time. The health endpoint doesn't report it, since it needs no login.
- **Settings holds About, Privacy and Terms for the whole tracker, not one loan**, as a screen next to Backup in the loan tabs, and the footer opens it at the matching section.

### Kelley Blue Book

- **No automatic KBB lookups.** KBB has no public API; the only way to fetch a value is to scrape the price widget on its pages, which its terms don't allow, which breaks when KBB changes its pages, and which would break the promise that the tracker contacts nothing but Actual. A link that opens KBB in the user's own browser, plus a quick form, gives the same numbers.
- **The trade-in value sits beside the value it was looked up with (`asset_values.trade_in_cents`, migration 9), and never drives equity.** KBB returns both at once, so one entry holds both. Equity uses the private-party value as before; the Equity card adds equity if traded in. The trade-in field shows only for Kelley Blue Book, since an appraisal or a dealer offer is one number.
- **Mileage is optional on every vehicle value (`asset_values.mileage`, migration 8).** It records what the value was priced at, and the KBB panel shows the last one to start from.
- **The reminder appears when a vehicle's value is 90 days old or more,** counting from the purchase date when no value has been entered, and only when the value isn't read from an Actual account. Homes change slowly and get no reminder.
- **The value source is a list with *Other*,** instead of free text with hidden suggestions, so appraisals and dealer offers are easy to find. Older free-text sources are kept as they are.


## v0.2.5

### Security hardening

- **The backend makes `/data` owner-only (`chmod 700`) at start and runs with `umask 077`.** The folder holds the loans, the pre-upgrade copies and `@actual-app/api`'s downloaded budget with its own periodic backups, and Docker's default umask left them readable by every account on the host. The container's `node` user is uid 1000, usually the host owner, so nothing changes for them. Files from earlier versions keep their modes; the private folder already blocks access to them, and the release notes give the `chmod` to tighten them.
- **The proxy sets `server_tokens off`.**
- **The login cache drops expired entries on each check** instead of keeping every token it ever accepted until a restart. The five-minute lifetime is unchanged: shorter would ask Actual on most clicks, and Actual doesn't revoke a session on sign-out anyway.
- **The deprecated `?token=` form of the summary token stays for now,** so existing dashboards keep working. It is off unless `SUMMARY_TOKEN` is set.


## Email report (unreleased)

Built from the separate `actual-budget-email-report` project, which ran as
its own container configured through `.env`.

- **Settings live in the tracker's database and are edited on the Email report screen (you).** Nothing about email goes in `.env`, so changing a recipient or the schedule needs no restart. Migration 10 adds `email_report` (one row).
- **The SMTP password has a table of its own (`email_secret`) that backups leave out and restores leave alone.** A backup file is downloaded and kept anywhere; a mail password in it would be the one secret in the file that works outside the tracker. The API takes the password but never returns it, only whether one is saved. It is stored as plain text, like `.env`, protected by the owner-only `data/` folder: encrypting it would need a key stored right beside it.
- **The email report has its own sidebar item, above Loans, instead of a section of Settings.** It covers the whole budget, not loans, and it is set up and checked often enough (preview, send now, why the last send failed) that a section next to About, Privacy and Terms was hard to find. It shares the loans screen's overlay, top bar handling and history: `#email-report` works like `#loans`.
- **The email report is the tracker's only outside connection besides Actual, and it is opt-in.** Until a mail server is entered and something is sent, the tracker contacts nothing but Actual, as before. The Privacy page and FAQ say what is sent and to whom.
- **Days of the week and a time instead of a cron line.** Checkboxes are easier than `0 9 * * 2,4,6`, and that covers what the old project's default did. The schedule runs in the tracker's `TZ`. A timer re-checks at least hourly; each send is claimed in the database first (`last_slot`), so a restart can't send it twice. A send missed while the tracker was down goes out if it starts again within 15 minutes; changing the settings never sends at once.
- **Reading stays read-only.** Two read methods were added to `BudgetSource`: every transaction line in a date range, and a budget month's totals.
- **Net worth counts every open Actual account, plus the tracker's loans and assets that no open Actual account already holds.** The old project's "net worth" was only on-budget cash. A loan with a cross-check account, or an asset valued from an account, is already in that account's balance.
- **Budget verdict by pace.** "Ahead of pace" when the share of the budget spent runs more than 10 points ahead of the share of the month gone, instead of fixed 75% and 100% thresholds that say "on track" on the 3rd with 74% spent.
- **Watched categories are picked from the budget's list and stored by id,** instead of typed names that had to match exactly. A category removed from Actual is reported in the email.
- **Everything from Actual is HTML-escaped in the email.** Payee names come from bank imports.
- **nodemailer 10**, the current major version; 8 has open advisories. Its file and URL access is turned off, since every message is built in the tracker.
- **Custom reports from Actual are worked out in the tracker (you).** Actual stores a report's definition and does the math in its web app, so the API can't return the numbers. `custom-report.ts` follows that code (v26.12.0); it was compared with the real thing on one budget, 14 saved reports and 1,000 random ones, for both 26.10.0 and 26.12.0, and every total, line and interval matched. Check it again when `@actual-app/api` moves to a version that changes Actual's report code.
- **A saved report's filters are turned into a query by Actual itself,** through the `make-filters-from-conditions` message, instead of rewriting the filter rules. The message channel could also change a budget, so it stays private to `actual.ts`, typed to that one message.
- **A report that can't be worked out says so in its place.** It never shows partial numbers, and the rest of the email still goes out.
- **The email's charts are HTML tables and blocks, with no images.** Mail apps drop SVG and scripts and block remote images. Shared styles sit on rows and in a few classes to stay under Gmail's 102 KB.
