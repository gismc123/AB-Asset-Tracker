# AB Asset Tracker v0.2.5

A security update. The tracker's data folder holds your loans, your
backups and a downloaded copy of your Actual budget, and until now other
user accounts on the same machine could read it. From this version, only
the account that runs the tracker can. There are no new features and
nothing changes on screen.

## Fixed

- **The data folder is private to its owner.** When the tracker starts, it
  now locks the `data/` folder so only its owner can open it. Every file it
  creates there (the database, the copies it makes before upgrades and
  restores, and Actual's budget cache and its backups) can be read and
  written by the owner only.
- **The proxy no longer shows its nginx version.** Response headers and
  error pages now just say `nginx`.
- **Signed-out sessions are forgotten.** The tracker remembers a valid Actual
  login for up to five minutes, so it doesn't ask Actual on every click.
  Expired entries are now cleared instead of staying in memory until the
  tracker restarts.

## Upgrading from v0.2.4

1. Update as usual, from the `ab-asset-tracker` folder:
   ```sh
   git pull
   docker compose up -d --remove-orphans
   ```
2. **Recommended:** make your settings file private too. It holds your
   Actual password and isn't changed by the update:
   ```sh
   chmod 600 .env
   ```

The database doesn't change, so there's no need for a backup first, and you
can go back to v0.2.4 by checking out the `v0.2.4` tag and rebuilding.
Backups move freely between v0.2.4 and v0.2.5.

Files the tracker created before this version keep their old permissions,
but other users can no longer reach them, because the folder that holds
them is now private. To tighten them as well:

```sh
chmod -R go-rwx data
```

The summary endpoint is unchanged (still version 2, same fields).

Release notes for earlier versions are in
[past-releases/](https://github.com/gismc123/AB-Asset-Tracker/tree/main/past-releases).

## Compatibility

Built and tested against `@actual-app/api` 26.10.0 and Actual 26.10.0,
the same as v0.2.4.

## Known limitations

See [docs/KNOWN_LIMITATIONS.md](https://github.com/gismc123/AB-Asset-Tracker/blob/main/docs/KNOWN_LIMITATIONS.md).
Amounts are still shown in US dollar format whatever your budget's
currency; following Actual's currency setting is planned (see
[docs/ROADMAP.md](https://github.com/gismc123/AB-Asset-Tracker/blob/main/docs/ROADMAP.md)).
