# slopsplit

Splits shared costs between friends. One Cloudflare Worker serves a React app and its API, with D1 behind it.

- `src/`: the React app. Pages in `src/pages`, shadcn components in `src/components/ui`.
- `worker/`: the API, under `/api`. `worker/mcp.ts` is a stateless MCP server at `/api/mcp`, built fresh on every request, with no Durable Objects.
- `shared/`: schemas, currencies, balances and splitting, used by both. Money logic goes here, with tests.
- `public/sw.js`: the service worker. It only shows notifications and caches nothing, so a reload is always enough to update.
- `migrations/`: D1 migrations. Never edit one that has been applied, add a new one.

## Rules

- Code style lives in `STYLE.md`: read it before writing code, and add new style rules there.
- Commit, branch, and pull request rules live in `COMMIT.md`: read it before any commit, branch, or PR.
- Call an expense or income a record, and money one person gives another a settlement. Never say payment, in the interface or in code.
- Amounts are integers in the currency's smallest unit. Convert or divide them only with `shared/money.ts`, so that splits always add up to the total.
- One settlement can cover many records. `settlement_records` holds how much goes to each, in the ledger's currency and negative when it's owed the other way, and those must add up to the settlement. `settlementProblem` in `shared/ledger.ts` checks it.
- `debtsOf` in `shared/ledger.ts` is the only place that works out who owes whom, and it always adds up to `balancesOf`. Never work out what is left, open or settled anywhere else, or two screens will ask for different money. `shared/ledger-rules.test.ts` checks this on random ledgers, so add every new way to change a ledger to it.
- A new settlement is saved with `basisOf` from when its amount was chosen, and a record with the ledger's currency from when its form opened. The server refuses either when that's different by now, because the amount may be settled already or mean something else. Never put an amount in a link, or show one from a ledger that was loaded earlier.
- A new settlement counts straight away, and `receipt` holds whether the person who received it (`to_id`) says it arrived. Only they can say, and confirming can't be taken back. While it's `disputed` it doesn't count, either of the two can remove it, and `openDebts` only offers to settle what is owed whether or not it turns up, so that nothing is settled twice.
- A settlement's money never changes after it's saved. Unless it's disputed, only the person who paid (`from_id`) can remove it, and anyone else asks them through `requestRemoval`. There are no accounts, so this trusts who the app says is using it.
- Each ledger has its own password, and no login covers the whole app. Every route under a ledger needs that ledger's cookie, so add new ones below the check in `worker/index.ts`. The MCP and OAuth routes sit above it: an OAuth token names a keyring of ledgers, each checked against its current access key, and only the add_ledger tool adds to one, with a ledger's password. A keyring also says which person the user is in each ledger, and tools that change entries refuse until it does. As in the app, that is chosen, not proven.
- Every change to an entry goes through `worker/ledgers.ts`. Its `write` runs the checks again if anything else in the ledger changed meanwhile, so check inside it, never before. Then it pushes a notification to everyone else in the ledger. The wording lives in `shared/notifications.ts`.
- Use the `cf` CLI, not Wrangler. Config is in `cloudflare.config.ts`.

## Commands

- `bun run migrate --local`, then `bun run dev`: run locally.
- `bun run test`, `bun run lint`, `bun run build`: check a change.
- `bun run deploy`: build, migrate and publish. Needs `cf auth login`.
- `bun run build` runs the tests first, so nothing goes live while one fails. Never take them out of it.
- Every push to `main` migrates the live database and then goes live. That's set up in Cloudflare's build settings, with a token that only production builds have.
- Every pull request gets a preview. Previews share one database, a copy that's separate from the live one, and don't migrate it. With a new migration, run `bun run migrate:preview` before pushing the branch.
