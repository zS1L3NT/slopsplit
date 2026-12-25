// @vitest-environment happy-dom
import { QueryClientProvider } from "@tanstack/react-query"
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { MemoryRouter } from "react-router"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"
import { App } from "@/app"
import { ledgerQuery, queryClient } from "@/lib/api"
import type { Ledger, LedgerRecord, RecordInput } from "~/schemas"

// The real form, API client, Worker and SQL, with only the network, notifications and D1 itself replaced
vi.mock("../../worker/notifications", () => ({ notify: () => null }))
vi.mock("~/rates", () => ({ fetchRate: async () => 1400 }))

// Loaded by name, because the Worker is type checked with settings of its own
const { default: worker } = await vi.importActual<{
	default: { fetch: (request: Request, env: unknown) => Promise<Response> }
}>("../../worker/index")

const NAMES = ["Ann", "Bob", "Cat", "Dan", "Eve"]
const LEDGER = crypto.randomUUID()
const RECORD = crypto.randomUUID()
const people = NAMES.map(name => ({ id: crypto.randomUUID() as string, name }))
const idOf = (name: string) => people.find(p => p.name === name)!.id

let db: ReturnType<typeof openDatabase>
let root: Root
/** Stands between the form and the Worker, to delay or lose what goes through. */
let network: (request: Request, send: () => Promise<Response>) => Promise<Response>

beforeEach(() => {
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
	}
	localStorage.setItem(`me:${LEDGER}`, idOf("Ann"))

	network = (_, send) => send()
	vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
	vi.stubGlobal("scrollTo", () => null)
	vi.stubGlobal("fetch", (path: string, init: RequestInit) => {
		const request = new Request(new URL(path, "http://localhost"), init)
		return network(request, () => send(request))
	})
})

afterEach(async () => {
	await act(async () => root?.unmount())
	document.body.innerHTML = ""
	queryClient.clear()
	vi.unstubAllGlobals()
})

describe("saving a record without touching its money", () => {
	const equal = { Ann: 10000, Bob: 10000, Cat: 10000, Dan: 10000, Eve: 10000 }
	const cases: [string, Partial<RecordInput>][] = [
		["equal amounts", { split_mode: "amount", splits: splits(equal) }],
		[
			"equal amounts with a remainder",
			{ amount: 1000, splits: splits({ Ann: 334, Bob: 333, Cat: 333 }) },
		],
		[
			"a remainder on someone else",
			{ amount: 1000, splits: splits({ Ann: 333, Bob: 333, Cat: 334 }) },
		],
		["uneven amounts", { splits: splits({ Ann: 30000, Cat: 19999, Eve: 1 }) }],
		["percent", { split_mode: "percent", splits: splits({ Bob: 3333, Cat: 3334, Dan: 3333 }) }],
		["one person at 100%", { split_mode: "percent", splits: splits({ Eve: 10000 }) }],
		["equal shares", { split_mode: "shares", splits: splits({ Ann: 1, Bob: 1, Eve: 1 }) }],
		["uneven shares", { split_mode: "shares", splits: splits({ Ann: 2, Bob: 1, Eve: 10 }) }],
		[
			"foreign currency",
			{ amount: 1234567, currency: "USD", rate: 0.000123, splits: splits({ Ann: 1234567 }) },
		],
		["a tiny rate", { currency: "VND", rate: 1.5e-7, splits: splits(equal) }],
		["income", { type: "income", payer_id: idOf("Dan"), splits: splits(equal) }],
		["no time", { time: null, splits: splits(equal) }],
	]

	test.each(cases)("%s", async (_, data) => {
		await store(record(data))
		const before = await stored()

		await openForm()
		await press("Save")
		expect(await stored()).toEqual(before)

		await openForm()
		await type("Title", "Renamed")
		await press("Save")
		expect(await stored()).toEqual({ ...before, title: "Renamed" })
	})

	test("a photo stays attached", async () => {
		const image_id = crypto.randomUUID()
		await send(
			new Request(`http://localhost/api/ledgers/${LEDGER}/images/${image_id}`, {
				method: "PUT",
				body: "/9j/4AAQ",
			}),
		)
		await store(record({ image_id, splits: splits(equal) }))
		const before = await stored()

		await openForm()
		await type("Title", "Renamed")
		await press("Save")
		expect(await stored()).toEqual({ ...before, title: "Renamed" })
		expect(before.image_id).toBe(image_id)
		expect(db.prepare("SELECT id FROM images").all()).toHaveLength(1)
	})

	test("someone who joins the ledger later stays out of old splits", async () => {
		await savePeople(people.slice(0, 4))
		await store(record({ splits: splits({ Ann: 12500, Bob: 12500, Cat: 12500, Dan: 12500 }) }))
		await savePeople(people)
		const before = await stored()

		await openForm()
		await type("Title", "Renamed")
		await press("Save")
		expect(await stored()).toEqual({ ...before, title: "Renamed" })
	})
})

