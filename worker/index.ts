import { type Context, Hono } from "hono"
import { getCookie, setCookie } from "hono/cookie"
import { HTTPException } from "hono/http-exception"
import { z } from "zod"
import {
	type LedgerSummary,
	ledgerInput,
	newLedgerInput,
	pushSubscriptionInput,
	receiptInput,
	recordInput,
	settlementInput,
	unlockInput,
} from "~/schemas"
import {
	checkBelongs,
	deleteEntry,
	loadLedger,
	requestRemoval,
	saveReceipt,
	saveRecord,
	saveSettlement,
	upsert,
	write,
} from "./ledgers"
import { handleMcp } from "./mcp"
import { type Caller, notify, pushKeys } from "./notifications"
import { oauth } from "./oauth"
import { checkPassword, hashKey, hashPassword, newAccessKey } from "./passwords"

const COOKIE = "ledger_"
const LEDGER = "/ledgers/:ledgerId{[0-9a-f-]{36}}"
const MAX_IMAGE_LENGTH = 1_000_000

type AppEnv = {
	Bindings: Env
	Variables: {
		ledger: Omit<LedgerSummary, "people"> & { version: number; access_key: string | null }
	}
}

// OAuth metadata has to sit at the root, the rest under /api. The error handler comes
// first so the clone `basePath` makes shares it.
const root = new Hono<AppEnv>()

root.onError((error, c) => {
	if (error instanceof HTTPException) return c.json({ error: error.message }, error.status)
	if (error instanceof z.ZodError) {
		return c.json({ error: error.issues[0]?.message ?? "Invalid data" }, 400)
	}
	if (error instanceof SyntaxError) return c.json({ error: "Invalid data" }, 400)
	if (error.message.includes("FOREIGN KEY constraint failed")) {
		return c.json({ error: "Something this depends on was changed or is still in use" }, 409)
	}

	console.error(error)
	return c.json({ error: "Something went wrong" }, 500)
})

root.route("/", oauth)

const app = root.basePath("/api")

/** Only the ledgers this browser has unlocked. */
app.get("/ledgers", async c => {
	const keys = JSON.stringify(
		Object.fromEntries(
			Object.entries(getCookie(c))
				.filter(([name]) => name.startsWith(COOKIE))
				.map(([name, key]) => [name.slice(COOKIE.length), key]),
		),
	)
	const unlocked = `ledgers JOIN json_each(?) AS keys
		ON keys.key = ledgers.id AND keys.value = ledgers.access_key`

	const [ledgers, people] = await c.env.DB.batch<Record<string, unknown>>([
		c.env.DB.prepare(
			`SELECT ledgers.id, title, icon, currency FROM ${unlocked} ORDER BY created_at DESC`,
		).bind(keys),
		c.env.DB.prepare(
			`SELECT people.id, ledger_id, name FROM people
			WHERE ledger_id IN (SELECT ledgers.id FROM ${unlocked}) ORDER BY position`,
		).bind(keys),
	])

	return c.json(
		ledgers!.results.map(ledger => ({
			...ledger,
			people: people!.results
				.filter(p => p.ledger_id === ledger.id)
				.map(({ id, name }) => ({ id, name })),
		})),
	)
})

app.post("/ledgers", async c => {
	await limitTries(c)
	const { id, password, people, ...ledger } = newLedgerInput.parse(await c.req.json())

	// The reply to an earlier try got lost, so this only has to unlock what it made
	const exists = await c.env.DB.prepare("SELECT 1 FROM ledgers WHERE id = ?").bind(id).first()
	if (exists) return unlock(c, id, password)

	const accessKey = newAccessKey()
	await c.env.DB.batch([
		c.env.DB.prepare(
			`INSERT INTO ledgers (id, title, icon, currency, password_hash, access_key, created_at)
			VALUES (?, ?, ?, ?, ?, ?, ?)`,
		).bind(
			id,
			ledger.title,
			ledger.icon,
			ledger.currency,
			await hashPassword(password),
			accessKey,
			Date.now(),
		),
		...people.map((person, position) =>
			upsert(c.env.DB, "people", { ...person, ledger_id: id, position }),
		),
	])
	setAccessCookie(c, id, accessKey)
	return c.body(null, 204)
})

