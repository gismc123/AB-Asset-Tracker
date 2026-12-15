# Known limitations

What AB Asset Tracker doesn't do, or does only approximately. Most of these
are open to contributions; see [CONTRIBUTING.md](../CONTRIBUTING.md). What
is planned, and in what order, is in the [roadmap](ROADMAP.md).

## Loans

- **Monthly payments only.** Biweekly, weekly or semimonthly schedules
  aren't modeled.
- **Fixed rates only.** Adjustable-rate loans, interest-only periods,
  balloon payments and loan modifications can't be modeled. For a loan
  already under way you can enter where it stands today, but rate changes
  aren't followed. A renegotiated rate has to be set up as a new loan
  that's already under way.
- **Daily interest uses a 365-day year**, including in leap years. Lenders
  that count 366 days in a leap year, or 360-day years, differ by a few
  cents a month; use a penny offset or follow your statement.
- **An extra payment made in a month skipped as *missed now, caught up
  later* or *deferred to payoff* waits for the next payment made.** On a
  daily-interest loan it then counts from the start of that next interest
  period, so the schedule charges a few days more interest on it than your
  lender does. (A month skipped as *interest is added* on a daily-interest
  loan counts it from its own date.)
- **Several skipped months in a row on a daily-interest loan:** if the
  interest that built up is more than the next payment, the rest is added
  to the balance. Some lenders keep it as unpaid interest instead, paid
  first by later payments; the balance then differs by the interest on that
  amount, usually cents.
- **The payoff estimate is an estimate.** It adds simple daily interest to
  what you owe, from the day the last payment was made on a daily-interest
  loan and from the last due date on a monthly one. Your lender's payoff
  quote has the final word; enter it under Setup.
- **One yearly fee per loan**, charged with the first payment of each loan
  year, not by calendar year or quarter. A charge your lender adds to the
  rate on the balance and collects inside the monthly payment (for example
  "rate plus 1% a year") matches better when you add it to the interest
  rate instead.
- **The lender's amortization table can be imported from CSV only.** PDF
  tables aren't read: save the table as CSV from a spreadsheet first. The
  table's balance column is used as a check, not copied, so after extra
  payments recorded here the tracker's balance (the real one) and the
  table's (which doesn't know about them) differ; re-import the lender's
  updated table, or remove the imported months from that point on.
- **No revolving credit.** Credit cards, lines of credit (including HELOCs)
  and 0% "pay in X months" installment plans aren't amortizing loans and
  can't be tracked.

## Mortgages

- **PMI dates follow U.S. conventional-loan rules** (Homeowners Protection
  Act). FHA MIP, VA funding fees, USDA guarantee fees and lender-paid PMI
  have no rules of their own. Insurance that lasts the life of the loan, or
  ends on a date you know, can be tracked with *Keep PMI until I record it
  removed* and a recorded removal.
- **PMI removal is a payment, not a date.** It's recorded from a payment
  number onward; a premium refund or a partial last month isn't modeled.
- **Escrow is for mortgages only**, and its ledger starts empty for a loan
  that was already under way.

## Assets and equity

- **One asset per loan, and one loan per asset.** Two loans on the same
  home (a first mortgage and a home equity loan, or a mortgage split into
  two parts) can't share it, so combined equity across both isn't
  calculated.
- **Projected values are rough curves**, a fixed yearly percent. They are
  labeled estimates and never change today's equity; enter real values from
  an appraisal or pricing guide now and then.

## Actual integration

- **Read-only by design.** The tracker never creates transactions,
  schedules or categories in Actual.
- **Your loan accounts in Actual aren't updated.** If you split each payment
  into principal, interest and escrow in Actual so a loan account's balance
  stays right, you still enter those splits yourself. The tracker works out
  the numbers but doesn't write them.
- **One budget (one Sync ID) per install.**
- **Every Actual user sees every loan.** With Actual's multi-user (OpenID)
  login, anyone who can log in to the server can see and change all loans,
  whichever budgets they can open in Actual. The tracker has no users or
  permissions of its own.
- **Desktop layout only.** Narrow windows and phones use Actual's mobile
  layout, which has no sidebar, so Loans is hidden there.
- **The Actual desktop app isn't supported, and is untested.** It shows its
  own built-in copy of Actual's pages, which never pass through the
  add-on, so it has no Loans tab. Open Actual in a browser on the add-on's
  port instead.
- **The sidebar item depends on Actual's page markup.** A big Actual update
  can hide it until the add-on is updated; Actual keeps working either way.
- **One bank transaction per regular payment.** A regular payment made in
  two transactions can't be matched to one month, unless it is one split
  transaction in Actual. Extra principal paid on its own is separate: a
  month can have any number of those.
- **Dollar formatting.** Amounts are always shown with a `$` sign and US
  number formatting (`1,234.56`), whatever currency your budget is in. The
  math itself works for any currency with two decimals.
- **English only.**

## Email report

- **One report, one schedule, one list of recipients.** Everyone gets the
  same email; there's no per-recipient content or schedule.
- **Days of the week and one time.** No "first of the month" or several
  times a day.
- **A send more than 15 minutes late is skipped.** If the tracker is down
  at send time, it doesn't catch up later; the next scheduled day sends as
  usual.
- **The mail server's certificate must be valid.** A mail server with a
  self-signed certificate can't be used over SSL/TLS or STARTTLS.
- **Reports from Actual are redrawn, not copied.** Totals follow Actual's
  own rules, but the email draws its own bar charts whatever graph the
  report uses. It shows the eight biggest lines (the rest are added up),
  the latest 24 intervals in the chart and the latest 6 in the table;
  totals always cover the whole report. Payments show as positive amounts.
- **No budgeted-amount or by-tag reports, and no built-in report cards** (Net Worth,
  Cash Flow and so on): only custom reports saved in Actual.
- **Gmail hides the end of an email over 102 KB.** Eight long reports come
  close; the preview warns when the email is over.
- **Classic Outlook for Windows** may show square corners and leave out the
  column charts. The figures are still there.
- **Dollar formatting**, as on every screen.
- **Income and spending follow Actual's budget only roughly.** They count
  on-budget transactions by category, so they can differ a little from
  Actual's own reports (for example, an uncategorized deposit counts as
  income).

## Summary endpoint

- **One shared token** for every dashboard; there are no per-client tokens
  or scopes.