describe("when someone else changes the record while its form is open", () => {
	const four = record({ splits: splits({ Ann: 12500, Bob: 12500, Cat: 12500, Dan: 12500 }) })
	const five = record({
		splits: splits({ Ann: 10000, Bob: 10000, Cat: 10000, Dan: 10000, Eve: 10000 }),
	})

	test("a new title keeps the person they added, once the page has caught up", async () => {
		await store(four)
		await openForm()
		await type("Title", "Renamed")

		await store(five)
		await poll()
		expect(isTicked("Eve")).toBe(true)
		await press("Save")
		expect(await stored()).toMatchObject({ ...five, title: "Renamed" })
	})

	test("a new title keeps the person they added, before the page has caught up", async () => {
		await store(four)
		await openForm()
		await type("Title", "Renamed")

		await store(five)
		await press("Save")
		expect(await stored()).toMatchObject({ ...five, title: "Renamed" })
	})

	test("their title survives a change to the split", async () => {
		await store(four)
		await openForm()
		await type("Amount", "100000")

		await store({ ...four, title: "Theirs" })
		await press("Save")
		expect(await stored()).toMatchObject({
			title: "Theirs",
			amount: 100000,
			splits: splits({ Ann: 25000, Bob: 25000, Cat: 25000, Dan: 25000 }),
		})
	})

	test("two different changes to the money are never saved without being shown", async () => {
		await store(four)
		await openForm()
		await type("Amount", "100000")

		await store(five)
		await press("Save")
		expect(await stored()).toMatchObject(five)
		expect(isTicked("Eve")).toBe(true)

		await press("Save")
		expect(await stored()).toMatchObject(five)
		expect(dialog()).toContain("Someone else changed this too")
		await press("Save anyway")
		expect(await stored()).toMatchObject({
			amount: 100000,
			splits: splits({ Ann: 20000, Bob: 20000, Cat: 20000, Dan: 20000, Eve: 20000 }),
		})
	})

	test("the server refuses a save made from an older copy", async () => {
		await store(four)
		const old = await stored()
		await store(five)

		const reply = await put({ ...four, title: "Renamed" }, old)
		expect(reply.status).toBe(409)
		expect(await stored()).toMatchObject(five)
		// Apps from before this check don't send the copy they started from
		expect((await put({ ...four, title: "Renamed" }, undefined)).status).toBe(409)
		expect(await stored()).toMatchObject(five)
	})

	test("a change to another entry at the same moment doesn't get in the way", async () => {
		await store(five)
		const [reply] = await Promise.all([
			put({ ...five, title: "Renamed" }, await stored()),
			api("PUT", `/ledgers/${LEDGER}/records/${crypto.randomUUID()}`, four),
		])
		expect(reply.status).toBe(204)
		expect(await stored()).toMatchObject({ ...five, title: "Renamed" })
	})
})

