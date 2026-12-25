import { type Context, Hono } from "hono"
import { getCookie, setCookie } from "hono/cookie"
import { HTTPException } from "hono/http-exception"
import { z } from "zod"
import {
	type LedgerSummary,
	ledgerInput,
	newLedgerInput,
	recordInput,
	transferInput,
	unlockInput,
} from "~/schemas"
import { checkPassword, hashPassword, newAccessKey } from "./passwords"

const COOKIE = "ledger_"
const LEDGER = "/ledgers/:ledgerId{[0-9a-f-]{36}}"
const MAX_IMAGE_LENGTH = 1_000_000

type AppEnv = {
	Bindings: Env
	Variables: {
		ledger: Omit<LedgerSummary, "people"> & { version: number; access_key: string | null }
	}
}

const app = new Hono<AppEnv>().basePath("/api")

app.onError((error, c) => {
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
	const { ledgerId } = c.req.param()

	// Phones poll this route, so an unchanged ledger costs one row and no body
	const { version, access_key, ...rest } = c.get("ledger")
	const etag = `"${c.env.VERSION.id}-${version}"`
	c.header("etag", etag)
	c.header("cache-control", "private, no-cache")
	if (c.req.header("if-none-match")?.replace("W/", "") === etag) return c.body(null, 304)

	const [people, records, splits, transfers] = await c.env.DB.batch<Record<string, unknown>>(
		[
			"SELECT id, name FROM people WHERE ledger_id = ? ORDER BY position",
			"SELECT * FROM records WHERE ledger_id = ?",
			`SELECT record_splits.* FROM record_splits
			JOIN records ON records.id = record_splits.record_id
			WHERE records.ledger_id = ?`,
			"SELECT * FROM transfers WHERE ledger_id = ?",
		].map(sql => c.env.DB.prepare(sql).bind(ledgerId)),
	)

	const splitsByRecord = Map.groupBy(splits!.results, s => s.record_id)
	return c.json({
		...rest,
		people: people!.results,
		records: records!.results.map(({ ledger_id, ...record }) => ({
			...record,
			splits: (splitsByRecord.get(record.id) ?? []).map(({ person_id, value }) => ({
				person_id,
				value,
			})),
		})),
		transfers: transfers!.results.map(({ ledger_id, ...transfer }) => transfer),
	})
})

app.put(LEDGER, async c => {
	const { ledgerId } = c.req.param()
	const { password, people, ...ledger } = ledgerInput.parse(await c.req.json())

	if (ledger.currency !== c.get("ledger").currency) {
		const inUse = await c.env.DB.prepare(
			`SELECT 1 FROM records WHERE ledger_id = ?1
			UNION ALL SELECT 1 FROM transfers WHERE ledger_id = ?1 LIMIT 1`,
		)
			.bind(ledgerId)
			.first()
		if (inUse) {
			throw new HTTPException(409, {
				message: "The currency is locked once a ledger has entries",
			})
		}
	}

	const accessKey = password ? newAccessKey() : null
	await c.env.DB.batch([
		c.env.DB.prepare(
			`UPDATE ledgers SET title = ?, icon = ?, currency = ?,
				password_hash = coalesce(?, password_hash),
				access_key = coalesce(?, access_key), version = version + 1
			WHERE id = ?`,
		).bind(
			ledger.title,
			ledger.icon,
			ledger.currency,
			password ? await hashPassword(password) : null,
			accessKey,
			ledgerId,
		),
		c.env.DB.prepare(
			`DELETE FROM people WHERE ledger_id = ?
			AND id NOT IN (SELECT value FROM json_each(?))`,
		).bind(ledgerId, JSON.stringify(people.map(p => p.id))),
		...people.map((person, position) =>
			upsert(c.env.DB, "people", { ...person, ledger_id: ledgerId, position }),
		),
	])
	if (accessKey) setAccessCookie(c, ledgerId, accessKey)
	return c.body(null, 204)
})

app.put(`${LEDGER}/records/:id{[0-9a-f-]{36}}`, async c => {
	const { ledgerId, id } = c.req.param()
	const { splits, ...record } = recordInput.parse(await c.req.json())

	await checkNotElsewhere(c, "records", id)
	await checkBelongs(c, "people", [record.payer_id, ...splits.map(s => s.person_id)])
	await checkBelongs(c, "images", [record.image_id])

	await c.env.DB.batch([
		deleteImage(c.env.DB, "records", ledgerId, id, record.image_id),
		upsert(c.env.DB, "records", { id, ledger_id: ledgerId, ...record, created_at: Date.now() }),
		c.env.DB.prepare("DELETE FROM record_splits WHERE record_id = ?").bind(id),
		...splits.map(split =>
			c.env.DB.prepare(
				"INSERT INTO record_splits (record_id, person_id, value) VALUES (?, ?, ?)",
			).bind(id, split.person_id, split.value),
		),
		bumpVersion(c.env.DB, ledgerId),
	])
	return c.body(null, 204)
})