app.post(`${LEDGER}/unlock`, async c => {
	await limitTries(c)
	const { password } = unlockInput.parse(await c.req.json())
	return unlock(c, c.req.param("ledgerId"), password)
})

/** Browsers need this to subscribe, and it's the same for every ledger. */
app.get("/push-key", async c => c.json((await pushKeys(c.env.DB)).public_key))

// MCP clients sign in with OAuth and get a token that names a keyring of ledgers, with no
// account behind it. Stateless, so every request builds its own server and GET has no stream.
app.on(["GET", "DELETE"], "/mcp", c => c.body(null, 405))
app.post("/mcp", async c => {
	const token = c.req.header("authorization")?.match(/^Bearer ([0-9a-f]{64})$/)?.[1]
	if (!token) {
		const { origin } = new URL(c.req.url)
		c.header(
			"www-authenticate",
			`Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/api/mcp"`,
		)
		throw new HTTPException(401, { message: "Connect through OAuth first" })
	}

	// Ledgers are only ever added through the add_ledger tool, with their password
	return handleMcp(c.req.raw, c.env.DB, await hashKey(token), async (ledgerId, password) => {
		await limitTries(c)
		return checkLedgerPassword(c, ledgerId, unlockInput.parse({ password }).password)
	})
})

// Every ledger route below needs that ledger's cookie
app.use(`${LEDGER}/*`, async (c, next) => {
	const ledgerId = c.req.param("ledgerId")!
	const ledger = await c.env.DB.prepare(
		"SELECT id, title, icon, currency, version, access_key FROM ledgers WHERE id = ?",
	)
		.bind(ledgerId)
		.first<AppEnv["Variables"]["ledger"]>()
	if (!ledger) throw new HTTPException(404, { message: "This ledger doesn't exist" })
	if (getCookie(c, COOKIE + ledgerId) !== ledger.access_key) {
		throw new HTTPException(401, { message: "This ledger needs its password" })
	}

	c.set("ledger", ledger)
	await next()
})

app.get(LEDGER, async c => {
	// Phones poll this route, so an unchanged ledger costs one row and no body
	const { version, access_key, ...rest } = c.get("ledger")
	const etag = `"${c.env.VERSION.id}-${version}"`
	c.header("etag", etag)
	c.header("cache-control", "private, no-cache")
	if (c.req.header("if-none-match")?.replace("W/", "") === etag) return c.body(null, 304)

	return c.json(await loadLedger(c.env.DB, rest))
})

app.put(LEDGER, async c => {
	const { ledgerId } = c.req.param()
	const { password, people, ...ledger } = ledgerInput.parse(await c.req.json())

	const kept = JSON.stringify(people.map(p => p.id))
	const { results: removed } = await c.env.DB.prepare(
		`SELECT name FROM people WHERE ledger_id = ?
		AND id NOT IN (SELECT value FROM json_each(?)) ORDER BY position`,
	)
		.bind(ledgerId, kept)
		.all<{ name: string }>()

	const accessKey = password ? newAccessKey() : null
	const passwordHash = password ? await hashPassword(password) : null
	await write(c.env.DB, ledgerId, async () => {
		const current = await c.env.DB.prepare("SELECT currency FROM ledgers WHERE id = ?")
			.bind(ledgerId)
			.first<string>("currency")
		if (ledger.currency !== current) {
			const inUse = await c.env.DB.prepare(
				`SELECT 1 FROM records WHERE ledger_id = ?1
			UNION ALL SELECT 1 FROM settlements WHERE ledger_id = ?1 LIMIT 1`,
			)
				.bind(ledgerId)
				.first()
			if (inUse) {
				throw new HTTPException(409, {
					message: "The currency is locked once a ledger has entries",
				})
			}
		}

		return [
			c.env.DB.prepare(
				`UPDATE ledgers SET title = ?, icon = ?, currency = ?,
				password_hash = coalesce(?, password_hash),
				access_key = coalesce(?, access_key)
			WHERE id = ?`,
			).bind(ledger.title, ledger.icon, ledger.currency, passwordHash, accessKey, ledgerId),
			c.env.DB.prepare(
				`DELETE FROM people WHERE ledger_id = ?
			AND id NOT IN (SELECT value FROM json_each(?))`,
			).bind(ledgerId, kept),
			...people.map((person, position) =>
				upsert(c.env.DB, "people", { ...person, ledger_id: ledgerId, position }),
			),
		]
	})
	if (accessKey) setAccessCookie(c, ledgerId, accessKey)
	if (removed.length) {
		notify(
			c.env.DB,
			callerOf(c),
			ledgerId,
			{},
			(_, actor) => `${actor} removed ${removed.map(p => p.name).join(", ")}`,
		)
	}
	return c.body(null, 204)
})

