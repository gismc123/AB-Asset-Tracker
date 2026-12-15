# AB Asset Tracker

[![Support this project on Patreon](https://img.shields.io/badge/Patreon-Support%20this%20project-F96854?logo=patreon&logoColor=white)](https://patreon.com/IvanS1123)

A **Loans** section for a self-hosted [Actual Budget](https://actualbudget.org)
server. It follows each of your loans (mortgages, car loans, personal loans,
student loans) and what they paid for: payment number, principal vs. interest, payoff date,
and equity, meaning what the home or vehicle is worth minus what you still
owe. Each month you match the payment that synced into Actual, and the
schedule stays in step with your lender.

It's an add-on that sits in front of Actual. Actual itself is never modified
and the tracker never writes to your budget. It is a community project, not
affiliated with or endorsed by the Actual Budget project.

![The Overview screen of a sample mortgage: payment number, balance, percent paid, equity, a balance chart and the PMI countdown, with the Loans list in the sidebar](docs/screenshots/overview.png)

> All numbers in this README, the screenshots, the tests, and the sample files are made up.

## What is this?

AB Asset Tracker is an independent, open source add-on for a self-hosted
Actual Budget server. It runs in two small containers next to your Actual
server and adds a **Loans** tab to Actual's sidebar, where you track your
loans and what they paid for. It only ever reads from your budget: it never
creates, changes or deletes anything in Actual. It is not part of Actual
and is not affiliated with or endorsed by the Actual Budget project.

## Requirements

- **A self-hosted Actual server**: one you run yourself, on a machine where
  you can also run Docker containers. A hosted Actual service where you
  can't add containers won't work.
- **Docker with the Compose plugin, and git**, on that machine (Linux,
  macOS or Windows; a Raspberry Pi works).
- **For an existing Actual, its port published** (5006 by default), so the
  add-on can reach it. If you run Actual in Docker, its compose file needs
  a `ports:` line such as `"5006:5006"`. Install step 1 checks this.
- **Actual in a web browser, opened through the add-on's port** (5007 by
  default) instead of Actual's own port. The add-on adds the Loans tab to
  the pages it passes through, so Actual opened any other way has no
  Loans tab.
- **A desktop-sized browser window.**

## Known limitations

- **The Actual desktop app is not supported** (it is untested). The
  desktop app shows its own built-in copy of Actual, which never passes
  through the add-on, so it has no Loans tab. Use Actual in a browser.
- **No mobile layout.** On a phone or a narrow window Actual switches to
  its mobile layout, which has no sidebar, so Loans is hidden.
- **Read-only toward Actual.** Payment splits, loan account balances and
  everything else in your budget stay yours to enter. (The optional
  [email report](#email-report) only reads, too.)
- More, including loan types it can't model yet, in
  [docs/KNOWN_LIMITATIONS.md](docs/KNOWN_LIMITATIONS.md).

---

## Contents

- [What is this?](#what-is-this)
- [Requirements](#requirements)
- [Known limitations](#known-limitations)
- [Install](#install)
  - [Stuck? What to check](#stuck-what-to-check)
  - [Behind Caddy](#behind-caddy)
  - [Behind a Cloudflare Tunnel or another HTTPS proxy](#behind-a-cloudflare-tunnel-or-another-https-proxy)
- [Update](#update)
- [Uninstall](#uninstall)
- [What it does](#what-it-does)
- [Using it](#using-it)
- [Configuration reference](#configuration-reference)
- [How it works](#how-it-works)
- [Support the project](#support-the-project)

More documentation:

- [FAQ](docs/FAQ.md)
- [Troubleshooting](docs/TROUBLESHOOTING.md)
- [Read-only summary endpoint](docs/SUMMARY_ENDPOINT.md)
- [Compatibility](docs/COMPATIBILITY.md)
- [Development](docs/DEVELOPMENT.md)
- [Known limitations](docs/KNOWN_LIMITATIONS.md) and the [roadmap](docs/ROADMAP.md)

---

## Install

About 15 minutes. You only do this once. If you get stuck, jump to
[Stuck? What to check](#stuck-what-to-check): the step where it stops
usually tells you what's wrong.

### How it fits together

The add-on is **two small containers that sit in front of your Actual**.
You open Actual through the add-on's port (5007) instead of Actual's own
port (5006). The add-on passes everything through to Actual and adds the
Loans tab on the way.

```
 browser ──▶ add-on :5007 ──▶ your Actual :5006
             (adds Loans)     (not changed)
```

That means:

- **Your Actual container stays exactly as it is.** You don't move it,
  rebuild it or change its settings.
- **The add-on gets its own folder and its own small compose file.** Even
  if you keep all your other services in one big `docker-compose.yml`, you
  don't add the add-on to it. It runs on its own and reaches Actual
  through the port Actual already publishes on this machine.
- **A reverse proxy (Caddy, Nginx Proxy Manager, Traefik) or a Cloudflare
  Tunnel stays too.** At the very end you point it at port 5007 instead
  of 5006. That's the only change to it.

### Before you start

You need:

- [ ] A Linux, macOS or Windows machine (a Raspberry Pi works) with **Docker**
      and the **Compose plugin**. Check with `docker compose version`.
- [ ] **git**. Check with `git --version`.
- [ ] Your **Actual server password**, the one on Actual's login screen.
- [ ] Your budget's **Sync ID**: in Actual, *Settings → Show advanced
      settings → Sync ID*. (On a fresh install you get it in step 7.)

Run every command below in a terminal on the machine where Docker runs.

<details>
<summary><b>Windows with WSL</b> (Docker inside Ubuntu, with or without Docker Desktop)</summary>

That works. Run every command in your **Ubuntu (WSL) terminal**, not in
PowerShell. Put the add-on in your Linux home folder (`cd ~` first), not
under `/mnt/c/...`: the tracker's database is happier on the Linux side.
Your Windows browser reaches the containers at `http://localhost:...` as
usual.

</details>

Then pick your setup:

| | Setup | Pick it if |
|---|---|---|
| **A** | **Existing Actual** | You already run Actual, for example in its own Docker container or in your big compose file next to other services. Most people. Your Actual container isn't touched. |
| **B** | **Fresh install** | You don't run Actual yet. This starts Actual and the add-on together. |

### Step 1 (setup A only): Check that Actual answers on port 5006

The add-on reaches your Actual through the port Actual publishes on this
machine, so check that first:

```sh
curl -I http://localhost:5006
```

| What you see | What it means |
|---|---|
| `HTTP/1.1 200 OK` | Actual uses **plain HTTP**. Good. Remember `http` for step 4. |
| `Empty reply from server`, or a message about SSL or HTTP being sent to an HTTPS port | Actual may use **HTTPS**. Try `curl -kI https://localhost:5006`. If that says `200 OK`, remember `https` for step 4. |
| `Connection refused` | Port 5006 isn't published on this machine. See below. |

**Connection refused?** Actual is probably reachable only inside Docker
(for example by your reverse proxy, by container name). Open the compose
file Actual is in, find the Actual service, and make sure it has:

```yaml
    ports:
      - "5006:5006"
```

Then run `docker compose up -d` **in that compose file's folder** (this
restarts Actual with the port published; its data isn't affected) and run
the `curl` line again.

- Use `"5006:5006"`, not `"127.0.0.1:5006:5006"`. On Linux the add-on's
  containers reach this machine through Docker's network, and a port
  bound to `127.0.0.1` only answers on this machine itself.
- Actual on **another machine**? Run the same check there, and use that
  machine's address in step 4.

### Step 2: Download

```sh
git clone https://github.com/gismc123/AB-Asset-Tracker.git ab-asset-tracker
cd ab-asset-tracker
```

This makes a folder called `ab-asset-tracker`. Every command from here on
runs inside it.

### Step 3: Create your settings file

```sh
cp .env.example .env
mkdir -p data certs
```

### Step 4: Fill in `.env`

Open the file:

```sh
nano .env
```

Change the lines below and leave everything else as it is. Each of these
lines is already in the file, so edit the existing line instead of adding
a second one. In `nano`, save with **Ctrl+O** then **Enter**, and leave
with **Ctrl+X**.

**Setup A (existing Actual):**

```ini
COMPOSE_FILE=compose.existing-actual.yml
ACTUAL_SERVER_URL=http://actual:5006
ACTUAL_UPSTREAM=http://actual:5006
ACTUAL_PASSWORD=your-actual-server-password
ACTUAL_SYNC_ID=your-budget-sync-id
TZ=America/Denver
```

- **`http` or `https`:** use what step 1 showed, in both URLs.
- **Keep the word `actual` exactly as written.** It isn't your Actual
  container's name. It's a nickname the add-on uses for *this machine*,
  so it works whatever your Actual container is called.
- **Actual on another machine?** Use its address instead, for example
  `http://192.0.2.10:5006`.
- **Caddy, another reverse proxy or a Cloudflare Tunnel in front of
  Actual?** Also set `PROXY_TLS=off`, because that already handles HTTPS.
  It's exactly `off` (or `on`), not `false`. See
  [step 9](#step-9-optional-put-your-reverse-proxy-or-tunnel-in-front).
- Actual uses a self-signed certificate? See
  [Actual uses a self-signed certificate](#actual-uses-a-self-signed-certificate).

**Setup B (fresh install):**

```ini
COMPOSE_FILE=docker-compose.yml
ACTUAL_SERVER_URL=http://actual:5006
ACTUAL_UPSTREAM=http://actual:5006
TZ=America/Denver
```

Leave `ACTUAL_PASSWORD` and `ACTUAL_SYNC_ID` empty for now; you fill them in
at step 7. Also create the folder for Actual's data: `mkdir -p actual-data`.

**Both setups:** `TZ` is your timezone as a
[tz database name](https://en.wikipedia.org/wiki/List_of_tz_database_time_zones),
such as `America/New_York` or `Europe/Berlin` (it decides what "today" is).
`COMPOSE_FILE` tells Docker Compose which setup you chose, so every command
from here on is plain `docker compose`, with no `-f`.

### Step 5: Start it

```sh
docker compose up -d
```

The first start builds two small images, which takes a few minutes (longer
on a Raspberry Pi). Later starts take seconds. Then check:

```sh
docker compose ps
```

You should see two services, `asset-tracker-backend` (*healthy* after a
minute) and `asset-tracker-proxy` (*running*). For setup B, `actual` is
there too, and the backend keeps restarting until step 7; that's expected.

### Step 6: Open it, on this machine first

Open the add-on in a browser **directly, before putting any reverse proxy
or tunnel in front**. If this works, the add-on itself is fine, and
anything that goes wrong later is in the proxy setup.

| Your `PROXY_TLS` | Open |
|---|---|
| `on` (the default) | `https://localhost:5007` on this machine, or `https://<this-machine's-address>:5007` from another device. The browser warns about the certificate the first time, because the add-on made its own. Accept it, or [use a real certificate](#use-a-real-certificate). |
| `off` | `http://localhost:5007`, **on this machine only** (on Windows with WSL, your Windows browser counts). Actual refuses plain `http://` on any other address. From other devices you go through your reverse proxy or tunnel (step 9). |

That's port **5007**, the add-on's port, not Actual's 5006.

Log in to Actual as usual. **Loans** appears in Actual's sidebar (for
setup B, once you've finished step 7). If you see Actual but no Loans,
hard-reload once (Ctrl+Shift+R / Cmd+Shift+R).

### Step 7 (setup B only): Create your budget, then connect the tracker

1. In the page from step 6, set your Actual password and create (or import)
   your budget, as on any new Actual server.
2. Copy the Sync ID (*Settings → Show advanced settings → Sync ID*).
3. Put the password and Sync ID in `.env`:
   ```ini
   ACTUAL_PASSWORD=the-password-you-just-set
   ACTUAL_SYNC_ID=the-sync-id-you-copied
   ```
4. Run `docker compose up -d` again.

### Step 8: Check the connection to your budget

```sh
docker compose logs asset-tracker-backend | grep asset-tracker
```

The log should end with
`[asset-tracker] connected to Actual and loaded the budget`. If it
doesn't, the line above it says what's wrong; see
[Stuck? What to check](#stuck-what-to-check).

### Step 9 (optional): Put your reverse proxy or tunnel in front

Only once step 6 works. Point your reverse proxy or tunnel at **port 5007
instead of 5006**, and make sure `.env` has `PROXY_TLS=off` (run
`docker compose up -d` after changing it).

- **Caddy:** see [Behind Caddy](#behind-caddy) below.
- **Cloudflare Tunnel:** see
  [Behind a Cloudflare Tunnel](#behind-a-cloudflare-tunnel-or-another-https-proxy).
- **Nginx Proxy Manager, Traefik, Tailscale Serve:** point the entry you
  use for Actual at `http://<this-machine>:5007`, keep WebSocket support
  on, and let it pass `X-Forwarded-Proto` along.

Then open your usual address for Actual (for example
`https://budget.home.lan`). Loans is in the sidebar.

### Step 10: Add your first loan

Click **Loans** in Actual's sidebar. The welcome screen asks what kind of
loan to add, then shows only the fields that kind needs.

![The first-run welcome screen: a short explanation, then a choice of mortgage, auto loan, personal loan or student loan](docs/screenshots/first-run.png)

Have your loan paperwork or a recent statement at hand. See
[Adding a loan](#adding-a-loan) for what each field means.

> **All set?** AB Asset Tracker is free and built in spare time. If it's
> useful to you, you can chip in on [Patreon](https://patreon.com/IvanS1123).
> It's entirely optional; every feature is free either way.

---

### Stuck? What to check

Find the step where it stops:

| Where it stops | Usually means | What to do |
|---|---|---|
| Step 1: `Connection refused` | Actual's port isn't published on this machine. | Add `- "5006:5006"` under `ports:` for Actual, as in [step 1](#step-1-setup-a-only-check-that-actual-answers-on-port-5006). |
| Step 5: `port is already allocated` | Something else uses port 5007. | Set `PROXY_PORT=5008` (or any free port) in `.env`, run `docker compose up -d`, and open that port instead. |
| Step 5: `asset-tracker-proxy` keeps restarting | A setting the proxy reads is wrong. | `docker compose logs asset-tracker-proxy`. *"PROXY_TLS must be on or off"*: write exactly `on` or `off`. |
| Step 5: `asset-tracker-backend` keeps restarting | A setting is missing or wrong. | Step 8's log line names it: *Missing required setting(s)*, *Authentication failed* (check the password and the two URLs), or a certificate error. |
| Step 6: `502 Bad Gateway` | The add-on can't reach Actual. | Check step 1 again, and that both URLs in `.env` use `actual` (or the right address) and the same `http`/`https` as step 1. |
| Step 6: blank page, or Actual says it needs HTTPS | `PROXY_TLS=off` on an address other than `localhost`. | Open `http://localhost:5007` on this machine, or set `PROXY_TLS=on` for now. |
| Step 6: Actual works, but no Loans | The page didn't come through port 5007, or is cached. | Check the address bar says `:5007` and hard-reload (Ctrl+Shift+R). Make the window wider: Actual's mobile layout has no sidebar. |
| Step 9: Loans worked on 5007, but not through the proxy | The proxy still points at 5006, or can't reach 5007. | See [Behind Caddy](#behind-caddy) (a proxy running in Docker can't use `localhost`). |

Still stuck? Run these from the `ab-asset-tracker` folder:

```sh
docker compose ps
docker compose logs --tail 50
```

and [open an issue](https://github.com/gismc123/AB-Asset-Tracker/issues)
saying which step it stopped at, with that output. Before posting, check
that it shows no password or Sync ID. More cases are in
[Troubleshooting](docs/TROUBLESHOOTING.md).

---

### Behind Caddy

Caddy keeps handling HTTPS and your local name; only its target for Actual
changes, from port 5006 to the add-on's 5007.

1. In `.env`, set `PROXY_TLS=off` and keep `PROXY_PORT=5007`, then run
   `docker compose up -d`.
2. Check [step 6](#step-6-open-it-on-this-machine-first) works at
   `http://localhost:5007`.
3. In your `Caddyfile`, change Actual's entry so it goes to port 5007:

   ```
   budget.home.lan {
       reverse_proxy 192.0.2.10:5007
   }
   ```

   Keep whatever else the entry has (for example `tls internal`). Only the
   `reverse_proxy` line changes.

   **Which address?** Caddy installed directly on this machine can use
   `localhost:5007`. **Caddy running in Docker can't**: inside its
   container, `localhost` means Caddy's own container. Use this machine's
   network address instead (`hostname -I` shows it; on WSL, use the first
   one it prints). An old entry like `reverse_proxy actual:5006` that uses
   Actual's container name has to change too, since the add-on isn't in
   Caddy's compose file.

4. Reload Caddy (`docker compose restart caddy` in Caddy's folder, using
   your Caddy service's name, or `sudo systemctl reload caddy`), open your
   usual address, and log in. **Loans** is in the sidebar.

Caddy already passes WebSockets and `X-Forwarded-Proto` along, so nothing
else is needed. If you get `502 Bad Gateway` from Caddy, it can't reach
port 5007 at the address you gave: try `curl -I http://<that-address>:5007`
from the machine Caddy runs on.

### Behind a Cloudflare Tunnel or another HTTPS proxy

Many people reach Actual from outside their home through a **Cloudflare
Tunnel**: `cloudflared` sends a public name such as `budget.example.com` to
Actual on the home server (for example `http://192.0.2.10:5006`), and
Cloudflare handles the HTTPS certificate. The same goes for your own reverse
proxy (Caddy, Traefik, Nginx Proxy Manager) or Tailscale Serve.

That works with the add-on too. Only two things change: the tunnel points
at the add-on's port (5007) instead of Actual's, and you tell the add-on
that something in front already handles HTTPS.

```
 browser ──HTTPS──▶ Cloudflare ──tunnel──▶ cloudflared ──▶ add-on proxy :5007 ──▶ Actual :5006
                    (certificate)                              │
                                                               └──▶ tracker backend ──▶ Actual
```

Everything still goes through the one public name: Actual, the Loans
screens and the tracker's API. Actual itself doesn't change.

**1. Point the backend at Actual on your network**, not at the public name.
Use the same address your tunnel uses for Actual today. For an Actual on
this machine on plain HTTP, with setup A:

```ini
ACTUAL_SERVER_URL=http://actual:5006
ACTUAL_UPSTREAM=http://actual:5006
```

If Actual runs on another machine, use its address instead, for example
`http://192.0.2.10:5006`. Don't use `https://budget.example.com` here: every
request would leave your network and come back, and if the name is
protected by Cloudflare Access, the backend gets a login page instead of
your budget.

**2. Pick how the tunnel talks to the add-on.**

| | Use it if | In `.env` | Tunnel service |
|---|---|---|---|
| **Plain HTTP** (recommended) | You open Actual only through the Cloudflare name. | `PROXY_TLS=off` | `http://<this-machine>:5007` |
| **HTTPS** | You also want to open `https://<this-machine>:5007` at home. | `PROXY_TLS=on` (the default) | `https://<this-machine>:5007`, with **No TLS Verify** on |

`<this-machine>` is the address `cloudflared` uses to reach the add-on:
`localhost` when `cloudflared` runs on this machine as a system service (or
in Docker with host networking), otherwise this machine's network address,
such as `192.0.2.10`.

With plain HTTP, the add-on's port shouldn't be open to everyone on your
network. When `cloudflared` runs on this machine, also set
`PROXY_PORT=127.0.0.1:5007`, so only this machine can reach it. Actual
refuses to run on plain `http://` addresses other than `localhost` anyway,
so with `PROXY_TLS=off` you always open it through the Cloudflare name.

**3. Apply it:** `docker compose up -d`. The proxy log
(`docker compose logs asset-tracker-proxy`) says `TLS: off` or `TLS: on`.

**4. Change the tunnel.** In the Cloudflare dashboard, open *Zero Trust →
Networks → Tunnels*, pick your tunnel, and edit the public hostname you use
for Actual (Cloudflare also calls it a *published application route*):

- **Plain HTTP:** set the service type to `HTTP` and the URL to
  `<this-machine>:5007`.
- **HTTPS:** set the type to `HTTPS` and the URL to `<this-machine>:5007`,
  then under *Additional application settings → TLS* turn on **No TLS
  Verify**. The add-on's certificate is self-signed; the part you see in
  the browser is still Cloudflare's certificate.

If you run `cloudflared` from a `config.yml` instead, change the service of
Actual's hostname, then restart `cloudflared`:

```yaml
ingress:
  - hostname: budget.example.com
    service: http://localhost:5007        # plain HTTP
    # or, with PROXY_TLS=on:
    # service: https://localhost:5007
    # originRequest:
    #   noTLSVerify: true
  - service: http_status:404
```

**5. Open `https://budget.example.com`**, log in as usual, and **Loans** is in
the sidebar. If it isn't, hard-reload once (Ctrl+Shift+R / Cmd+Shift+R):
Actual's page may be cached from before.

Good to know:

- **Cloudflare Access** keeps working. It's one address, so the login
  Cloudflare gives your browser also covers the Loans screens.
- **The summary endpoint** is on the public name too once `SUMMARY_TOKEN`
  is set, so use a long random token. A dashboard at home should call the
  add-on on your network instead (`http://192.0.2.10:5007/...` with plain
  HTTP). Cloudflare Access would block it on the public name.
- **Rocket Loader**: if it's turned on for your domain and Loans never
  appears, turn it off for this hostname. It changes how pages load their
  scripts.
- **Another reverse proxy** works the same way: point it at
  `http://<this-machine>:5007` with `PROXY_TLS=off`, keep WebSocket support
  on, and let it pass `X-Forwarded-Proto` along.

---

## Update

From the `ab-asset-tracker` folder:

```sh
git pull
docker compose up -d --remove-orphans
```

That rebuilds whatever changed and restarts only the add-on (and, for setup
B, Actual if its image changed). When an update changes the database layout,
the tracker first saves a copy of the old database next to it, named
`*.backup-v<N>-<time>`, and logs where it is.

**Updating Actual:** setup A, update Actual the way you always have; the
add-on doesn't need anything. Setup B: `docker compose pull actual && docker compose up -d actual`.

---

## Uninstall

From the `ab-asset-tracker` folder:

```sh
docker compose down --rmi local
```

That removes the add-on's containers and images. Your Actual server and
budget aren't affected (for setup B, Actual's own container stops too, and
its data stays in `actual-data/`). Keep `data/` if you might come back;
otherwise delete the folder.

If you used setup A, keep using Actual on its own port (5006) as before.

---

## What it does

**Loans** sits in Actual's sidebar under the regular items, with each loan
listed beneath it the way Actual lists accounts: equity is the headline
number, and what you owe is underneath. Click a loan to open it.

<img src="docs/screenshots/sidebar.png" alt="The Loans list in Actual's sidebar: a mortgage, a car loan, a personal loan and a student loan, each with equity or the amount owed" width="240" />
<img src="docs/screenshots/sidebar-dark.png" alt="The same Loans list in the dark theme" width="240" />

Every loan is one of four types. The type only decides which parts are
switched on; the math underneath is the same amortizing loan.

| Type | Optional parts | Equity is measured against | Its value screen |
|---|---|---|---|
| **Mortgage** | PMI, escrow (both on by default, each can be turned off) | The home | **Equity** |
| **Auto loan** | none | The vehicle, with an optional depreciation curve | **Vehicle** |
| **Personal loan** | none | Nothing by default; you can add an asset | **Totals** (or **Asset**) |
| **Student loan** | none | Nothing by default; you can add an asset | **Totals** (or **Asset**) |

Each loan has these screens:

| Screen | What you see |
|---|---|
| **Overview** | Payment number (e.g. *4 of 360*), balance, percent paid, equity, a balance chart with the effective rate (fees included, an estimate), and either the PMI countdown (mortgages with PMI) or a payoff card: payments left, payoff today, total interest and fees. With a [cross-check](#cross-check-with-an-actual-account) set up, whether the balance matches your Actual account. |
| **Equity / Vehicle / Asset / Totals** | The asset's value, what you owe, equity and loan-to-value; how the equity was built; equity over time and milestones; the asset's value history; and a table of principal, interest, fees, PMI and escrow for this month, this quarter, the year, the loan so far and the life of the loan. A loan without an asset shows just the table and a button to add one. |
| **Escrow** | Mortgages with escrow only. Escrow from each payment, the tax and insurance bills paid from it, a running balance, totals by year, and whether a year of collections covers a year of bills. |
| **Reconcile** | One month at a time. Pick the loan's category, click the matching transaction, and the month is marked paid. If the amount is off, you're asked why. Add any number of [extra payments](#extra-payments) made on their own, or mark a month as skipped. |
| **Schedule** | Every payment: due date, principal, interest, extra principal, PMI, escrow and fees where the loan has them, total, balance, and status (*scheduled*, *flagged*, *paid*, *skipped*, or *before tracking*). Extra payments show under their month, and months from [your lender's table](#importing-your-lenders-amortization-table) have a *bank table* badge. Click any row to reconcile it. |
| **What if** | Try a higher monthly payment or a one-time lump sum without saving anything: the payoff date, months sooner and interest saved, next to the loan as it stands. See [What if](#what-if). |
| **Details** | Reference details that fit the loan type: servicer, account number, lender, insurance, and for a mortgage the property, tax parcel and PMI certificate, or for a vehicle the VIN and plate. Plus notes and fields of your own. |
| **Setup** | The loan terms you enter once, with a live preview, plus rename, archive and delete. |

**Settings**, at the end of the loan tabs, sets up the
[email report](#email-report) and shows the version you are running with a
link to its release notes, plus the privacy notice and terms of use.
The same version and links are in the footer of every Loans screen.

### Example: a mortgage

A $320,000 loan at 6.5% for 30 years on a $355,000 home, with $148 a month
of PMI and $412.50 of escrow. The payment is **$2,583.12**: $2,022.62 of
principal and interest, plus PMI and escrow. After four payments and a
$1,000 extra payment in June, the balance is $317,828.00. A September online
estimate puts the home at $368,000, so equity is **$50,172**. PMI is
scheduled to come off in June 2034, 106 payments from now. The balance
matches the loan's account in Actual, which the Overview confirms.

**Reconcile.** Match the payment that synced into Actual. When it differs
from the schedule, pick what the difference is:

![Reconcile screen with a payment $250 over the schedule, offering extra principal, escrow changed, PMI changed and rounding as explanations](docs/screenshots/reconcile.png)

<details>
<summary><b>Equity</b>, <b>Escrow</b> and <b>Schedule</b> screens</summary>

![Equity screen: home value, what you owe, how the equity was built, equity milestones, and where your payments went](docs/screenshots/equity.png)

![Escrow screen: escrow balance, yearly cushion, balance chart, totals by year, and the ledger of payments and bills](docs/screenshots/escrow.png)

![Schedule screen listing payments with principal, interest, PMI, escrow, total, balance and status, with a $1,000 extra payment shown under payment 3](docs/screenshots/schedule.png)

</details>

### Example: a car loan

A $30,000 loan at 6.9% for 60 months on a $36,000 hatchback, with $6,000
down, a $299 processing fee and a $25 late charge, using daily simple
interest. After six payments and a $750 extra payment you owe $26,682.50.
The car's value comes from an off-budget account in Actual that you keep up
to date: $31,900, so equity is **$5,218**. The car is set to lose an
estimated 15% a year, so the equity chart follows that curve from today's
value.

![Vehicle screen of a sample car loan: vehicle value read from an Actual account, what you owe, equity, loan-to-value, how equity was built, and the vehicle's value history](docs/screenshots/vehicle.png)

A personal or student loan with no asset gets a payoff card and a **Totals**
screen instead:

<details>
<summary>Personal loan overview</summary>

![Overview of a sample personal loan: payment 8 of 36, balance, percent paid, payoff today, and a payoff card with total interest and yearly fees](docs/screenshots/personal.png)

![The Totals screen of a personal loan: principal, interest and fees by month, quarter, year, loan to date and life of loan, with a button to add an asset](docs/screenshots/totals-personal.png)

![Overview of a sample student loan: payment 10 of 118, balance, percent paid, payoff today, the effective rate, and a payoff card](docs/screenshots/student.png)

</details>

It follows Actual's light and dark theme and **privacy mode**: with privacy
mode on (the eye icon in Actual's top bar), every dollar amount on the loan
screens and in the sidebar list turns into Actual's privacy squiggle until
you hover over it.

<details>
<summary>Privacy mode</summary>

![The Overview screen with privacy mode on: every dollar amount, on the screen and in the sidebar list, is hidden](docs/screenshots/privacy.png)

</details>

<details>
<summary>Dark theme</summary>

![The mortgage Overview screen in Actual's dark theme](docs/screenshots/overview-dark.png)

![The car loan's Vehicle screen in the dark theme](docs/screenshots/vehicle-dark.png)

![The Escrow screen in the dark theme](docs/screenshots/escrow-dark.png)

</details>

Under the hood:

- **The schedule generates itself** from the setup and rolls forward month
  by month. Reconciled months are *locked*: their real amounts are frozen,
  and later months recalculate from them. If you change the setup later, or
  a new version works interest out more exactly, you're offered to
  [recalculate them](#recalculating-reconciled-months).
- **Money is exact.** Everything is stored in whole cents (Actual's own
  unit), so the schedule matches your statement to the penny.
- **Read-only toward Actual.** The tracker reads categories, transactions
  and (only for accounts you link) account balances through the official
  [`@actual-app/api`](https://actualbudget.org/docs/api/) and keeps its own
  data in a small SQLite file in `data/`. No code path in the tracker writes
  to your budget.

---

## Using it

### Adding a loan

Open **Loans** and click **+ Add loan** (with no loans yet, the welcome
screen starts there). Pick the type:

![The Add a loan screen: cards for mortgage, auto loan, personal loan and student loan](docs/screenshots/add-loan-type.png)

Then fill in only what that type needs:

![Adding a car loan: nickname, vehicle, price paid, value over time and yearly change, then the loan terms](docs/screenshots/add-loan.png)

Fields every loan has, from its paperwork:

| Field | Notes |
|---|---|
| Nickname | How it shows in the picker and the sidebar. |
| Original loan amount | The amount borrowed. |
| Interest rate | The note rate as an annual percent, e.g. `6.5`. Not the APR, which includes fees. |
| Term | Years for a mortgage; number of monthly payments for other loans. |
| Loan open date | Closing or contract date. Must be on or before the first payment. |
| First payment date | From the note or the first statement. |
| Payment due day | Day of the month. 29 to 31 move to the last day of short months. |
| Monthly payment (P&I) | Left blank, it's calculated with the standard formula. If your statement differs by a cent, type the statement's exact amount here. |
| Interest | Monthly (most mortgages) or daily simple interest (many car, personal and student loans). See [Interest: monthly or daily](#interest-monthly-or-daily). |
| Standing extra principal | Added to every payment, 0 if none. |
| Already paying on this loan? | For a loan you've been paying for a while. See [below](#a-loan-thats-already-under-way). |

What the loan paid for (the **asset**):

| Field | Notes |
|---|---|
| Name | e.g. *Home*, *2024 hatchback*. |
| Purchase price | Equity starts from this until you enter a newer value. |
| Value over time | *Only the values I enter*, or a projected yearly drop or rise (an estimate, used for the chart). |

Mortgage only:

| Field | Notes |
|---|---|
| PMI on/off, monthly PMI, PMI start date | A blank start date means PMI starts with the first payment. |
| Original home value (for PMI) | Starts as the purchase price. Lenders usually use the **lower of the purchase price and the appraisal**, so check yours and change it under Setup if needed. It moves every PMI date. |
| When to drop PMI | See [PMI](#pmi-mortgages). |
| Escrow on/off, monthly escrow | Taxes and insurance collected with the payment. |

<details>
<summary>The Setup screen of a mortgage</summary>

![A mortgage's Setup screen: loan terms, the already-paying card, PMI with the removal rule, escrow, and extras](docs/screenshots/setup-mortgage.png)

</details>

Optional, any loan (under **Fees and payoff quote**):

| Field | Notes |
|---|---|
| Down payment | Shown with how your equity was built. |
| One-off fees | Processing, origination, credit insurance, a late charge: anything charged once. For each, say how it was charged: *paid at opening*, *in the amount borrowed*, *paid separately on* a date, or *added to the balance on* a date. A fee paid separately shows on the Schedule month it falls in and in the totals, never in the payment. A fee added to the balance raises what you owe from that date; interest accrues on it and the loan runs a little longer. |
| Yearly fee | A percent of the original amount or of the remaining balance, charged with the first payment of each loan year (payments 1, 13, 25 and so on). Either *in the monthly payment* (the bank amount includes it) or *charged separately* (shown on the Schedule, but the payment you reconcile leaves it out). |
| Payoff quote | An amount from your lender and its good-through date. Used for *payoff today* instead of the estimate until it expires. |

![The Extras, fees and payoff card: standing extra principal, down payment, a credit insurance fee added to the balance on a date, a yearly fee of 0.5% of the balance charged separately, and a payoff quote](docs/screenshots/setup-fees.png)

Fees show up in their own column on the Schedule. A star marks a fee that
isn't part of that month's payment (charged separately or added to the
balance); hover over it for the details:

<details>
<summary>Schedule with fees</summary>

![A personal loan's schedule with a Fee column: a yearly fee charged separately with payments 1 and 13, and credit insurance added to the balance with payment 6, each starred](docs/screenshots/schedule-personal.png)

</details>

**Effective rate.** Under the balance chart on the Overview, next to the
note rate, is the loan's effective yearly rate with its fees, labeled an
estimate. It's the rate, compounded monthly, at which what you received
when the loan was opened (the amount borrowed, minus fees paid at opening
or financed) equals what you pay back on the original schedule (principal,
interest, yearly fees and later fees). PMI, escrow and extra principal are
left out. *How is this worked out?* lists what went into it.

<details>
<summary>The effective rate and its explanation</summary>

![The balance chart card of a car loan: total interest, fees and payoff date, then "Rate 6.90%, effective about 7.62% a year, estimate", with the explanation opened](docs/screenshots/effective-rate.png)

</details>

The final payment absorbs the few cents of rounding left at the end of the
term, the way lenders do it, so it can differ slightly from the others.

Paid off or sold? **Archive** the loan under Setup to hide it from the
picker, the sidebar and the summary while keeping its history. **Delete**
removes it and everything recorded for it (you type its name to confirm).

![The "This loan" card under Setup: nickname with Rename, Archive, and Delete this loan](docs/screenshots/loan-settings.png)

#### A loan that's already under way

If you've been paying on the loan for years, you don't have to reconcile
every month since it started. On the Setup screen:

1. Enter the **original** terms from your loan documents, as above. Use
   today's monthly escrow, and today's PMI (0 if it's gone).
2. Tick **Already paying on this loan?** and enter, from a recent statement,
   the **due date of your last payment** and the **principal balance after
   it** (the unpaid principal, not the payoff amount).

![The "Already paying on this loan?" card: last payment due date, principal balance, and how much extra principal that implies](docs/screenshots/setup-underway.png)

Every payment up to that one is marked **Before tracking**: it counts as
made, with the original schedule's amounts, and has nothing to reconcile.
Reconcile starts with the next payment, and the payment number, percent
paid, equity and life-of-loan totals stay measured from the original loan.

You don't need to know when you paid extra principal. Whatever the original
schedule doesn't explain is recorded as **extra before tracking**. The
interest on payments before tracking comes from the original schedule, so
it's an estimate (a little high if you paid extra back then). If your
balance comes out *higher* than the original schedule by more than a few
dollars, check the rate, term and payment; a loan modification or an
adjustable rate can't be modeled this way.

For a mortgage with escrow, the escrow ledger starts empty. Add your escrow
balance from the same statement as a **Deposit** on the Escrow screen.

### The monthly routine

Once a month, after your bank has synced the payment into Actual:

1. Open the loan and go to **Reconcile**. It opens the first unpaid month.
2. The first time, **pick the category** this loan's payments are booked to
   in Actual (it's remembered per loan).
3. The screen lists transactions in that category within about three weeks
   of the due date, exact matches first. **Click the right one.** A payment
   booked as a deposit (money into the loan's own account in Actual) is
   listed too, marked *deposit*, after the payments.

   ![Reconcile, before matching: the loan's category, one bank transaction of $2,833.12 shown as $250 over the schedule, and the scheduled breakdown](docs/screenshots/reconcile-match.png)

4. **If the amount matches the schedule,** the month flips to **Paid**, its
   real amounts are locked, and you're done.
5. **If it differs,** the month is **Flagged** and you're asked what the
   difference is:

   | Answer | What changes |
   |---|---|
   | **Rounding offset** | Up to $1.00. The cents go to this month's principal only. |
   | **Extra principal** | The extra goes to the balance this month. Tick *keep paying this every month* to make it a standing extra. Later interest and the payoff date recalculate. |
   | **Escrow changed** | Mortgages with escrow. New escrow amount from this month on, typically after your yearly escrow analysis. |
   | **PMI changed** | Mortgages with PMI. New PMI amount from this month on. If the servicer stopped charging PMI, this records it at $0. |

   ![Reconcile, after matching: the month is flagged $250 over, with extra principal suggested](docs/screenshots/reconcile.png)

   The answer that fits best is highlighted, and answers that can't explain
   the difference are disabled. Afterwards the month is marked **Paid**.
6. Made a mistake? **Undo reconciliation** on a paid month (or **Unmatch**
   on a flagged one) removes the match *and* any schedule change it made.

**Penny offset.** Rarely, a lender's interest split differs by a cent
without the total changing. Each unreconciled month has a small *Penny
offset* field (under the transaction list) for that.

**Missed a month?** Months don't have to be reconciled in order. The
Schedule screen shows every month's status; click any row to reconcile it.

### Extra payments

Extra principal paid **on its own**, in a separate transaction from the
regular payment, goes under **Extra principal paid on its own** on the
Reconcile screen. A month can have its one regular payment plus any number
of extras:

- **Add one from Actual** lists unused payments in the loan's category near
  that month; click one. **Enter one by hand** takes a date and an amount,
  for an extra paid from another account.
- Each extra applies **on its own date**. On a monthly-interest loan it comes
  off the balance after the payment due on or before that date, so the next
  payment's interest is lower. On a daily-interest loan interest on that
  amount stops the day it was paid. An extra dated after this month's due
  date shows with the next month, and the screen says so.
- Each extra has its own **✕**, here and under its month on the Schedule
  (where **+** next to a month's extra column adds one). Removing one leaves
  the others and every reconciled month as they were.
- Later interest, the payoff date and the PMI dates follow the real balance
  after each extra. Reconciled months keep their locked amounts: an extra is
  applied on top of the regular payment, never mixed into it.

Extra principal sent **inside** the regular payment is still answered as
*Extra principal* when that month is flagged, as before.

![Reconcile for a paid month: the locked amounts with $1,000 of extra payments, and below, the extra principal paid on its own card listing a $1,000 payment from June 18 with a remove button](docs/screenshots/reconcile-extras.png)

### What if

The **What if** screen answers "when would I be done if I paid more?"
without changing anything. It starts with what you pay now, and as it
stands, when the loan is paid off and how much interest is still to pay.

- **Pay more every month**: type an amount or click one: *Round up to* an
  even payment, or a few dollars more. It shows what you'd pay each month.
- **Or pay a lump sum once** (optional): an amount and the day you'd pay it.

The answer is one line, such as *Paid off in Nov 2029, 3 months sooner, and
you'd pay $207 less interest*, over a table of the monthly payment, payoff
month, payments left and interest still to pay, as it stands and with the
extra. A chart shows both balances. What you'd owe (and your equity) on
particular dates is folded away under the chart.

It starts from the loan as it really stands, with every payment, extra and
skip you've recorded. Nothing is saved unless you click **Keep it: add $X a
month to my schedule**: from the next unpaid payment on, the schedule then
expects that much more with each payment. Extras added this way are listed
on the same screen with a **Remove** button. A lump sum is never saved;
when you really make it, add it as an [extra payment](#extra-payments).

![What if for a sample mortgage: $200 more a month and $5,000 once in March 2026. The answer reads paid off in Oct 2047, 7 years, 2 months sooner, and $116,045 less interest, over a table of monthly payment, payoff month, payments left and interest still to pay, as it stands and with the extra](docs/screenshots/what-if.png)

### Recalculating reconciled months

A reconciled month keeps the amounts it was locked with, so changing the
setup later (the rate, a fee, the term) only changes months still to come.
When the current setup would split reconciled months differently, the
Overview, Reconcile and Setup screens say so, with what your balance would
be after recalculating. **Review** lists each month's interest, principal
and balance now and recalculated; **Recalculate** locks the new amounts.

- What you paid stays what your bank shows. Only how each payment splits
  between interest and principal is worked out again, in order, each month
  from the balance the one before leaves.
- If the setup now expects a different payment than you made, the
  difference goes to principal, as your lender would apply it, and the
  review says so for each month. If it was really escrow or PMI, undo that
  month's match instead and match it again to answer what it was.
- There's no undo button. Make a [backup](#backing-up-and-restoring) first if you
  might want to go back.

### Importing your lender's amortization table

If your lender's interest doesn't match the calculation to the cent (they
count days differently, round differently, or just won't say how), import
their table and those months use the lender's numbers exactly. On the
**Schedule** screen, open **Lender's amortization table**:

1. **Choose a CSV file** or paste the table. PDF isn't supported: open the
   lender's table in a spreadsheet and save it as CSV.
2. Check the **columns**: date, payment number, payment amount, principal,
   interest and balance. They're guessed from the column names; interest is
   required, plus principal or the payment. Set the date and number format
   if they weren't guessed right.
3. **Preview** shows each month's interest and principal now and from the
   lender, and whether the balance after the last month matches the
   lender's. Nothing is saved yet.
4. **Use these months.** Each one gets a *bank table* badge on the Schedule.

Months are matched by payment number when the file has one, or by the
month of the date. After the table ends, months are calculated again from
the balance it leaves. Reconciled, skipped and before-tracking months keep
what they have. Importing a month again replaces it; **Show months** lists
them with a **✕** each, and **Remove all** goes back to the calculation. The
penny offset and the P&I payment field keep working as before.

![The lender's amortization table card: six months pasted from a CSV, the columns mapped, and a preview of interest and principal now and from the lender, with the balance matching the lender's to the cent](docs/screenshots/bank-import.png)

### Skipping a payment

If your lender approves skipping a payment (a hardship grace period, a
skip-a-payment offer, forbearance, or a deferral), open that month in
**Reconcile**, expand **Skipping this payment?**, and pick how your lender
handles it:

![The Skipping this payment? panel: missed now and caught up later, interest added to the balance, or deferred to payoff](docs/screenshots/reconcile-skip.png)

| Choice | What the schedule does |
|---|---|
| **Missed now, caught up later** | You miss payments for a while and pay them back later. Nothing is forgiven. The whole missed payment (including PMI and escrow on a mortgage) becomes *past due*. No interest is added and the loan's length doesn't change. |
| **Interest is added to the balance** | Nothing is paid that month. The month's interest is added to what you owe, the same monthly payment continues, and the loan runs a little longer. Typical of skip-a-payment offers. On a daily-interest (simple interest) loan, such as most car loans, the interest isn't added to what you owe: it keeps building from your last payment, and your next payment pays it first, as simple-interest lenders do. |
| **Payment is deferred to payoff** | Nothing is paid that month. The missed principal and interest go into a separate, interest-free balance due in one lump sum at payoff (or when the asset is sold). Typical after forbearance. |

**Catching up.** For a *missed now, caught up later* month, set a
**catch-up plan** on the same screen: *starting with* a later payment,
*spread over* a number of payments (1 pays it all at once). Consecutive
missed months share one plan. Until you set one, the past-due amount is held
until the final payment. You can change or remove the plan any time.

A skipped month has no bank transaction, so it counts as done once its due
date passes. Equity counts deferred and past-due amounts as still owed. A
yearly fee that falls on a skipped month moves to the next payment made.
**Undo skip** removes a skip. Lenders differ, so check your approval letter.

### Equity, assets and values

**Equity is the asset's value minus what you owe** (the balance plus any
deferred or past-due amounts). The value is the latest one you've entered on
the value screen (an appraisal, a tax assessment, a pricing guide, an online
estimate), or the purchase price until you enter one. A value of 0 is
allowed, for a car that was totaled or anything written off.

**Value from an Actual account.** If you already keep the asset's value in
an account in Actual (usually off budget, kept up to date by hand or by a
helper tool), click **Use an Actual account's balance** on the value screen
and pick the account. Its balance becomes the asset's value, read each time
you open the loan; the screen says which source is in use. The values you
entered stay as the fallback: they're used if the account can't be read,
was deleted, or has a negative balance (a debt account picked by mistake).
**Stop using it** goes back to them. The account is only read, never
changed.

<details>
<summary>A value read from an Actual account</summary>

![The Vehicle value card: "Value from your Actual account Hatchback value: $31,900, as of Oct 12, 2025. The values below are the fallback," with Change and Stop using it, the entered values, and the form to add one](docs/screenshots/value-from-actual.png)

</details>

**Vehicle values from Kelley Blue Book.** On a vehicle's value screen,
**Check value on KBB** opens Kelley Blue Book's *What's my car worth* page in
a new tab, with the VIN from *Details* ready to copy. Look up the Private
Party and Trade-in values there, then add them together with **Kelley Blue
Book** as the source and the odometer reading as the mileage. Equity uses the
private-party value; the Equity card also shows what equity would be if you
traded the vehicle in. The tracker doesn't contact KBB itself,
since KBB has no public API. When a vehicle's value is more than three months
old, the Overview reminds you to update it.

**Other sources.** Pick the value's source from the list: for a vehicle,
Kelley Blue Book, a dealership appraisal, a private appraisal, a dealer
offer or an online estimate; choose *Other* to type your own. The trade-in
field appears only for Kelley Blue Book. Whatever the source, the newest
value is the one equity uses.

**Value over time.** Below the value card, a chart shows every value you've
recorded from the purchase price on, and for vehicles a second line for the
trade-in values. Hover a point to see its date, source and mileage.

**Projected value.** An asset can also have a yearly trend: a drop for
vehicles (15% a year is offered as a starting point) or a rise for a home.
The projection is only an estimate. It shapes the equity chart (starting
from the values you entered) and shows a *projected today* figure next to
your latest value; the headline equity always uses the value you entered.
Set it on the value screen, where you can also rename the asset and change
what it cost:

![The About the vehicle card: name, kind, original value, date bought, and a projected yearly drop of 15%](docs/screenshots/asset-editor.png)

**Vehicles** usually lose value faster than the loan is paid down at first,
so equity can start below zero. The first milestone for a vehicle is *worth
more than you owe*.

**Where your payments went.** The table on the value screen has two modes.
*Paid* counts reconciled payments by the date your bank paid them, the same
way a year-end lender statement (such as Form 1098) counts interest.
*Scheduled* counts every payment by its due date. The *Life of loan* column
always includes the payments still to come.

**Payoff today** (on loans without PMI, and in the summary) is your lender's
payoff quote while it's good, or else an estimate: what you owe plus simple
interest per day since the last payment (since the day it was made, on a
daily-interest loan). Ask your lender for an exact quote before paying a
loan off.

**Escrow** (mortgages). Escrow from each reconciled payment is added
automatically. The bills it pays never pass through your bank, so record
them from your servicer's statements: property tax, homeowners or flood
insurance, HOA dues, other bills, surplus refunds, and deposits (the initial
escrow deposit at closing, or a shortage payment). The *Yearly cushion*
compares a year of collections at today's monthly amount with the bills paid
in the last 12 months; a negative cushion usually means your payment will go
up at the next escrow analysis.

**Loan details.** The **Details** screen is for reference information. It's
stored only in the add-on's database, never sent to Actual, and never
included in the summary endpoint. Account, policy, VIN and certificate
numbers stay masked until you click into them. The fields follow the loan
type:

<details>
<summary>Details for a mortgage and for a car loan</summary>

![A mortgage's Details screen: servicer, loan, insurance and taxes, PMI, and notes](docs/screenshots/details-mortgage.png)

![A car loan's Details screen: lender, vehicle (VIN, plate), insurance, and notes](docs/screenshots/details-vehicle.png)

</details>

### Interest: monthly or daily

Each loan uses one of two methods, chosen under Setup:

- **Monthly** (the default; how most mortgages are serviced): each month's
  interest is the balance times the yearly rate divided by 12.
- **Daily simple interest** (common for car and personal loans): each
  payment's interest is the balance times the yearly rate divided by 365,
  times the days since the previous payment (from the loan open date for the
  first). Once a payment is matched to a bank transaction, **the date your
  bank paid it is used**: paying a few days early means less interest and
  more principal that month. Extra principal sent with a payment lowers the
  balance from that day, and an [extra payment](#extra-payments) of its own
  from the day it was paid: a $2,000 extra on the 10th cuts interest on
  $2,000 for the rest of the period only. The scheduled last payment settles
  whatever is left, so it can differ from the others.

Daily interest uses a 365-day year, including in leap years. See
[Known limitations](docs/KNOWN_LIMITATIONS.md) for lenders that count days
differently.

### PMI (mortgages)

> **Confirm your own loan's terms.** The first three rules below assume a
> **conventional** U.S. loan, where PMI follows the Homeowners Protection
> Act. FHA (MIP), VA, USDA, and lender-paid PMI follow different rules; for
> insurance that lasts the life of the loan, use *Keep PMI until I record it
> removed*.

- **At 80% of the original home value** you may *ask* the servicer to cancel
  PMI. Extra principal gets you there sooner.
- **At 78% of the original home value, on the *original* schedule,** PMI
  must end *automatically*, as long as you're current. Extra payments don't
  move this date.
- **At the midpoint of the term** (e.g. payment 180 of 360) PMI must end
  regardless.

The PMI countdown shows all three dates and how many payments sooner extra
principal gets you to 80%. Under Setup you choose when the schedule drops
PMI:

| Setting | Schedule removes PMI after… |
|---|---|
| **Automatic at 78% (recommended)** | the payment where the original schedule reaches 78%. |
| Automatic at 78% of my real balance | your real balance (with extras) reaches 78%. Only if your servicer confirms they do this. |
| I will request removal at 80% | your real balance reaches 80%. Pick this once you plan to send the request. |
| Keep PMI until I record it removed | nothing: PMI stays on every payment, past 80%, 78% and the midpoint, until you record that it was removed. |

With the first three settings, PMI doesn't stay on the schedule past the
78% automatic date or the midpoint. Plenty of real loans don't work that
way: the servicer is slow to drop it, you weren't current when the date
came, or the insurance lasts the life of the loan. Pick **Keep PMI until I
record it removed** for those, and the countdown shows what you pay each
month instead of a drop date, plus a reminder once you've passed 80% and can
ask for cancellation.

**When PMI actually comes off**, record it on the Overview under the PMI
countdown: *PMI removed? First payment without it*, then **Record
removal**. It works with every setting, so it also covers PMI removed early
on a new appraisal. **Undo** takes it back. A month you've already
reconciled keeps the PMI it really paid, so the removal has to start after
the last reconciled month.

You can also let reconciling find it: when a payment comes in short by the
PMI amount (or still includes PMI after the schedule dropped it), answer
**PMI changed** for that month. No PMI at all? Turn it off under Setup.

### Cross-check with an Actual account

If you keep the loan's balance in an account in Actual too (an off-budget
loan account you split each payment into), the tracker can check the two
agree. Under **Setup**, in **Cross-check with Actual**, pick the account.
The Overview then says whether the balance **matches** that account, or by
how much it **differs** (usually a payment reconciled here but not yet split
in Actual, or the other way round). Actual shows a loan account as a
negative balance; the two are compared without the sign. It's off until you
pick an account, and the account is only read. **Stop comparing** turns it
off.

![The Cross-check with Actual card under Setup: a short explanation and Comparing with Mortgage balance, with Change and Stop comparing](docs/screenshots/balance-check-setup.png)

### Backing up and restoring

Click **Backup** at the end of the loan tabs (on a fresh install, use
*Restore a backup* under the welcome form).

- **Download backup** saves everything in the tracker as one file, named
  like `ab-asset-tracker-backup-2026-10-28.json`: every loan (archived ones
  too) with its setup, category, reconciled months, skips, catch-up plans,
  extra payments, months imported from the lender's table, escrow entries
  and details, and every asset with its value history. Links to Actual
  accounts are kept as account ids.
- **Restore** loads a backup file. You see what's in it (when it was made,
  which loans) before anything changes, then **Replace with this backup**
  swaps it in. Restoring replaces everything in the tracker, so first a copy
  of the current database is saved in `data/` as
  `*.sqlite.backup-before-restore-<time>` (skipped when the tracker is
  still empty).

A backup made by an older version of the tracker restores into a newer one;
it's upgraded on the way in. Loans keep their ids, so a dashboard using
`?loan=<id>` keeps working after you move to a new install.

What a backup doesn't include: your Actual budget (back it up in Actual,
*Settings → Export data*), your `.env` settings and passwords, and the
[email report's](#email-report) mail server password. The rest of the
email settings are in the backup; after restoring on a new machine, type
the password in again. The file
is plain JSON and holds what you typed under Details, such as loan and
policy numbers, so keep it somewhere private.

**Moving to a new machine:** download a backup, install the tracker on the
new machine, open it, click *Restore a backup* and pick the file.

**From the command line** (for scripts or a nightly backup), run these from
the `ab-asset-tracker` folder while the tracker is running:

```sh
# Back up
docker compose exec -T -u node asset-tracker-backend node dist/server/backup-cli.js export > tracker-backup.json

# Restore (replaces everything, after saving a copy of the current database)
docker compose exec -T -u node asset-tracker-backend node dist/server/backup-cli.js import < tracker-backup.json
```

For example, a nightly backup with `crontab -e`:

```
15 2 * * * cd /path/to/ab-asset-tracker && docker compose exec -T -u node asset-tracker-backend node dist/server/backup-cli.js export > backups/tracker-$(date +\%F).json
```

(Create the `backups` folder first.)

### Email report

The tracker can email a summary of your finances on the days you pick, for
example Tuesday, Thursday and Saturday at 9:00. Set it up under
**Email report** in Actual's sidebar, just above **Loans**; nothing goes in
`.env`.

What's in it:

- **Accounts:** each open on-budget account's balance, with its latest
  transaction, and their total.
- **Loans, assets and net worth:** what you owe on each active loan and when
  the next payment is due, each asset's value and equity, and your
  off-budget accounts. Net worth adds them up. A loan or asset linked to an
  Actual account (a [cross-check](#cross-check-with-an-actual-account) or an
  asset valued from an account) is already in that account's balance, so
  it's counted once.
- **This month's budget:** budgeted, spent and left, and whether spending is
  on track for how far into the month you are.
- **Income and spending:** the last three months and this month so far, from
  on-budget accounts. Transfers between them are left out.
- **Reports from Actual:** up to eight custom reports you saved on Actual's
  Reports page, each with its total, a chart over time and its biggest
  lines. The tracker reads the saved report each time, so changes you save
  in Actual show up in the next email. Reports of *Budgeted* amounts or by *Tag*, and
  built-in cards such as Net Worth and Cash Flow, can't be picked.
- **Watched categories:** categories you pick, such as dining out, with this
  month next to the monthly average of the three months before.

To set it up:

1. Fill in **Mail server**: your provider's SMTP server, the encryption and
   port (SSL/TLS on 465 or STARTTLS on 587), your user name, password and
   From address. Gmail and iCloud need an app password, not your normal
   one; the [FAQ](docs/FAQ.md) has the settings for both.
2. Add the **recipients** (they get one email and can see each other's
   addresses), and pick the **days** and **time**. Times are in
   the tracker's `TZ` (see [Configuration reference](#configuration-reference)).
3. Optionally, a name for the greeting (only the name, such as *Sam*: "Good
   morning", "afternoon" or "evening" is added for you), a link to your Actual for an
   *Open Actual* button, reports from Actual, and the watched categories.
4. **Save**, then **Send test email** to check the mail settings, and
   **Preview** to see the report without sending it.
5. **Save and turn on** starts the schedule. *Send report now* sends one at
   any time.

The last result (sent, or why it failed) and the next send time show at the
top. The mail server password is saved on your server, never shown again,
and left out of backup files. The report only reads from Actual. If the
tracker is down at send time, a send up to 15 minutes late still goes out
when it starts again; anything later waits for the next scheduled day.

---

## Configuration reference

All settings live in `.env`; `.env.example` documents each one. `.env` is
gitignored, so it never ends up in the repo. The backend checks its
settings at startup and stops with a message naming anything missing or
invalid. After changing `.env`, run `docker compose up -d`.

| Setting | Required | Default | What it is |
|---|---|---|---|
| `COMPOSE_FILE` | **yes** | `compose.existing-actual.yml` | Which setup: `compose.existing-actual.yml` (A) or `docker-compose.yml` (B). |
| `ACTUAL_SERVER_URL` | **yes** | none | How the backend reaches Actual **from inside Docker**. |
| `ACTUAL_UPSTREAM` | **yes** | none | Where the proxy sends normal Actual traffic. Almost always the same as `ACTUAL_SERVER_URL`. |
| `ACTUAL_PASSWORD` | **yes** | none | Your Actual server password. |
| `ACTUAL_SYNC_ID` | **yes** | none | Which budget to read. |
| `ACTUAL_BUDGET_PASSWORD` | no | empty | Only if the budget uses end-to-end encryption. |
| `ACTUAL_CA_CERT` | no | empty | Path *inside the backend container* to Actual's certificate, if it's self-signed. See [below](#actual-uses-a-self-signed-certificate). |
| `PROXY_PORT` | no | `5007` | The port you open in the browser. Prefix an address to listen only there, e.g. `127.0.0.1:5007`. |
| `PROXY_TLS` | no | `on` | `off` serves plain HTTP, for a [Cloudflare Tunnel or reverse proxy](#behind-a-cloudflare-tunnel-or-another-https-proxy) that handles HTTPS. |
| `ACTUAL_CERT_DIR` | no | `./certs` | Host folder with the proxy's certificate and key (and Actual's CA cert, if any). |
| `TLS_CERT_FILE` / `TLS_KEY_FILE` | no | `tls.crt` / `tls.key` | File names of the proxy's certificate and key inside `ACTUAL_CERT_DIR`. |
| `ACTUAL_DATA_DIR` | no | `./actual-data` | Setup B only: where Actual stores its data. |
| `ACTUAL_IMAGE` | no | `docker.io/actualbudget/actual-server:latest` | Setup B only: which Actual image to run. Pin a tag to update on your own schedule. |
| `BACKEND_PORT` | no | `3100` | Port the backend listens on inside the Docker network. |
| `SUMMARY_TOKEN` | no | empty (off) | Turns on the [read-only summary endpoint](docs/SUMMARY_ENDPOINT.md). |
| `TZ` | no | `Etc/UTC` | Your timezone as a tz database name, used to decide what "today" is. |

The tracker's own data lives in `./data`:

| File | What it is |
|---|---|
| `asset-tracker.sqlite` | Loans, setup, reconciliation, assets. **Back this up.** |
| `*.sqlite.backup-v<N>-<time>` | A copy made automatically before an update changed the database layout. Safe to delete once you're happy. |
| `*.sqlite.backup-before-restore-<time>` | The data a restore replaced, saved just before it. Safe to delete once you're happy. |
| `actual-cache/` | A local copy of the budget that the tracker downloads from Actual. Safe to delete; it's downloaded again. |

### Use a real certificate

The self-signed certificate is fine on a home network, but every new browser
warns about it. To avoid that, give the proxy a certificate your browsers
already trust:

- **A public name** (for example from Let's Encrypt, via certbot or your
  router or NAS): copy the full chain and the private key into `certs/`,
  then set `TLS_CERT_FILE=fullchain.pem` and `TLS_KEY_FILE=privkey.pem` in
  `.env` (or name the files `tls.crt` and `tls.key`). The name you open in
  the browser must match the certificate.
- **A local name** (for example with [mkcert](https://github.com/FiloSottile/mkcert)
  or your own small CA): create a certificate for the host name you use, put
  it in `certs/` the same way, and install the CA on your devices.

Then run `docker compose restart asset-tracker-proxy` (after every renewal
too). The proxy never overwrites certificate files that are already there.

### Actual uses a self-signed certificate

The backend has to trust Actual's certificate to read your budget:

1. Copy Actual's certificate into this folder's `certs/`, e.g.
   `certs/actual-ca.crt`.
2. Set `ACTUAL_CA_CERT=/certs/actual-ca.crt` in `.env` (that's the path
   inside the container).
3. Make sure the certificate lists the host name used in
   `ACTUAL_SERVER_URL` (with setup A, usually `actual`).
4. Run `docker compose up -d`.

---

## How it works

```
 browser ──HTTPS──▶  asset-tracker-proxy (nginx) ──▶  Actual (stock image, untouched)
   (or a Cloudflare Tunnel / reverse proxy in front, with PROXY_TLS=off)
                         │
                         ├── /asset-tracker-addon/*  ─┐
                         └── /asset-tracker-api/*    ─┴─▶ asset-tracker-backend (Node) ──read-only──▶ Actual API
```

1. **The proxy passes everything through.** Every request goes to Actual
   as-is. The only change: on Actual's HTML pages it adds one line just
   before `</head>`:
   ```html
   <script src="/asset-tracker-addon/inject.js" defer></script>
   ```
   The script is served from the same address as Actual, which Actual's own
   security policy already allows.
2. **The script finds the sidebar defensively.** It looks for Actual's
   sidebar links by their addresses (`/schedules`, then `/reports`, then
   `/budget`), copies one so the new item matches Actual's look and theme,
   and inserts **Loans** right after it, with the list of loans below. React
   redraws the sidebar often, so a watcher puts them back when they
   disappear.
3. **Clicking it opens the screens beside the sidebar,** inside Actual's
   window, in an isolated layer (a *shadow root*) so Actual's styles and the
   tracker's can't interfere. The address gets `#loans` added: Back closes
   the screens, Forward reopens them, and a reload or bookmark opens them
   again. Clicking any other sidebar item takes you back to Actual.
4. **It fails quietly.** If Actual's page changes so much that no sidebar
   link can be found, the script adds nothing and logs one line to the
   browser console. Actual keeps working exactly as before.
5. **Who can see the data?** The backend only answers requests that carry a
   valid Actual login. The script reads the session token Actual's web app
   already keeps in your browser, and the backend checks it with your Actual
   server (`/account/validate`).

---

## Support the project

AB Asset Tracker is free and open source, and it stays that way: nothing is
locked behind a payment. If it saves you time each month, any of these
helps:

- **Chip in on [Patreon](https://patreon.com/IvanS1123).** Support goes
  toward the time spent on new features (see the
  [roadmap](docs/ROADMAP.md)), fixes and testing against new Actual releases.
- **Star the repository** on GitHub, so other Actual users can find it.
- **Report bugs or ideas** in an issue. Real loans turn up cases no test
  covers.

Thank you!

---

## License

MIT. See [LICENSE](LICENSE). Not affiliated with or endorsed by the Actual
Budget project.