describe("when a save fails or is slow", () => {
	const uneven = record({ split_mode: "shares", splits: splits({ Ann: 2, Bob: 1, Eve: 1 }) })
	const isSave = (request: Request) => request.method === "PUT"

	test("pressing again after a failure saves the same thing", async () => {
		await store(uneven)
		await openForm()
		await type("Title", "Renamed")
		network = async (request, send) => (isSave(request) ? Promise.reject(new Error()) : send())
		await press("Save")
		expect(await stored()).toMatchObject(uneven)

		network = (_, send) => send()
		await press("Save")
		expect(await stored()).toMatchObject({ ...uneven, title: "Renamed" })
	})

	test("a lost reply doesn't turn the next try into someone else's change", async () => {
		await store(uneven)
		await openForm()
		await type("Amount", "90000")
		network = async (request, send) => {
			const reply = await send()
			if (isSave(request)) throw new Error("lost")
			return reply
		}
		await press("Save")
		expect(await stored()).toMatchObject({ ...uneven, amount: 90000 })

		network = (_, send) => send()
		await type("Amount", "95000")
		await press("Save")
		expect(dialog()).toBe("")
		expect(await stored()).toMatchObject({ ...uneven, amount: 95000 })
	})

	test("one press is enough, and shows what was saved even if reloading fails", async () => {
		await store(uneven)
		await openForm()
		await type("Title", "Renamed")
		let isSaved = false
		network = async (request, send) => {
			if (isSaved) throw new Error("offline")
			const reply = await send()
			isSaved = isSave(request)
			return reply
		}
		await press("Save")
		expect(document.querySelector("h1")?.textContent).toBe("Renamed")
	})

	test("one press is enough while the exchange rate is still loading", async () => {
		await openForm(`/ledgers/${LEDGER}/records/new`)
		await type("Title", "Taxi")
		await type("Amount", "50")
		await act(async () => {
			choose("Currency", "USD")
			button("Save").click()
		})
		await settle()
		expect((await readLedger()).records).toMatchObject([
			{ title: "Taxi", amount: 5000, currency: "USD", rate: 1400 },
		])
	})

	test("leaving during a slow save doesn't go back a second time", async () => {
		await store(uneven)
		await openForm()
		let finish: () => void = () => null
		network = async (request, send) => {
			if (isSave(request)) await new Promise<void>(resolve => (finish = resolve))
			return send()
		}
		await type("Title", "Renamed")
		await press("Save")
		await press("Back")
		expect(document.querySelector("h1")?.textContent).toBe("Dinner")
		await act(async () => finish())
		await settle()
		expect(document.querySelector("h1")?.textContent).toBe("Renamed")
	})
})

describe("opening the form", () => {
	const dinner = record({ split_mode: "shares", splits: splits({ Ann: 1, Bob: 1, Eve: 1 }) })

	test("twice with a double tap still takes one save to leave", async () => {
		await store(dinner)
		const edit = `/ledgers/${LEDGER}/records/${RECORD}/edit`
		await openForm(edit, [edit])
		await type("Title", "Renamed")
		await press("Save")
		expect(document.querySelector("h1")?.textContent).toBe("Renamed")
	})

	test("straight from another record's form shows the right record", async () => {
		const taxi = crypto.randomUUID()
		await store(dinner)
		await api("PUT", `/ledgers/${LEDGER}/records/${taxi}`, { ...dinner, title: "Taxi" })

		await openForm(undefined, [`/ledgers/${LEDGER}/records/${taxi}/edit`])
		expect(titleShown()).toBe("Dinner")
		await press("Back")
		expect(titleShown()).toBe("Taxi")
	})

	test("for a new record includes someone who joins while it's open", async () => {
		await savePeople(people.slice(0, 4))
		await openForm(`/ledgers/${LEDGER}/records/new`)
		await type("Title", "Taxi")
		await type("Amount", "50000")
		await savePeople(people)

		// The first press finds out about them, so they're shown before anything is saved
		await press("Save")
		expect((await readLedger()).records).toEqual([])
		expect(isTicked("Eve")).toBe(true)
		await press("Save")
		expect((await readLedger()).records[0]!.splits).toHaveLength(5)
	})
})

