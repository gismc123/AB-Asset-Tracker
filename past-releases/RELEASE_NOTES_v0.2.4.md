# AB Asset Tracker v0.2.4

You can now see which version you're running, read the privacy notice and
terms of use, and keep closer track of what your vehicle is worth: look it
up on Kelley Blue Book in one click, record the trade-in value and mileage
with it, and watch the value change over time.

## New

- **Version, Settings, privacy and terms.** Every Loans screen has a footer
  with the version you're running (linked to its release notes) and links
  to **Settings**, **Privacy** and **Terms**. **Settings**, at the end of
  the loan tabs, has three sections:
  - **About:** the version, release notes, source code, license, FAQ and
    where to report a bug.
  - **Privacy:** what the tracker stores and where, who can see it, and
    that it has no analytics and makes no outside connections.
  - **Terms of use:** the MIT license, no warranty, and that the numbers
    are estimates, not financial advice.
- **Check value on KBB.** On a vehicle's value screen, **Check value on
  KBB** opens Kelley Blue Book's *What's my car worth* page in a new tab,
  with the VIN from **Details** ready to copy. Kelley Blue Book has no public
  API, so the tracker never contacts it; you add the values you find there.
- **Trade-in value and mileage.** With **Kelley Blue Book** as the source,
  enter the Private Party value and, optionally, the Trade-in value and the
  mileage. Equity uses the private-party value. The Equity card also shows
  what your equity would be if you traded the vehicle in.
- **Value over time.** A new chart under the value card shows every value
  you've recorded, from the purchase price on, with a second line for
  trade-in values on vehicles. Hover a point for its date, source and
  mileage.
- **Choose where a value came from.** The value's source is now a list.
  For a vehicle: Kelley Blue Book, dealership appraisal, private appraisal,
  dealer offer or online estimate. Choose *Other* to type your own. The
  newest value is always the one equity uses.
- **A reminder when a vehicle's value is old.** When a vehicle's value is
  more than three months old, the Overview says so, with a button to update
  it. Vehicles valued from an account in Actual don't get the reminder.

## Upgrading from v0.2.3

1. **Back up first.** Open **Loans**, click **Backup**, and **Download
   backup**.
2. Update as usual, from the `ab-asset-tracker` folder:
   ```sh
   git pull
   docker compose up -d --remove-orphans
   ```

The database gains two columns, for mileage and trade-in values. The
tracker saves a copy of your database in `data/` before it changes
anything, and nothing you've already entered or reconciled changes.

To go back to v0.2.3, check out the `v0.2.3` tag and rebuild. It keeps
working with the updated database, without the mileage and trade-in values.
A backup file downloaded from v0.2.4 can only be restored into v0.2.4 or
later.

The summary endpoint is unchanged (still version 2, same fields).

Release notes for earlier versions are in
[past-releases/](https://github.com/gismc123/AB-Asset-Tracker/tree/main/past-releases).

## Compatibility

Built and tested against `@actual-app/api` 26.10.0 and Actual 26.10.0,
the same as v0.2.3.

## Known limitations

See [docs/KNOWN_LIMITATIONS.md](https://github.com/gismc123/AB-Asset-Tracker/blob/main/docs/KNOWN_LIMITATIONS.md).
Amounts are still shown in US dollar format whatever your budget's
currency; following Actual's currency setting is planned (see
[docs/ROADMAP.md](https://github.com/gismc123/AB-Asset-Tracker/blob/main/docs/ROADMAP.md)).
