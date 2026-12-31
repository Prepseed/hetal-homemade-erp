# Hetal's Homemade: order desk

One order, typed once. Sales, kitchen, packing, final check and billing work from the same record, including after
the customer changes it. A desktop app (Electron, for Windows and Mac) and a web app (Next) share the same screens and
the same API, and both fit phones, tablets and large screens.

Around the order book: a page for every sweet, box and customer (details, price history, sales, buyers, change
history), offers and discounts, a check of each order's prices against the price list, local delivery with the person
taking it, collections and payment commitments with reminders, an audit trail, and a dashboard and reports with Excel.

The same records carry the shop from buying to selling: suppliers and purchases, raw materials and packaging,
BOMs and production costed from the oldest stock first, finished stock with low-stock alerts, a keyboard-first
counter, and GST or cash-customer bills (CGST + SGST, or IGST outside the state).

- What it must do: [docs/requirements.md](docs/requirements.md)
- How it is built: [docs/architecture.md](docs/architecture.md)
- Putting it on AWS: [docs/deploy.md](docs/deploy.md)

## Run it on a development PC

Needs Node 22.12 or newer and a PostgreSQL database, 17 or newer. `apps/web/.env` says which one (`DATABASE_URL`).

```bash
corepack enable
yarn install
# create apps/web/.env (variables: apps/web/src/server/env.ts)
yarn db:migrate
yarn catalogue:load   # new database only: sweets, boxes, website pages, WhatsApp replies
ADMIN_NAME="Your Name" ADMIN_EMAIL=you@hetalshomemade.com ADMIN_PASSWORD='choose-one' yarn admin:create
yarn dev           # terminal 1: http://localhost:3000
yarn dev:desktop   # terminal 2: the Windows app
```

Sign in as the administrator you created. No password is kept in any file.

**Administrators have a second step.** At first sign-in they scan a QR code with an authenticator app (Google
Authenticator, Microsoft Authenticator or similar) and save eight one-time recovery codes (there is a Download button). The code is asked again
every 24 hours, without signing anyone out. Whoever signs in first with an administrator's password is the one who
sets it up, so each administrator should do so as soon as the account exists. Phone and codes both lost, or a new
phone: **Reset by text message** (on the code screen, or in the account menu) texts a code to the mobile number on the
account through MSG91 (after the password again), removes the old authenticator and signs their other devices out (settings in
[docs/deploy.md](docs/deploy.md)). Without a mobile number: `yarn mfa:reset person@hetalshomemade.com` on the server. Changing your own mobile number or
password under Staff asks for your current password.

### Running the checks

`yarn demo` books test orders, so it refuses any database that is not on this PC. `yarn db:local` starts a private one
in `apps/web/.data` for a local `DATABASE_URL` (no Docker or installed Postgres needed). In the terminals used for the
checks, point `DATABASE_URL` at it, migrate, load the catalogue, create an administrator, and set `DEMO_EMAIL` and
`DEMO_PASSWORD` to that account.

Electron 45 downloads its program on first use. If the desktop app will not start, run
`node node_modules/electron/install.js`.

### Sample data, to see the screens filled

`yarn build`, then `yarn sample:up`: a private database on this PC with invented customers, about 700 orders, offers
and payments, served on http://127.0.0.1:3100. It never touches the database in `apps/web/.env`. Sign in as
`demo@hetalshomemade.com` with `Demo@12345`. Ctrl+C stops it; delete `apps/web/.data/pg-demo` for fresh dates.

## Commands

| Command | Does |
|---|---|
| `yarn typecheck` | Type check every workspace |
| `yarn demo` | The brief's acceptance scenario and the blocking rules, against a running **local** server |
| `yarn workspace @hetal/web exec tsx scripts/demo-reports.ts` | Checks report figures and every Excel export, same server |
| `yarn workspace @hetal/web demo:business` | Checks offers, discounts, delivery, collections, commitments, audit and roles, same server |
| `yarn sample:up` | Sample data in a private database, served on port 3100 |
| `yarn mfa:reset <email>` | Lets an administrator who has lost the phone and the recovery codes set up again |
| `yarn build` / `yarn start` | Production web build / server |
| `yarn dist:desktop` | Windows installer in `apps/desktop/release`. Needs `HETAL_SERVER_URL`: the server address is built in and cannot be changed in the app |
| `yarn workspace @hetal/desktop dist:mac` | Mac installer; runs on a Mac only (see docs/deploy.md) |
| `yarn db:generate --name <what>` | New migration after a schema change |