app.put(`${LEDGER}/records/:id{[0-9a-f-]{36}}`, async c => {
	const { ledgerId, id } = c.req.param()
	const body = await c.req.json()
	const { expected = null, ledger_currency } = z
		.object({ expected: recordInput.nullish(), ledger_currency: z.string().optional() })
		.parse(body)
	const input = recordInput.parse(body)
	await saveRecord(c.env.DB, callerOf(c), ledgerId, id, input, expected, ledger_currency)
	return c.body(null, 204)
})

app.put(`${LEDGER}/settlements/:id{[0-9a-f-]{36}}`, async c => {
	const { ledgerId, id } = c.req.param()
	const body = await c.req.json()
	const input = settlementInput.parse(body)
	const { basis } = z.object({ basis: z.string().optional() }).parse(body)
	await saveSettlement(c.env.DB, callerOf(c), ledgerId, id, input, basis)
	return c.body(null, 204)
})

// Only the person who received a settlement can say whether it arrived
app.put(`${LEDGER}/settlements/:id{[0-9a-f-]{36}}/receipt`, async c => {
	const { ledgerId, id } = c.req.param()
	const input = receiptInput.parse(await c.req.json())
	await saveReceipt(c.env.DB, callerOf(c), ledgerId, id, input)
	return c.body(null, 204)
})

// Only the person who paid can delete a settlement, so everyone else asks them through this
app.on(["PUT", "DELETE"], `${LEDGER}/settlements/:id{[0-9a-f-]{36}}/removal`, async c => {
	const { ledgerId, id } = c.req.param() as Record<"ledgerId" | "id", string>
	await requestRemoval(c.env.DB, callerOf(c), ledgerId, id, c.req.method === "PUT")
	return c.body(null, 204)
})

app.delete(`${LEDGER}/:table{records|settlements}/:id`, async c => {
	const { ledgerId, table, id } = c.req.param() as Record<"ledgerId" | "id", string> & {
		table: "records" | "settlements"
	}

	await deleteEntry(c.env.DB, callerOf(c), table, ledgerId, id)
	return c.body(null, 204)
})

app.put(`${LEDGER}/push-subscription`, async c => {
	const { ledgerId } = c.req.param()
	const { endpoint, keys, person_id } = pushSubscriptionInput.parse(await c.req.json())
	await checkBelongs(c.env.DB, ledgerId, "people", [person_id])

	await c.env.DB.prepare(
		`INSERT INTO push_subscriptions
			(endpoint, ledger_id, person_id, p256dh, auth, access_key, created_at)
		VALUES (?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT (endpoint, ledger_id) DO UPDATE SET person_id = excluded.person_id,
			p256dh = excluded.p256dh, auth = excluded.auth, access_key = excluded.access_key`,
	)
		.bind(
			endpoint,
			ledgerId,
			person_id,
			keys.p256dh,
			keys.auth,
			c.get("ledger").access_key,
			Date.now(),
		)
		.run()
	return c.body(null, 204)
})

