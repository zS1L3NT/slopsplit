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
- Amounts are integers in the currency's smallest unit. Convert or divide them only with `shared/money.ts`, so that splits always add up to the total.
- A transfer linked to a record shows on that record's page, not in the main list, but still counts towards balances.
- Each ledger has its own password, and no login covers the whole app. Every route under a ledger needs that ledger's cookie, so add new ones below the check in `worker/index.ts`. The MCP and OAuth routes sit above it: an OAuth token names a keyring of ledgers, each checked against its current access key, and only the add_ledger tool adds to one, with a ledger's password. A keyring also says which person the user is in each ledger, and tools that change entries refuse until it does. As in the app, that is chosen, not proven.
- Every change to an entry goes through `worker/ledgers.ts`, which pushes a notification to everyone else in the ledger. The wording lives in `shared/notifications.ts`.
- Use the `cf` CLI, not Wrangler. Config is in `cloudflare.config.ts`.

## Commands

- `bun run migrate --local`, then `bun run dev`: run locally.
- `bun run test`, `bun run lint`, `bun run build`: check a change.
- `bun run deploy`: build, migrate and publish. Needs `cf auth login`.
