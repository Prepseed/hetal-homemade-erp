# Architecture

```
apps/web       Next 16 + custom server: screens, API, Socket.IO, scheduled jobs, Postgres (Drizzle)
apps/desktop   Electron shell: window, menu, tray, hotkey, notifications, token storage
packages/screens  Every screen, used unchanged by both apps
packages/ui       Components, charts, theme, keyboard layer
packages/core     Types, business rules, API client, transport encryption
```

The two apps differ only in a small adapter (router, notifications, new window). A screen is written once.

**Notifications** are pushed by the server over the socket (`server/services/notices.ts` words them, order numbers and
amounts only, never a customer), when something happens and from the scheduled jobs. The desktop app keeps its page alive
while the window is hidden, so the same connection serves it in the background; there is no separate Windows service.
If the server turns the connection down (tokens run out, the administrator's code falls due) the client renews and
retries. A PC that is off or asleep hears nothing until it is back: notifications are not queued.

## Custom server

`apps/web/server.ts` is one process for Next, the API, sockets and jobs. Run exactly **one** instance: the sign-in
rate limiter is in memory, and a second copy would run every job twice.

- **Live updates**: after a change the server emits `changed {topics}`; screens read again through the API. The
  event carries no data.
- **Reminders**: jobs emit `notice {title, body, path}` to the rooms of the permissions that can act, or to one
  person's own room. Counts, order numbers and amounts only, never customer names or numbers.
- **Jobs** (`src/server/jobs`, India time): 09:00 today's orders; every 15 min 09:00–20:00 payment commitments that
  are due; every 30 min 09:00–20:00 late approvals; 17:00 tomorrow's unconfirmed orders and unprinted kitchen sheet;
  03:15 housekeeping. Add one as a line in `JOBS`.
  `JOBS_ENABLED=0` switches them off.

## Stock, purchasing and production

`services/stock.ts` is the only thing that moves stock. Every receipt is a batch (`stock_lots`) with its own cost;
`takeStock` empties the oldest first and every movement is written to `stock_moves`, so a sweet's cost can be traced
back to the purchases that went into it. Selling or using more than is entered leaves a negative batch, made good and
priced by the next receipt. An advisory lock per item keeps two transactions from taking the same stock.

- Quantities are whole grams, millilitres or pieces. Quantities and costs are sealed, so they are added up in the
  server, not in SQL.
- Stock leaves at handover (`stockOrders.ts`), or as a counter bill is made (`pos.ts`). What is set aside for orders is
  worked out each time (`availability.ts`), never stored.
- `stockAlerts.ts`: every change calls `stockChanged()`, which refreshes open screens and announces anything that has
  newly dropped below its level.
- Bills: `core/billing.ts` does the GST sums; `invoicing.ts` keeps a snapshot, so a bill reprints exactly as issued.
- E-invoice and e-way bill: no portal API is connected. `portalPayloads.ts` builds the government JSON from the snapshot,
  `compliance.ts` keeps what the portal answered in the invoice's sealed `compliance` column. A GSP or direct API can
  be added behind the same builders.

## Reports and Excel

Figures are calculated on the server (`services/reports.ts`) from confirmed orders, by the date they are needed; the
screens only draw them. "Next 30 days" shows what is already booked. Workbooks are built on the server too
(`services/exports.ts`) and each kind has its own permission. The GST register goes by **invoice date**, the other
sheets by the date needed. One request covers at most 366 days and 20,000 rows.

## Audit trail and price history

Every change a person makes is written to `audit_log` inside the same transaction, with who, when and what changed
(`services/audit.ts`); nothing edits or deletes it. Order steps stay in `order_events`, and the Audit screen reads
both. Price history is the price part of that log (`services/priceHistory.ts`), so it starts when this was switched
on. Offers are applied by `priceLines` in `packages/core`, so the form and the server agree; a booked line keeps its
price, list price and offer when the order is amended.

## Order rules live in one place

`packages/core/src/rules.ts` is used by the form while staff type and again by the server before saving.
`apps/web/src/server/services/orders.ts` protects the life cycle: an amendment bumps the revision, which un-packs
the order, cancels its final check, voids its invoice and flags old printouts.

## Encryption

| What | How | Key |
|---|---|---|
| Mobile numbers, e-mail | AES-256-CBC with an HMAC-derived IV, so they can still be matched exactly | `AES_DB_KEY` (sub-keys by HKDF) |
| Addresses, notes and other stored text | AES-256-GCM, random IV | `AES_DB_KEY` |
| Catalogue (names, prices, ingredients, descriptions, box types), order lines and amounts, discounts, payments, commitments, invoice totals, customer names and details, offers, saved replies, business settings, audit labels and changes | AES-256-GCM, random IV (product and box names: deterministic, so they stay unique) | `AES_DB_KEY` |
| Record ids in page addresses | Deterministic AES, one stable reference per record | `AES_QUERY_KEY` |
| Request bodies, query strings, responses | ECDH P-256 handshake per client, then AES-256-GCM bound to method and path | session key; `AES_TRANSPORT_KEY` seals its ticket |

No key is shipped inside either app. This layer is in addition to HTTPS, not instead of it: sign-in tokens travel
in headers and cookies.

**Losing `AES_DB_KEY` makes all of the above unreadable, including the catalogue and every amount. Back it up.**

Left readable, because the database filters or groups by it: record ids, statuses, dates and times, categories, box
sizes and counts, document numbers, the last four digits of a mobile number, and staff names.

The database cannot search, sort or add up a sealed column, so the server does it after decrypting
(mainly `services/{catalogue,customers,orders,reports,collections,insights,audit,exports}.ts`). That is quick at a shop's volume; a report over many
tens of thousands of orders would need stored summaries. `yarn db:migrate` seals any value written before its
column was encrypted (`server/db/seal.ts`).

### Who can read the data

Anyone holding `AES_DB_KEY`, or able to change the code on the server, can read it. Encryption protects the
database, its backups and database consoles; it does not by itself keep a developer out. For that:

- the production key lives where developers cannot read it, not in a `.env` they have a copy of;
- developers work with their own key against their own database;
- only people who may see the data can deploy to, or log in to, the production server.

Reading the key from AWS Secrets Manager is not built yet.

## Sessions

Short access token plus a rotating refresh token; only its hash is stored, and every request checks that the
session and the person are still active. The web app keeps both in httpOnly cookies. The Windows app keeps the
refresh token encrypted by Windows (DPAPI) and the access token in memory.

Administrators (the `admin` role) also need a code from an authenticator app (TOTP). The session records when it was
last passed, and after 24 hours it is owed again. The check is on the server: until then every API route answers 403
(`MFA_SETUP` or `MFA_REQUIRED`) except the ones for passing it, asking who is signed in and logging out, and the live
connection is refused or closed. Renewing a session with its refresh token does not count as passing it. The
authenticator secret is encrypted in the database, recovery codes are stored only as hashes, a code works once, and
wrong codes are rate limited.

An administrator can remove their own authenticator with a six-digit code texted (MSG91) to the mobile already on the
account, after giving the password again. The code is kept only as a keyed hash, works for 10 minutes and 5 tries,
and at most 5 are sent an hour and 10 a day. A reset signs out the account's other sessions, so that nobody else holding the
password can set up the next authenticator. This makes the mobile number as sensitive as the phone itself; changes
to it are in the audit trail, and changing one's own mobile or password takes the current password.

## WhatsApp

Incoming messages arrive on `/api/webhooks/interakt`, checked by HMAC signature. Replies are matched against text
the team edits; anything else, or a request for a person, goes to the inbox. Sending a free-form reply is **not**
confirmed against Interakt's documentation: verify `sendText` in `services/whatsapp.ts` with Interakt first.