app.delete(`${LEDGER}/push-subscription`, async c => {
	const { endpoint } = pushSubscriptionInput.pick({ endpoint: true }).parse(await c.req.json())
	await c.env.DB.prepare("DELETE FROM push_subscriptions WHERE endpoint = ? AND ledger_id = ?")
		.bind(endpoint, c.req.param("ledgerId"))
		.run()
	return c.body(null, 204)
})

app.put(`${LEDGER}/images/:id{[0-9a-f-]{36}}`, async c => {
	const { ledgerId, id } = c.req.param()
	const data = await c.req.text()

	// Base64 of the bytes every JPEG starts with
	if (!data.startsWith("/9j/")) throw new HTTPException(400, { message: "That isn't a photo" })
	if (data.length > MAX_IMAGE_LENGTH) {
		throw new HTTPException(413, { message: "That photo is too large" })
	}

	await c.env.DB.prepare(
		`INSERT INTO images (id, ledger_id, created_at, data) VALUES (?, ?, ?, ?)
		ON CONFLICT (id) DO NOTHING`,
	)
		.bind(id, ledgerId, Date.now(), data)
		.run()
	return c.body(null, 204)
})

app.get(`${LEDGER}/images/:id`, async c => {
	const { ledgerId, id } = c.req.param()
	const data = await c.env.DB.prepare("SELECT data FROM images WHERE id = ? AND ledger_id = ?")
		.bind(id, ledgerId)
		.first<string>("data")
	if (!data) throw new HTTPException(404, { message: "This photo doesn't exist" })

	return c.body(Uint8Array.fromBase64(data), 200, {
		"content-type": "image/jpeg",
		"cache-control": "private, max-age=31536000, immutable",
		"x-content-type-options": "nosniff",
	})
})

app.all("*", c => c.json({ error: "Not found" }, 404))

function callerOf(c: Context<AppEnv>): Caller {
	return {
		origin: new URL(c.req.url).origin,
		personId: c.req.header("x-person-id") ?? null,
		fallbackName: "Someone",
	}
}

async function limitTries(c: Context<AppEnv>) {
	const ip = c.req.header("cf-connecting-ip") ?? "local"
	const { success } = await c.env.LOGIN_LIMITER.limit({ key: ip })
	if (!success) throw new HTTPException(429, { message: "Too many tries, wait a minute" })
}

async function unlock(c: Context<AppEnv>, ledgerId: string, password: string) {
	const { access_key } = await checkLedgerPassword(c, ledgerId, password)
	setAccessCookie(c, ledgerId, access_key)
	return c.body(null, 204)
}

async function checkLedgerPassword(c: Context<AppEnv>, ledgerId: string, password: string) {
	const ledger = await c.env.DB.prepare(
		"SELECT id, title, icon, currency, password_hash, access_key FROM ledgers WHERE id = ?",
	)
		.bind(ledgerId)
		.first<
			Omit<LedgerSummary, "people"> & {
				password_hash: string | null
				access_key: string | null
			}
		>()
	if (!ledger) throw new HTTPException(404, { message: "This ledger doesn't exist" })
	const { password_hash, access_key, ...summary } = ledger
	if (!access_key || !password_hash || !(await checkPassword(password, password_hash))) {
		throw new HTTPException(401, { message: "Wrong password" })
	}

	return { ...summary, access_key }
}

function setAccessCookie(c: Context<AppEnv>, ledgerId: string, accessKey: string) {
	setCookie(c, COOKIE + ledgerId, accessKey, {
		httpOnly: true,
		maxAge: 60 * 60 * 24 * 365,
		path: "/api/ledgers",
		sameSite: "Lax",
		secure: new URL(c.req.url).protocol === "https:",
	})
}

export default root