describe("taking someone out of a split", () => {
	const five = record({
		splits: splits({ Ann: 10000, Bob: 10000, Cat: 10000, Dan: 10000, Eve: 10000 }),
	})

	test("is only saved after agreeing to every share it changes", async () => {
		await store(five)
		await openForm()
		await act(async () => checkbox("Eve").click())
		expect(document.body.textContent).toContain("Split equally between 4, without Eve")

		await press("Save")
		expect(await stored()).toMatchObject(five)
		expect(dialog()).toContain("Take Eve out of the split?")
		expect(dialog()).toContain("₩10,000 → Not in it")
		expect(dialog()).toContain("₩10,000 → ₩12,500")

		await press("Go back")
		expect(await stored()).toMatchObject(five)

		await press("Save")
		await press("Save anyway")
		expect(await stored()).toMatchObject({
			splits: splits({ Ann: 12500, Bob: 12500, Cat: 12500, Dan: 12500 }),
		})
	})

	test("says so when they already settled, and leaves their settlement alone", async () => {
		await store(five)
		settleShare("Eve", 10000)
		await openForm()
		await act(async () => checkbox("Eve").click())
		await press("Save")

		expect(await stored()).toMatchObject(five)
		expect(dialog()).toContain("Already settled ₩10,000")
		await press("Save anyway")
		expect((await readLedger()).settlements).toMatchObject([
			{
				from_id: idOf("Eve"),
				amount: 10000,
				records: [{ record_id: RECORD, amount: 10000 }],
			},
		])
	})

	test("a settled share that changes size is shown too, but a new title isn't", async () => {
		await store(five)
		settleShare("Eve", 10000)
		await openForm()
		await type("Amount", "60000")
		await press("Save")
		expect(await stored()).toMatchObject(five)
		expect(dialog()).toContain("Change a settled share?")
		expect(dialog()).toContain("₩10,000 → ₩12,000")

		await openForm()
		await type("Title", "Renamed")
		await press("Save")
		expect(dialog()).toBe("")
		expect(await stored()).toMatchObject({ ...five, title: "Renamed" })
	})
})

function record(data: Partial<RecordInput>): RecordInput {
	return {
		type: "expense",
		title: "Dinner",
		icon: "🍛",
		amount: 50000,
		currency: "KRW",
		rate: 1,
		date: "2026-12-25",
		time: "19:40",
		payer_id: idOf("Ann"),
		split_mode: "amount",
		splits: [],
		image_id: null,
		...data,
	}
}

function splits(values: Record<string, number>) {
	return Object.entries(values).map(([name, value]) => ({ person_id: idOf(name), value }))
}

/** What the form's own requests go through, and what a friend's phone would send. */
async function send(request: Request) {
	const headers = new Headers(request.headers)
	headers.set("cookie", `ledger_${LEDGER}=key`)
	const body = request.method === "GET" ? undefined : await request.clone().text()
	const copy = new Request(request.url, { method: request.method, body })
	// Pages can't set cookies on a request, so the DOM would drop this one
	Object.defineProperty(copy, "headers", { value: headers })
	return worker.fetch(copy, { DB: d1(db), VERSION: { id: "test" } })
}

async function api(method: string, path: string, body?: object) {
	const reply = await send(
		new Request(`http://localhost/api${path}`, { method, body: body && JSON.stringify(body) }),
	)
	if (reply.status >= 500) throw new Error(await reply.text())
	return reply
}

const readLedger = async () => (await api("GET", `/ledgers/${LEDGER}`)).json() as Promise<Ledger>

async function stored() {
	const found = (await readLedger()).records.find(r => r.id === RECORD)
	const order = people.map(p => p.id)
	found?.splits.sort((a, b) => order.indexOf(a.person_id) - order.indexOf(b.person_id))
	return found as LedgerRecord
}

const put = (input: RecordInput, expected: RecordInput | null | undefined) =>
	api("PUT", `/ledgers/${LEDGER}/records/${RECORD}`, { ...input, expected })

async function store(input: RecordInput) {
	expect((await put(input, (await stored()) ?? null)).ok).toBe(true)
}

/** Straight into the database, because the app wants a screenshot with every settlement. */
function settleShare(name: string, amount: number) {
	const id = crypto.randomUUID()
	db.prepare(
		`INSERT INTO settlements
			(id, ledger_id, title, icon, amount, currency, rate, date, from_id, to_id, created_at)
		VALUES (?, ?, 'Cash', '💸', ?, 'KRW', 1, '2026-12-26', ?, ?, 1)`,
	).all(id, LEDGER, amount, idOf(name), idOf("Ann"))
	db.prepare(
		"INSERT INTO settlement_records (settlement_id, record_id, amount) VALUES (?, ?, ?)",
	).all(id, RECORD, amount)
	db.prepare("UPDATE ledgers SET version = version + 1").all()
}

