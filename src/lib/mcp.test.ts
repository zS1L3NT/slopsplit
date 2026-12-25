import { beforeEach, expect, test, vi } from "vitest"
import { d1, openDatabase } from "@/lib/test-database"
import { balancesOf, basisOf } from "~/ledger"
import type { Ledger } from "~/schemas"

vi.mock("../../worker/notifications", () => ({ notify: () => null }))

// Loaded by name, because the Worker is type checked with settings of its own
const { default: worker } = await vi.importActual<{
	default: { fetch: (request: Request, env: unknown) => Promise<Response> }
}>("../../worker/index")

// Workers have this already, and Node only since version 25
Uint8Array.prototype.toHex ??= function () {
	return [...this].map(byte => byte.toString(16).padStart(2, "0")).join("")
}

const LEDGER = crypto.randomUUID()
const people = ["Ann", "Ben", "Cat"].map(name => ({ id: crypto.randomUUID() as string, name }))
const [ann, ben] = people.map(p => p.id) as [string, string]
const date = "2026-12-26"

let db: ReturnType<typeof openDatabase>

beforeEach(async () => {
	db = openDatabase()
	db.prepare(
		`INSERT INTO ledgers (id, title, icon, currency, password_hash, access_key, created_at)
		VALUES (?, 'Trip', '✈️', 'KRW', '', 'key', 0)`,
	).all(LEDGER)
	for (const [position, { id, name }] of people.entries()) {
		db.prepare("INSERT INTO people (id, ledger_id, name, position) VALUES (?, ?, ?, ?)").all(
			id,
			LEDGER,
			name,
			position,
		)
		const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(tokenOf(name)))
		db.prepare(
			`INSERT INTO keyring_ledgers (keyring_id, ledger_id, access_key, created_at, person_id)
			VALUES (?, ?, 'key', 0, ?)`,
		).all(new Uint8Array(hash).toHex(), LEDGER, id)
	}
	await call("Ann", "add_record", { title: "Dinner", amount: "30000", payer: "me", date })
})

test("every amount it suggests can be added, and then nothing is left", async () => {
	expect(await call("Ben", "settle_up")).toContain("Ben pays Ann ₩10,000 for 1 record")
	await call("Ben", "add_settlement", { from: "me", to: "Ann", amount: "4000", date })
	expect(await call("Ben", "settle_up")).toContain("Ben pays Ann ₩6,000 for 1 record")

	expect(await call("Ben", "add_settlement", { from: "me", to: "Ann", date })).toContain("Added")
	expect(await call("Ben", "get_balances")).toContain("Ben is settled up")
	expect(await call("Ben", "settle_up")).not.toContain("Ben pays")
})

test("an amount it suggested earlier isn't added once someone settled it in the app", async () => {
	const [dinner] = (await ledger()).records
	const saved = await send(
		`/api/ledgers/${LEDGER}/settlements/${crypto.randomUUID()}`,
		"PUT",
		ann,
		{
			title: "Cash",
			icon: "💸",
			amount: 10000,
			currency: "KRW",
			rate: 1,
			date,
			time: null,
			from_id: ben,
			to_id: ann,
			records: [{ record_id: dinner!.id, amount: 10000 }],
			image_id: null,
			basis: basisOf(await ledger(), ben, ann),
		},
	)
	expect(saved.status).toBe(204)

	const again = { from: "me", to: "Ann", amount: "10000", date }
	expect(await call("Ben", "add_settlement", again)).toContain("Nothing was added")
	// Even when they insist that it isn't the same money, it asks about giving too much
	const repeat = { ...again, repeat: true }
	expect(await call("Ben", "add_settlement", repeat)).toContain("only owes Ann ₩0 now")
	expect(balancesOf(await ledger())[ben]).toBe(0)
})

test("the same foreign money at another rate isn't added twice", async () => {
	const usd = { from: "me", to: "Ann", amount: "3", currency: "USD", date }
	expect(await call("Ben", "add_settlement", { ...usd, rate: 1400 })).toContain("Added")
	expect(await call("Ben", "add_settlement", { ...usd, rate: 1401 })).toContain(
		"Nothing was added",
	)
	expect(balancesOf(await ledger())[ben]).toBe(-5800)
})

test("more than what is owed is only added when the user says so", async () => {
	const extra = { from: "me", to: "Ann", amount: "12000", date }
	expect(await call("Ben", "add_settlement", extra)).toContain("only owes Ann ₩10,000 now")
	expect(await call("Ben", "add_settlement", { ...extra, more_than_owed: true })).toContain(
		"Added",
	)
	expect(await call("Ben", "settle_up")).toContain("Ann pays Ben ₩2,000 that isn't for a record")
})

const tokenOf = (name: string) => name.toLowerCase().charCodeAt(0).toString(16).repeat(32)

const send = (path: string, method: string, as?: string, body?: object, headers = {}) =>
	worker.fetch(
		withCookie(
			new Request(`http://localhost${path}`, {
				method,
				headers: { ...(as && { "x-person-id": as }), ...headers },
				body: body && JSON.stringify(body),
			}),
		),
		{ DB: d1(db), VERSION: { id: "test" } },
	)

const withCookie = (request: Request) => {
	const headers = new Headers(request.headers)
	headers.set("cookie", `ledger_${LEDGER}=key`)
	return new Request(request, { headers })
}

const ledger = async () => (await send(`/api/ledgers/${LEDGER}`, "GET")).json() as Promise<Ledger>

/** What a tool answers when this person's assistant calls it. */
async function call(name: string, tool: string, input: object = {}) {
	const body = {
		jsonrpc: "2.0",
		id: 1,
		method: "tools/call",
		params: { name: tool, arguments: input },
	}
	const reply = await send("/api/mcp", "POST", undefined, body, {
		authorization: `Bearer ${tokenOf(name)}`,
		"content-type": "application/json",
		accept: "application/json, text/event-stream",
	})
	const { result } = (await reply.json()) as { result: { content: { text: string }[] } }
	return result.content[0]!.text
}
