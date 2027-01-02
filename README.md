# Nalanda WhatsApp Hub

A small private service that sits next to OpenWA on the VPS and answers customers on the
company WhatsApp number.

## What it does
**Customers on WhatsApp**
- Greets people and shows a menu (track an order, orders and products, bulk or wholesale, talk to the team). Common Hinglish phrases work ("order kahan hai").
- **Order tracking** from Shopify: status, courier, tracking number. Shown only when the customer messages from the phone number on the order.
- **Order cancellation**: checks the order, and if it has not shipped asks the customer to confirm with YES. The request then goes to your team to cancel and refund in Shopify. Shipped orders are not cancelled here, the team is told instead. The bot never cancels or refunds by itself.
- **Bulk and wholesale**: asks for product, quantity, company and date, gives the customer the wholesale desk number, and alerts the owner.
- **Hand over to a person** for complaints, refunds, photos and voice notes. The bot stays quiet in that chat for 12 hours.
- STOP and START for offers, so broadcasts can respect opt-outs later.

**Website enquiries (corporategiftingindia.co "Get quote")**
- The website form calls the hub. The bot starts a short WhatsApp chat: which item, how many units, by when.
- Sorts the enquiry: 50+ units is hot, 10 to 49 is warm, 2 to 9 is small, 1 piece is sent to the website, "clicked by mistake" is closed.
- The owner gets an alert for each one (hot ones say CALL NOW). If a customer never answers, they are handed to a person after 30 minutes, so no enquiry is lost.

**For the owner, on WhatsApp**
- A report arrives every evening (default 8pm India time).
- Message the bot `report` for today's numbers, `leads` for who needs a call, `done ABC123` when you have called.

**News group**
- Every hour from 7am to 10pm India time, up to 10 fresh north24.in headlines with links go to the one group named `North 24 News`. Nothing is sent until that group exists.

## Not built yet
Payment follow-ups from Zoho Books or Tally, and offer broadcasts. Both will reuse this service.

## How it fits together
```
Customer -> WhatsApp -> OpenWA -> (signed webhook) -> hub -> Shopify (order lookup)
Customer <- WhatsApp <- OpenWA <- (send-text) <------- hub -> alert and report to the owner
Website form -> server function -> (signed POST /lead/website) -> hub
```

## Setup
See `deploy/docker-compose.yml` and `.env.example`. In short:
1. Shopify app (Dev Dashboard) with the `read_orders` permission only, installed on the store. Its client id and secret go in `SHOPIFY_CLIENT_ID` and `SHOPIFY_CLIENT_SECRET`. The hub logs the access it was given at start and warns if the app can write.
2. In OpenWA, link the number, then create an OPERATOR key for the hub (`HUB_OPENWA_KEY`).
3. Set `HUB_WEBHOOK_SECRET` and `HUB_LEADS_SECRET` to long random values.
4. Start the stack. The hub registers its webhook in OpenWA by itself.

The container image is built by GitHub Actions on every push to `main` (see `.github/workflows/image.yml`).

## Develop
```
npm test
```
No install step, there are no dependencies. Needs Node 20 or newer.

## Tuning
- Wording is in `src/templates.js`. Keep it short and human, and no dashes (a test checks this).
- Keyword rules are in `src/intents.js`. Add a phrase and a test next to it.
- Lead grading thresholds are in `src/leads.js` (`grade`). Confirm the real minimum order quantities with the team before changing what the bot tells customers.

## Daily target messages from the owner's morning mails

The owner's mail job sends each salesperson their target, collection and incentive mails around 11 AM. A daily routine reads the
Owner Overview and the collection mail subjects, writes the figures into a small JSON (shape in `src/targets.js`) and runs
`NODE_USE_ENV_PROXY=1 node tools/targets/daily-targets.js --input data.json` (add `--dry` to only print). The script builds one short
Hinglish message per person, checks every figure against the percentage printed in the mail, picks each chat from contact names
(exactly one match, otherwise that person is left out and named), and posts the messages signed to `/report/staff-updates`; the hub then
sends them. The shared Ludhiana group gets numbers only, never party names or incentive details. No numbers, links or secrets live in this repo.

## Daily jobs and the early warning

The target messages and the salesperson collection messages are sent by the hub, but only after the office PC posts its file
(`/report/staff-updates` and `/report/salesperson-messages`). If a file has not arrived, the owner gets one WhatsApp note about it
(targets at noon, collections at 11 AM, once a day, never on Sunday). The 8 PM report says whether targets went out and how many
of the 3 collection rounds were sent. A combined update that cannot be delivered stays queued and is tried again every minute for up to
24 hours. `POST /report/jobs-status` (signed like the other report calls) returns a summary with no numbers, links or secrets.

## Message reader (optional, NVIDIA)

With `NVIDIA_API_KEY` set, the hub asks an NVIDIA hosted model to read the few gifting-number messages the keyword rules cannot place
(`NVIDIA_MODEL`, default `nvidia/nemotron-3.5-lightning-30b-a3b`). It only sorts the message into product enquiry, something else, thanks
or unclear. It never writes what the customer sees, only the words (phone numbers removed) are sent, it waits 5 seconds, makes at most
400 calls a day, and falls back to the plain rules if anything goes wrong. Leave the key out to switch it off. Set it in the hosting
panel, never in the repository.

## Daily salesperson collection messages

The statements app on the office PC writes `salesperson_messages_LATEST.json`. `tools/office-pc/push-salesperson-messages.ps1`
posts it (signed with `STAFF_UPDATE_SECRET`) to `/report/salesperson-messages`. Run `tools/office-pc/setup-office-pc.ps1` once on the office PC: it asks for the secret, saves it as a Windows user setting, downloads the push script, schedules it at 09:50, 12:50 and 16:20, and runs it once as a test. The hub sends each message to that one
salesperson from the main number three times a day (10:00, 13:00 and 16:30 IST, each round with the freshest file of that
day, never the same file twice) and ends it with a short Hinglish nudge about old parties and incentive. If the file has no
phone, the hub uses the number it already learned for that person from the daily target messages. Old files are refused, numbers outside `STAFF_UPDATE_ALLOW` are skipped,
a message with more than one private link is refused, and the owner gets one summary that never contains a link.