async function savePeople(list: typeof people) {
	const { title, icon, currency } = await readLedger()
	const reply = await api("PUT", `/ledgers/${LEDGER}`, { title, icon, currency, people: list })
	expect(reply.ok).toBe(true)
}

/** Long enough for a save and the page change after it. */
const settle = () => act(async () => new Promise(resolve => setTimeout(resolve, 60)))

/** `before` is what the browser would go back to first. */
async function openForm(path = `/ledgers/${LEDGER}/records/${RECORD}/edit`, before: string[] = []) {
	await act(async () => root?.unmount())
	document.body.innerHTML = '<div id="root"></div>'
	queryClient.clear()
	queryClient.setQueryData(ledgerQuery(LEDGER).queryKey, await readLedger())
	root = createRoot(document.getElementById("root")!)
	window.history.replaceState({ idx: 1 }, "")

	const details = path.replace(/\/(edit|new)$/, "").replace(/\/records$/, "")
	await act(async () =>
		root.render(
			<QueryClientProvider client={queryClient}>
				<MemoryRouter initialEntries={[`/ledgers/${LEDGER}`, details, ...before, path]}>
					<App />
				</MemoryRouter>
			</QueryClientProvider>,
		),
	)
	await settle()
}

async function poll() {
	await act(async () => queryClient.refetchQueries(ledgerQuery(LEDGER)))
	await settle()
}

const button = (name: string) =>
	[...document.querySelectorAll("button")].find(
		b => b.textContent === name || b.getAttribute("aria-label") === name,
	)!
const checkbox = (name: string) =>
	[...document.querySelectorAll("label")]
		.find(l => l.textContent?.includes(name) && l.querySelector("[role=checkbox]"))!
		.querySelector<HTMLElement>("[role=checkbox]")!
const isTicked = (name: string) => checkbox(name).getAttribute("aria-checked") === "true"
const titleShown = () =>
	document.querySelector<HTMLInputElement>('input[aria-label="Title"]')?.value
const dialog = () => document.querySelector("[role=alertdialog]")?.textContent ?? ""

async function press(name: string) {
	await act(async () => button(name).click())
	await settle()
}

async function type(label: string, value: string) {
	await act(async () => change(`input[aria-label="${label}"]`, "input", value))
}

const choose = (label: string, value: string) =>
	change(`select[aria-label="${label}"]`, "change", value)

/** Sets it like a browser does, past React's own tracking of the value. */
function change(selector: string, event: string, value: string) {
	const element = document.querySelector<HTMLInputElement>(selector)!
	const { set } = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), "value")!
	set!.call(element, value)
	element.dispatchEvent(new Event(event, { bubbles: true }))
}

type Sqlite = {
	exec: (sql: string) => void
	prepare: (sql: string) => { all: (...values: unknown[]) => Record<string, unknown>[] }
}

/** An empty database with every migration applied. */
function openDatabase() {
	// Vite can't bundle this one, so it's asked for at run time
	const { process } = globalThis as unknown as {
		process: {
			getBuiltinModule: (id: string) => { DatabaseSync: new (path: string) => Sqlite }
		}
	}
	const { DatabaseSync } = process.getBuiltinModule("node:sqlite")

	const database = new DatabaseSync(":memory:")
	const migrations = import.meta.glob<string>("/migrations/*.sql", {
		query: "?raw",
		import: "default",
		eager: true,
	})
	for (const [, sql] of Object.entries(migrations).sort()) database.exec(sql)
	return database
}

/** The parts of D1 that the Worker uses. */
function d1(database: Sqlite) {
	const prepare = (sql: string, values: unknown[] = []) => {
		const all = () => ({ results: database.prepare(sql).all(...values) })
		return {
			bind: (...bound: unknown[]) => prepare(sql, bound),
			now: all,
			all: async () => all(),
			run: async () => all(),
			first: async (column?: string) => {
				const [row] = all().results
				return (column ? row?.[column] : row) ?? null
			},
		}
	}
	const batch = async (statements: ReturnType<typeof prepare>[]) => {
		database.exec("BEGIN")
		try {
			const results = statements.map(s => s.now())
			database.exec("COMMIT")
			return results
		} catch (error) {
			database.exec("ROLLBACK")
			throw error
		}
	}
	return { prepare: (sql: string) => prepare(sql), batch }
}
