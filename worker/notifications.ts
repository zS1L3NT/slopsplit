import { waitUntil } from "cloudflare:workers"
import type { Ledger } from "~/schemas"
import { newPushKeys, sendPush } from "./web-push"

/** Who is making a change. There are no accounts, so the app says which person is using it. */
export type Caller = { origin: string; personId: string | null; fallbackName: string }

// Workers limit how many requests one request can make
const MAX_PUSHES = 45

/** Tells everyone else in the ledger about a change, without holding up the reply. */
export function notify(
	db: D1Database,
	caller: Caller,
	ledgerId: string,
	{ path = "", tag }: { path?: string; tag?: string },
	describe: (ledger: Pick<Ledger, "people">, actor: string) => string | null,
) {
	const send = async () => {
		const [ledgers, people, subscriptions] = await db.batch<Record<string, string>>([
			db.prepare("SELECT title, icon FROM ledgers WHERE id = ?").bind(ledgerId),
			db.prepare("SELECT id, name FROM people WHERE ledger_id = ?").bind(ledgerId),
			db
				.prepare(
					`SELECT endpoint, p256dh, auth FROM push_subscriptions
					JOIN ledgers ON ledgers.id = ledger_id
						AND ledgers.access_key = push_subscriptions.access_key
					WHERE ledger_id = ? AND person_id IS NOT ?
					ORDER BY push_subscriptions.created_at DESC LIMIT ?`,
				)
				.bind(ledgerId, caller.personId, MAX_PUSHES),
		])
		const ledger = ledgers!.results[0]
		if (!ledger || !subscriptions!.results.length) return

		const list = people!.results as Ledger["people"]
		const actor = list.find(p => p.id === caller.personId)?.name ?? caller.fallbackName
		const body = describe({ people: list }, actor)
		if (!body) return

		const keys = await pushKeys(db)
		const payload = JSON.stringify({
			title: `${ledger.icon} ${ledger.title}`,
			body,
			url: `/ledgers/${ledgerId}${path}`,
			tag,
		})
		await Promise.all(
			(subscriptions!.results as { endpoint: string; p256dh: string; auth: string }[]).map(
				async subscription => {
					try {
						const { ok, status } = await sendPush(
							subscription,
							keys,
							caller.origin,
							payload,
						)
						// The app was removed or its permission taken away
						if (status === 404 || status === 410) {
							await db
								.prepare("DELETE FROM push_subscriptions WHERE endpoint = ?")
								.bind(subscription.endpoint)
								.run()
						} else if (!ok) {
							const { host } = new URL(subscription.endpoint)
							console.error(`Push to ${host} failed with ${status}`)
						}
					} catch (error) {
						console.error(error)
					}
				},
			),
		)
	}

	waitUntil(send().catch(console.error))
}

export async function pushKeys(db: D1Database) {
	const read = () =>
		db
			.prepare("SELECT public_key, private_key FROM push_keys")
			.first<{ public_key: string; private_key: string }>()
	const keys = await read()
	if (keys) return keys

	// Two first requests can race, so whichever row landed is the one to use
	const made = await newPushKeys()
	await db
		.prepare(
			`INSERT INTO push_keys (id, public_key, private_key) VALUES (1, ?, ?)
			ON CONFLICT (id) DO NOTHING`,
		)
		.bind(made.public_key, made.private_key)
		.run()
	return (await read())!
}