app.put(`${LEDGER}/transfers/:id{[0-9a-f-]{36}}`, async c => {
	const { ledgerId, id } = c.req.param()
	const transfer = transferInput.parse(await c.req.json())

	await checkNotElsewhere(c, "transfers", id)
	await checkBelongs(c, "people", [transfer.from_id, transfer.to_id])
	await checkBelongs(c, "records", [transfer.record_id])
	await checkBelongs(c, "images", [transfer.image_id])

	await c.env.DB.batch([
		deleteImage(c.env.DB, "transfers", ledgerId, id, transfer.image_id),
		upsert(c.env.DB, "transfers", {
			id,
			ledger_id: ledgerId,
			...transfer,
			created_at: Date.now(),
		}),
		bumpVersion(c.env.DB, ledgerId),
	])
	return c.body(null, 204)
})

app.delete(`${LEDGER}/:table{records|transfers}/:id`, async c => {
	const { ledgerId, table, id } = c.req.param() as Record<"ledgerId" | "id", string> & {
		table: "records" | "transfers"
	}

	await c.env.DB.batch([
		deleteImage(c.env.DB, table, ledgerId, id, null),
		c.env.DB.prepare(`DELETE FROM ${table} WHERE id = ? AND ledger_id = ?`).bind(id, ledgerId),
		bumpVersion(c.env.DB, ledgerId),
	])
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

async function limitTries(c: Context<AppEnv>) {
	const ip = c.req.header("cf-connecting-ip") ?? "local"
	const { success } = await c.env.LOGIN_LIMITER.limit({ key: ip })
	if (!success) throw new HTTPException(429, { message: "Too many tries, wait a minute" })
}

async function unlock(c: Context<AppEnv>, ledgerId: string, password: string) {
	const ledger = await c.env.DB.prepare(
		"SELECT password_hash, access_key FROM ledgers WHERE id = ?",
	)
		.bind(ledgerId)
		.first<{ password_hash: string | null; access_key: string | null }>()
	if (!ledger) throw new HTTPException(404, { message: "This ledger doesn't exist" })
	if (
		!ledger.access_key ||
		!ledger.password_hash ||
		!(await checkPassword(password, ledger.password_hash))
	) {
		throw new HTTPException(401, { message: "Wrong password" })
	}

	setAccessCookie(c, ledgerId, ledger.access_key)
	return c.body(null, 204)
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

/** Column names come from the schemas in `shared`, never from the request. */
function upsert(db: D1Database, table: string, row: Record<string, string | number | null>) {
	const columns = Object.keys(row)
	const updates = columns.filter(c => !["id", "ledger_id", "created_at"].includes(c))

	return db
		.prepare(
			`INSERT INTO ${table} (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})
			ON CONFLICT (id) DO UPDATE SET ${updates.map(c => `${c} = excluded.${c}`).join(", ")}
			WHERE ${table}.ledger_id = excluded.ledger_id`,
		)
		.bind(...Object.values(row))
}

function bumpVersion(db: D1Database, ledgerId: string) {
	return db.prepare("UPDATE ledgers SET version = version + 1 WHERE id = ?").bind(ledgerId)
}

/** Deletes an entry's current image, unless it's the one being kept. */
function deleteImage(
	db: D1Database,
	table: "records" | "transfers",
	ledgerId: string,
	id: string,
	keepId: string | null,
) {
	return db
		.prepare(
			`DELETE FROM images WHERE id IS NOT ?
			AND id = (SELECT image_id FROM ${table} WHERE id = ? AND ledger_id = ?)`,
		)
		.bind(keepId, id, ledgerId)
}

/** Ids come from the client, so one could name an entry in another ledger. */
async function checkNotElsewhere(c: Context<AppEnv>, table: "records" | "transfers", id: string) {
	const ledgerId = await c.env.DB.prepare(`SELECT ledger_id FROM ${table} WHERE id = ?`)
		.bind(id)
		.first<string>("ledger_id")
	if (ledgerId && ledgerId !== c.req.param("ledgerId")) {
		throw new HTTPException(409, { message: "This belongs to another ledger" })
	}
}

async function checkBelongs(
	c: Context<AppEnv>,
	table: "people" | "records" | "images",
	ids: (string | null)[],
) {
	const unique = [...new Set(ids.filter(id => id !== null))]
	if (!unique.length) return

	const count = await c.env.DB.prepare(
		`SELECT count(*) AS count FROM ${table}
		WHERE ledger_id = ? AND id IN (SELECT value FROM json_each(?))`,
	)
		.bind(c.req.param("ledgerId"), JSON.stringify(unique))
		.first<number>("count")
	if (count !== unique.length) {
		throw new HTTPException(409, {
			message: "Someone changed this ledger, reload and try again",
		})
	}
}

export default app
