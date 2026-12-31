# Hetal's Homemade ERP: requirements

Sources: *Hetals_ERP_Process_Brief.pdf* (RFP, 3 pages) and hetalshomemade.com (read 2026-12-23).

## 1. The one goal

**Capture an order once.** Sales, kitchen, packing, checking and billing all work from that one record, including after the customer changes it.

Today the same order is written up to three times: in the register at booking, retyped into the ERP two days before, and again into Tally and the delivery software.

## 2. Order life cycle

```
draft ──► (on hold) ──► (awaiting approval, late orders) ──► confirmed
confirmed ──► packed ──► final check ──► payment + invoice ──► collected / dispatched
                            └─ fail: hold, correct, check again
```

## 3. Functional requirements

| # | Requirement |
|---|---|
| R1 | Digital order book organised by pickup / delivery date. A booking is visible at once on every screen. |
| R2 | One order form for counter, phone and WhatsApp. WhatsApp customers get a form link. |
| R3 | Customer: name, mobile, required date, pickup or local delivery, full address for delivery. |
| R4 | Several lines per order: product, boxes, pack weight or special box, varieties for mixed boxes. |
| R5 | Prompt for stickers, sleeves, separate carry bags, assortment details. All printed, with free-text notes. |
| R6 | Editable draft; staff review it with the customer, verify availability (and delivery), then confirm. |
| R7 | Late requests are flagged and need approval from **both production and management**. |
| R8 | Unclear orders are held with a reason until resolved. |
| R9 | Substituting an item needs a recorded approval. |
| R10 | Amendments replace the earlier quantities everywhere. Old printouts are flagged for reprint. History is kept. |
| R11 | Printed Sales Order per customer for packers (boxes, sleeves, bags, name, phone, date, address). |
| R12 | Production Packing Sheet: totals per sweet for a date, split into 250 g / 500 g / 1 kg / mixed / special; piece totals for 9-piece boxes; 16 pieces reserved per Chocolate Crackle Box. |
| R13 | Final check by the designated checker (customer, items, quantities, packaging, condition, instructions) before billing or release. |
| R14 | Delivery: show the address for booking; full payment (usually Paytm / UPI) and invoice before agent handover. |
| R15 | Pickup: verify customer, take cash / card / Paytm, print invoice, mark collected. |
| R16 | Daily order list shows packing, final check, payment, invoice and handover status. |
| R17 | WhatsApp auto-replies from content the team can edit ("Send menu", "Boxes photo", "Available today?"), with a route to a person at any time. |
| R18 | **Desktop speed** (added by us, 2026-12-23): the staff use Windows software today. Keyboard entry, function keys, command palette, native menu, tray, printing. It must be faster than what they have. |
| R19 | **Reports and charts** (added by us, 2026-12-23): sales, boxes, sweets, channels, payments and customers, on the dashboard and on a Reports screen. |
| R20 | **Excel exports built on the server**: sales report, order register, order lines, payments, GST register, customers, production sheet. |
| R21 | **Scheduled reminders** pushed to the people who can act: today's orders, late approvals, unconfirmed orders for tomorrow, unprinted kitchen sheet. |
| R22 | **A page for every sweet, box and customer** (added 2026-12-23): details that can be edited, price history, sales, top buyers, recent orders, change history. |
| R23 | **Offers and discounts** (added 2026-12-23): percent or rupees off per box for everything, a category, a sweet or a box, between two dates; a one-off discount on an order with a reason; history of both. Offers do not stack. |
| R24 | **Price check** (added 2026-12-23): each order line against the price list, with price history, flagged when it has moved. |
| R25 | **Audit trail** (added 2026-12-23) for orders, payments, catalogue, customers, offers, staff, settings, sign-ins and exports. |
| R26 | **Collections** (added 2026-12-23): how, when and by whom each order was paid; money taken at the door until it is handed in; balances due. |
| R27 | **Local delivery** (added 2026-12-23): not assigned, assigned, out for delivery, delivered or not delivered, with the person taking it. A delivery marked "collect on delivery" may go out with a balance and be paid at the door, cash included. **This changes R14** for those orders. |
| R28 | **Payment commitments** (added 2026-12-23): a promised amount and date, assigned to a member of staff, who is reminded. |
| R29 | **Every screen size** (added 2026-12-23): phones, tablets, laptops and desktops; the desktop app for Windows and Mac. |
| R30 | **Dashboard** (added 2026-12-23): sales and income for today, 7, 15, 30 days or chosen dates, with charts; reports for income, items, customers, discounts, dues and GST, each to Excel. |
| R31 | **Writing an order by hand**: a letterpad on the new order form, written on with any pen or stylus, a finger or the mouse, on the web app and on touch-screen PCs running the desktop app. The handwriting is the order: it is kept as written (encrypted), either on its own under Drafts until someone types it up, or with the order it was written for. It is shown on the order. Nothing is read out of it: the brief's idea of handwriting filling the form needs a recognition service and is not built. |
| R32 | **A second sign-in step for administrators** (added 2026-12-28): a code from an authenticator app, set up at first sign-in and required before anything can be seen. Asked again every 24 hours while the person stays signed in. They can log out from that screen instead, to use another account. |
| R33 | **Desktop notifications** (added 2026-12-28): they arrive with the window closed, say what happened in two lines, and open the order or screen concerned when clicked. |
| R34 | **Purchasing** (added 2026-12-28): raw materials (dry fruits, mava, milk…), packaging and bought-in finished goods. Suppliers, purchase orders, receiving all or part, cash buys, supplier payments, dues and credit. |
| R35 | **Materials**, the stock that is used and not sold, and **Finished stock**, what is sold. Opening stock (one item or a whole sheet), count corrections, wastage, and the history of every movement. |
| R36 | **Low-stock guidance**: a level on each material, packaging item and finished item; a notification the moment one drops below it, a morning summary (to make today, to buy, running low, expiring), menu badges and a dashboard strip. Stock screens update live. |
| R37 | **BOMs**: a recipe per finished item and a packing list per box size or box type, costed from the **oldest stock first**. |
| R38 | **Production**: batches planned or made at once, with what each material actually used cost, other costs (labour, gas) and the cost per kg or piece. |
| R39 | **Sales orders** (B2B, B2C, online): editable drafts, notes for special packages, bulk quantities by weight, a delivery date. On that date the quantity is **set aside**; the rest stays free. A shortfall shows as "to make today". |
| R40 | **Bills**: a GST invoice to a business (name, GSTIN, place of supply) or a cash-customer bill, A4 or 80 mm receipt. CGST + SGST within the shop's state, IGST outside it. |
| R41 | **Counter**: a keyboard-first billing screen; walk-in by default, a customer added with a name and mobile; bills held while the customer decides; split payment; cancel with a reason (today's by counter staff, older ones by a manager). |
| R42 | **Reports and Excel** for purchases, stock, production cost and GST (sales and purchase registers). |
| R43 | **Authenticator reset by text message** (added 2026-12-29): an administrator proves who they are with a code sent to their mobile (MSG91), then sets up a new authenticator. |
| R44 | **E-invoice and e-way bill** (added 2026-12-29), for online and other orders: the government's JSON file is made from the invoice and uploaded on the portal, the IRN, signed QR and e-way bill number are recorded and printed, and what is still waiting is listed. One-click filing needs a GSP or portal API login. |
| R45 | **Item photos** (added 2026-12-29): uploaded from the item's form straight to S3 with a presigned policy, shown and downloaded through CloudFront. |
| R46 | **Drag and drop, and files on orders** (added 2026-12-29): wherever a file is added it can be dragged and dropped or chosen. An order keeps up to 20 photos and documents, added while it is taken or from its page, private, with each addition and removal in its history. |
| R47 | **Item codes** (added 2026-12-30, as R47 to R54 were, after comparing with the screens of the system in use today): a short code for each sweet and material, unique across both, searched wherever an item is picked and shown in lists and Excel. |
| R48 | **Usual pack sizes**: the weights the shop sells, set in Settings and offered as one-tap choices wherever something is sold by weight. |
| R49 | **Ways of paying**: cash, UPI, card, Paytm, cheque and bank transfer. |
| R50 | **Delivery contact and purchase order**: who takes the delivery and their number, the buyer's PO number and date, and when payment is due. They can be added after handover. |
| R51 | **Quotation, proforma and delivery challan**, printed from the order. Their totals match the invoice that follows; the challan carries no prices. |
| R52 | **Sales returns and purchase returns**: credit notes and debit notes, printed, listed, exported to Excel and counted in the GST report. |
| R53 | **Three more reports**: orders by delivery date with advance and pending; quantities sold by pack size; sales against purchases month by month, April to March. |
| R54 | **Import from Excel**: customers, items and materials with their codes, opening stock and low-stock levels, from a template, with a preview before anything is written. |
| R55 | **Swiggy and Zomato sales** (decided 2026-12-31, Swiggy by default): billed at the counter with the platform's order ID, the parcel charge and the amount the platform shows, since platform prices differ. The platform keeps 28% and settles the rest. |
| R56 | **Complimentary**: a single item or a whole bill given free. Stock goes out as usual; nothing is charged and it is not a sale. |
| R57 | **Coupons** are offers with a code, picked on the bill from those running today. They do not add to an offer already running: the larger discount counts. |
| R58 | **Accounts** are kept in the system, not in Tally (decided 2026-12-31): ledgers and groups, vouchers, opening balances, day book, cash and bank books, trial balance, profit and loss and balance sheet. |
| R59 | **Own price at billing** (added 2026-12-31): any line can be sold at a price typed by the staff, above or below the list price. |
| R60 | **Administrator's code** (decided 2026-12-31): a typed price, a complimentary item or bill, and a discount typed by hand are billed or confirmed only after an administrator's one-time code. |
| R61 | **No bookkeeping by hand** (decided 2026-12-31): sales, purchases, receipts and payments post to the books by themselves. Expenses, repeating expenses, cash to and from the bank, platform payouts, GST paid and owner's money are each one plain form; the debit and credit sides are never asked for. Vouchers stay for the accountant. |
| R62 | **Counter from the keyboard**: choose the item, pack, quantity or weight and change any line on the bill without the mouse. |

## 4. Business rules

| Rule | How it is read |
|---|---|
| Mixing in 250 g boxes only when the total order exceeds 20 boxes | Total boxes on the order, all lines, must be **21 or more** |
| 500 g box: up to two varieties | 1 (plain) or 2 (mixed) |
| Mixed 1 kg box: two or four varieties | Exactly 2 or 4 |
| Celebration Box (RFP example) | 4 varieties × 4 pieces = 16 pieces |
| 9-piece box | Chosen varieties must total 9 pieces |
| Chocolate Crackle Box | 16 pieces reserved |
| Shelf life for replies | fudge 3–4 days, katli 8–10, crackles 10–14, nougat 15–20; chocolate can melt in high heat |

### Stock rules

| Rule | How it works |
|---|---|
| Oldest first | Every batch received keeps its own cost. Whatever is used or sold comes out of the oldest batch first. |
| When stock leaves | A booked order: at handover. A counter bill: as it is billed. Boxes are taken with it, from the packing BOM. |
| Set aside | Confirmed orders due today or in the last seven days, not yet handed over. |
| Selling short | Allowed with a warning at the counter. What is missing is recorded as owing and priced when it is received. |
| Undoing | The latest delivery of a purchase, or a made batch, while none of it has been used. |
| GST in costs | Stock is costed without the GST paid on it, unless the setting says otherwise. |

### Approval rules

| Rule | How it works |
|---|---|
| What needs the code | A typed price, a free line or bill, and a discount typed by hand, whoever is signed in. Offers and coupons need none. |
| When | As a counter bill is made, or an order is confirmed or changed. A draft or held bill is saved without it. |
| The code | Six digits, from the administrator's authenticator app or texted to their mobile (MSG91). It lasts 5 minutes, works once, and only for the exact changes and total shown. |
| Record | Who approved, and what, goes on the order's history and the audit trail. |
| Who may type a discount | Unchanged: the role must allow discounts, so billing staff cannot, even with a code. |
| Swiggy and Zomato | The amount is the platform's own, so no code is asked. A free item on such a bill still needs one. |

### Return rules

| Rule | How it works |
|---|---|
| Value | What was actually billed, with offers, discount and GST in proportion. The delivery charge comes back only when staff tick it, in proportion to the goods returned. |
| Money | The credit comes off what is still due first. Only money paid beyond that is handed back. |
| Stock | Returned sweets go back into stock only when the box is ticked; packing does not. A purchase return leaves from that purchase's batches first. |
| Date | A return counts on the date of the note, not of the original sale. |

## 5. Acceptance demo (from the RFP)

1. Book **2** Celebration Boxes for local delivery, each 4 pieces of 4 varieties, with a sleeve and a separate bag for every box.
2. Customer increases it to **3**. Old printout is flagged.
3. Sales Order prints 3 boxes, 3 sleeves, 3 bags.
4. Production sheet shows **48 pieces, 12 per variety**, not counting the old 2.
5. Final check approved, then payment and invoice, then handover. Handover is blocked before that.

`yarn demo` runs exactly this against the running API and checks each number.

## 6. Entries removed, entries that stay manual

| Entry today | With this system |
|---|---|
| Register | Removed (order book) |
| Retyping into the ERP two days before | Removed |
| Kitchen totals added up by hand | Removed (production sheet) |
| Customer filling details for WhatsApp orders | Customer fills the form link; staff only review |
| Whiteboard | Stays (kitchen lead copies from the sheet) |
| Tally accounts | Removed: accounts are kept in this system (R58) |
| Delivery software booking | **Stays manual** (address shown for copying; link quoted separately) |
| Shopify orders | **Stays manual** (link quoted separately) |
| Payment confirmation | **Stays manual**: staff record method and reference (verification quoted separately) |

## 7. Out of core scope

Shopify, payment verification, delivery software (all priced separately; handwritten orders, also priced separately in the brief, are built: R31; a Tally link is no longer wanted, as accounts are kept here: R58), kitchen task tracking, and the commercial proposal itself (fees, migration, training, support, timeline).

## 8. To confirm with Hetal's before go-live

The build uses the assumption shown; most are settings, not code.

1. Does "more than 20 boxes" count every box on the order, or only 250 g boxes? *(all boxes)*
2. How many varieties may a mixed 250 g box hold? *(2)*
3. What makes an order "late"? *(needed today or tomorrow)*
4. Are advance payments taken at booking? *(no: payment opens after the final check, as the brief says)*
5. Product list, pack sizes, prices and GST rates. *(sample values from the website, whose listings show no pack size)*
6. GSTIN, HSN codes, GST rate per item and invoice format. *(HSN 210690 and 5% until set; needs the accountant)*
7. Local delivery fee. *(₹80, from the website FAQ)*
8. Shelf life: the website FAQ says 8–10 days on average and "30 days before opening" for nitrogen packs, which differs from the brief's figures. Which should replies use? *(the brief's)*
9. Interakt plan: incoming-message webhooks and the API need a paid tier, and free-form reply sending must be confirmed with Interakt.
10. May kitchen staff see purchase rates, stock value and margins? *(yes today: the kitchen role manages stock and production)*
11. Does the shop claim back input GST, so it is left out of what stock cost? *(yes; one setting)*
12. Is turnover above the e-invoicing threshold (₹5 crore), and is ₹50,000 the right e-way bill limit? *(e-invoicing is off until switched on; both limits need the accountant)*
13. Which GSP, if any, for filing e-invoices and e-way bills without the upload step? *(none yet: files are uploaded by hand)*
14. **Answered:** accounts are managed in this system, not Tally (R58). An accountant should confirm the treatments before the books are relied on:
    - Sales are booked on the invoice date; money taken earlier is held as customer credit.
    - Purchases are dated by the supplier's bill (else the order), though stock comes in on receipt.
    - The "stock cost includes tax" setting applies to all history; when on, purchases get no input credit.
    - Platform commission is booked on the whole bill, its own GST is not split out, and a return does not reverse it.
    - TDS and TCS are kept as amounts receivable.
    - Cash and cheques taken at delivery stay with "Cash with delivery staff" until handed in.
    - Purchases with no supplier go to a "cash suppliers" ledger; invoice rounding goes to "round off".
    - There is no year-end closing: earlier years' profit is worked out when a report is read.
    - Opening stock counts from the books' start date at the oldest-first batch cost.
    - GST set-off: IGST credit against IGST, CGST, then SGST; CGST against CGST, then IGST; SGST against SGST, then IGST. Unused credit carries forward.
    - No input credit is taken on expenses, GST on platform commission included, and there is no reverse charge.
    - GST paid above or below the figure worked out goes to "GST late fee and adjustments".
    - A platform payout a little above what is owed reduces commission; more than 25% above is refused.
    - Things the business keeps go to fixed assets, with no depreciation.
    The books' start date and the opening balances have to be entered before the accounts mean anything.
15. **Answered:** one branch only, so stock transfer and stock received are not built.
16. **Decided by us:** no requisition, issue or receipt documents. Production takes ingredients from stock by the BOM, and recording issues too would take them twice. Other use is entered as wastage.
17. **Answered:** no Sodexo or coupon payments. What was entered as Sodexo is Swiggy and Zomato (R55); coupons are offers (R57).
18. Is GST on Swiggy and Zomato sales charged by the shop, as for any sale of sweets, or paid by the platform? *(by the shop; needs the accountant)*
19. Should Swiggy and Zomato bills need the administrator's code too? Without it, goods can be billed to a made-up order ID. *(no: check the order IDs in the Platforms report against each payout statement)*
20. Do the money reports count a platform sale as received on the day billed, or only once paid out? *(on the day billed, under Swiggy or Zomato; the accounts hold it as receivable until the payout is entered)*
