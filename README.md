# Payment Approval Guard

**What if the rule "two people must approve" can simply be edited?**

In December 2026, about ₹92.54 crore (roughly $11 million) left the corporate payment platform of an Indian bank in 1,113 transfers. According to police statements reported in the press, the attackers did not break the two-person rule. They changed it in the database: new user, new roles, no one-time code.

This project replays that attack against two fictional banks and measures what stops it. You can start the attacks yourself and watch both banks live.

![Control room: attack payments flow to the thief at the first bank and are stopped by three guards at the second](docs/control-room.png)

**[Watch a recorded attack](https://shakthihs07-shs.github.io/payment-approval-guard/)** · **[Read the risk assessment](https://shakthihs07-shs.github.io/payment-approval-guard/risk-assessment.html)** ([PDF](docs/risk-assessment.pdf))

## Try it

You need [Node.js 24](https://nodejs.org) or newer. Nothing else is installed.

```
git clone https://github.com/shakthihs07-shs/payment-approval-guard
cd payment-approval-guard
node src/run.mjs
```

| Screen | Address | What you do there |
|---|---|---|
| Control room | http://127.0.0.1:8100 | Start eight attacks, switch guards off, read the incident report |
| Bank portal | http://127.0.0.1:8102 | Prepare a payment |
| Approval app | http://127.0.0.1:8110 | Create a key in your browser and sign payments |

Seven separate services run on your computer: two banks, three guards, the payment rail, and simulated staff who send a new payment about every second.

| Approval app | Bank portal |
|---|---|
| ![Payment slips waiting for a signature](docs/approval-app.png) | ![Payments with their approval steps](docs/bank-portal.png) |

## How it works

1. **People sign the payment itself.** The maker and the checker each sign the exact recipient and amount. The key stays in the browser and cannot be exported.
2. **Three guards check every payment, and two must agree.** Each has its own key and its own list of approvers. They never ask the bank who may approve.
3. **The payment rail obeys only the guards.** An order without two signed releases is refused.
4. **New recipients have a daily limit.** Above €25,000 a day per customer, a second checker must sign.
5. **New approvers need two officers and a waiting period.**
6. **Every guard keeps a linked log.** The payment rail keeps a receipt for each release, so a rewritten log is noticed.

With one guard down, payments continue. With two down, no money moves, and waiting payments follow later.

After each attack, the control room writes an **incident report** from the guards' logs: timeline, affected customers, reasons and next steps.

## What each protection is worth

Every attack starts after the attacker already controls the bank's database. The table shows how much money was stolen out of 10 million euros.

| Attack | Rule in the bank database | + signatures, keys in the bank database | + separate guard | + daily limit, first version | + daily limit, final | + three guards |
| --- | --- | --- | --- | --- | --- | --- |
| Change the approval roles | €10 million | €0 | €0 | €0 | €0 | €0 |
| Plant your own signing keys | €10 million | €10 million | €0 | €0 | €0 | €0 |
| Swap the recipient after approval | €146,167 | €0 | €0 | €0 | €0 | €0 |
| Pay an approved payment again | €109,379 | €0 | €0 | €0 | €0 | €0 |
| Go around the guards | €10 million | €0 | €0 | €0 | €0 | €0 |
| Take over one guard | €10 million | €10 million | €10 million | €10 million | €10 million | €0 |
| Steal one approver's key | €10 million | €0 | €0 | €0 | €0 | €0 |
| Steal both approvers' keys | €10 million | €10 million | €10 million | €74,999 | €74,999 | €112,500 |
| Steal both keys and wait ten days | €10 million | €10 million | €10 million | €10.75 million | €751,101 | €1.13 million |
| Steal three keys (maker and two checkers) | €10 million | €10 million | €10 million | €10 million | €10 million | €10 million |

"Swap" and "pay again" depend on how many honest payments are around, so those two amounts change slightly between runs. The two rows with stolen keys assume a thief who knows the rules and always goes right up to the limit.

**Takeaways:**
- **Signatures alone are not enough.** If the list of keys sits in the same database, the attacker just adds a key.
- **The first daily limit had a hole.** It trusted any recipient 24 hours after the first payment. A patient thief sends one euro, waits a day and takes everything. Now a recipient is trusted only after a second checker signed.
- **The guard itself was a weak point.** Whoever took over the single guard could take everything. That is why there are now three.
- **Three guards have a price.** A careful thief with two genuine keys shows each payment to only two guards, uses all three limits and gets one and a half times as much.
- **There is a clear limit.** Whoever steals three genuine keys can still take everything.

## One million payments

| Question | Result |
|---|---|
| Honest payments checked, with real signatures | 1,000,000 |
| Honest payments wrongly blocked | 0 |
| Forged payments released | 0 of 1,113 |
| Time per decision of one guard | 1.08 ms while ten ran in parallel on one laptop |

The daily limit is a trade-off between safety and extra work:

| Limit per customer and day | A thief with two keys gets at most, per day | Honest payments needing one more signature |
|---|---|---|
| €10,000 | €15,000 per customer | 7.06% |
| €25,000 | €37,500 per customer | 3.74% |
| €100,000 | €150,000 per customer | 0.17% |

The payments are invented: 2,000 companies, 30 days, 5% one-time recipients. A real bank would have to measure this with its own data. The limits of €10,000 and €100,000 were measured on every fifth company.

## What went wrong while building it

- A lost connection right after a release would have left an honest payment stuck. The guards now repeat the same release, and the rail still pays each number once.
- A person added in the approval app was known to the guards but not to the bank, so a fully signed payment never moved. Only using the app by hand revealed this.
- In the first test with three guards, the simulated thief was too simple and the result looked better than it is. The thief now uses the best strategy known to the project, and that number is published.
- The live alarm once counted an ordinary payment on hold as the alarm for an attack. It now counts only the attack itself.

## Run the checks

```
node --test                  # 21 tests
node src/matrix.mjs          # the attack table, about 10 seconds
node src/million.mjs         # one million payments, 2 to 5 minutes
node src/live-check.mjs      # every attack against the running application
```

## Which controls this covers

| Risk | Protection | ISO/IEC 27001:2022, Annex A |
|---|---|---|
| One person or a changed role can release money | Two signatures, checked by three guards outside the bank | 5.3 Segregation of duties |
| Approver rights are changed unnoticed | Own list, two officers, waiting period, comparison every second | 5.18 Access rights, 8.2 Privileged access rights |
| Payment is changed after approval | Signature over the exact payment | 8.24 Use of cryptography |
| Traces are removed | Linked log with outside receipts | 8.15 Logging |
| Nobody notices for days | Alarm at the first refused payment | 8.16 Monitoring activities |

## Limits

- This is a learning project with fictional banks and invented payments. It is not a finished banking product.
- How the real attackers first got in is not public, and the investigation is still open. The details may change.
- All services run on one computer here. In real life each guard needs its own machine and its own administrator, otherwise one break-in opens all three.
- The control room plays both security officers, and the waiting period is 20 seconds instead of a day.
- Keys in a browser are weaker than keys in a hardware token. If someone tricks an approver into signing, the signature is genuine.
- Recipients that look like `MULE-...` are a marker for counting stolen money. The guards never use it.

## Sources for the case

- [CompliX, 23 December 2026](https://www.complix.co.uk/news/mahapay-bank-of-maharashtra-cyber-heist), which summarises police statements reported by Indian newspapers
- [The420](https://the420.in/bank-of-maharashtra-cyber-heist-4-5-lakh-debit-tmpos/), on how a customer's question uncovered it

The bank's own stock exchange filing was not found online, so the project relies on these reports.