## Keyboard

| Key | Does |
|---|---|
| F1 or ? | All shortcuts on this screen |
| F2 or Ctrl+N | New order |
| F3, Ctrl+K or Ctrl+F | Find an order or run a command |
| F4 / F6 / F7 / F8 / F9 | Order book / Kitchen sheet / Packing and dispatch / Customers / WhatsApp |
| Alt+T | Drafts: half-typed and saved orders not yet confirmed |
| Alt+H / Alt+R / Alt+C / Alt+U / Alt+S | Dashboard / Reports / Catalogue / Staff / Settings |
| Alt+V / Alt+M / Alt+O / Alt+L | Deliveries / Collections / Offers / Audit trail |
| Alt+B | Counter |
| Alt+I / Alt+G / Alt+P | Materials / Finished stock / Purchases |
| Alt+K / Alt+J | BOMs / Production |
| On the counter | Alt+A find item, Alt+N customer, Alt+D remove line, Ctrl+Enter pay, Ctrl+S hold, Alt+Q waiting bills, Alt+Y today's bills, Alt+X new bill |
| Enter, Shift+Enter | Next field, previous field |
| Ctrl+S, Ctrl+Enter | Save draft, save and confirm |
| Alt+A (anywhere) | Add an item: a line on the order, or the screen's own record (sweet, customer, person, reply) |
| Alt+D | Remove the item line |
| Alt+W (new order) | Write the order by hand on a ruled page (pen, stylus, finger or mouse) |
| 1 to 9 (on Reports) | Today, 7, 15, 30 days, this month, last month, financial year, next 30 days, custom |
| [ and ] (on Reports) | Previous and next report |
| Alt+X | Export to Excel (Reports, Order book, Kitchen sheet, Customers and more) |
| Ctrl+Alt+N (desktop app) | New order from anywhere on the computer |

On a Mac, Cmd works where this says Ctrl, Option where it says Alt, and the F keys need fn.

On the required date type `t` (today), `tm` (tomorrow), `+3`, `25`, or `25/12`.

## The desktop app in the background

Closing the window does not quit: the app stays by the clock, connected, so notifications keep coming. An installed
copy also starts with Windows, out of sight (switch off from the tray icon or **Help, About**). **Quit** in the tray menu
stops it. A click on a notification opens the order or screen it is about. An administrator is told when the code is due
again, because nothing is sent to them until they enter it.

Run from source (`yarn dev:desktop`) the app is "Hetal Homemade's ERP (dev)", with its own saved sign-in and settings, so it can
run beside an installed copy.

## Before go-live

Stock starts empty. Enter **opening stock** (Materials and Finished stock each have a one-sheet entry), set a
**low-stock level** on the items to be warned about, fill in the BOMs, and set the shop's GSTIN, state and HSN codes
under Settings. Until then orders show as "to make" and no low-stock alert fires.

**E-invoices and e-way bills.** In Settings enter the shop's GSTIN, city and PIN code, and switch e-invoicing on if it
applies. On an invoiced order, **GST portals** downloads the government's JSON file (J e-invoice, W e-way bill): upload
it on the portal, then record the IRN or e-way bill number, or load the portal's JSON result. Reports > GST lists what
is still waiting and downloads many at once. Cancelling an invoice here does not cancel it on the portal: do that
there, then mark it done. A wrong detail on a bill: **Cancel this invoice and make it again** (under GST portals; from
the next day only a manager can). Set the GSTIN before billing (earlier invoices do not carry it) and keep the invoice prefix
to 5 characters. Try one upload of each before relying on the files: none has been sent to a portal yet.

Some catalogue prices were calculated because the online shop does not list them; the app marks them "Check price". Open questions for Hetal's are listed at the end of
[docs/requirements.md](docs/requirements.md).
