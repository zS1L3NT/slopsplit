// @vitest-environment happy-dom
import { QueryClientProvider } from "@tanstack/react-query"
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { MemoryRouter } from "react-router"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"
import { App } from "@/app"
import { ledgerQuery, queryClient } from "@/lib/api"
import { d1, openDatabase } from "@/lib/test-database"
import { balancesOf, basisOf } from "~/ledger"
import type { Ledger } from "~/schemas"

// The real pages, API client, Worker and SQL, with only notifications and D1 itself replaced
vi.mock("../../worker/notifications", () => ({ notify: () => null }))

// Loaded by name, because the Worker is type checked with settings of its own
const { default: worker } = await vi.importActual<{
	default: { fetch: (request: Request, env: unknown) => Promise<Response> }
}>("../../worker/index")

const LEDGER = crypto.randomUUID()
const RECORD = crypto.randomUUID()
const SETTLEMENT = crypto.randomUUID()
const people = ["Ann", "Ben", "Cat"].map(name => ({ id: crypto.randomUUID() as string, name }))
const [ann, ben, cat] = people.map(p => p.id) as [string, string, string]

let db: ReturnType<typeof openDatabase>
let root: Root | undefined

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
	}
	vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
	vi.stubGlobal("scrollTo", () => null)
	vi.stubGlobal("fetch", (path: string, init: RequestInit) =>
		send(new Request(new URL(path, "http://localhost"), init)),
	)

	await api(ann, "PUT", `/records/${RECORD}`, {
		...entry,
		type: "expense",
		payer_id: ann,
		split_mode: "shares",
		splits: people.map(p => ({ person_id: p.id, value: 1 })),
		expected: null,
	})
})

afterEach(async () => {
	await act(async () => root?.unmount())
	root = undefined
	document.body.innerHTML = ""
	queryClient.clear()
	vi.unstubAllGlobals()
})

describe("whether a settlement arrived", () => {
	test("it counts at once, and only one added by its receiver starts confirmed", async () => {
		expect(await settle(ben)).toBe(204)
		expect(await receipt()).toBe("unconfirmed")
		expect(await owed()).toBe(0)

		expect(await api(ben, "DELETE", `/settlements/${SETTLEMENT}`)).toBe(204)
		expect(await settle(ann)).toBe(204)
		expect(await receipt()).toBe("confirmed")
	})

	test("only the receiver can say, and can't take back that they got it", async () => {
		await settle(ben)
		expect(await say(ben, "confirmed")).toBe(403)
		expect(await say(cat, "disputed")).toBe(403)
		expect(await say(ann, "confirmed")).toBe(204)
		expect(await say(ann, "disputed")).toBe(409)
		expect(await api(ann, "DELETE", `/settlements/${SETTLEMENT}`)).toBe(403)
	})

	test("one that didn't arrive is owed again, and can still turn up", async () => {
		await settle(ben)
		await api(cat, "PUT", `/settlements/${SETTLEMENT}/removal`)
		expect(await say(ann, "disputed")).toBe(204)
		expect(await owed()).toBe(-10000)
		expect((await ledger()).settlements[0]!.removal_requested_at).toBeNull()

		expect(await settle(ben, crypto.randomUUID())).toBe(409)
		expect(await api(cat, "DELETE", `/settlements/${SETTLEMENT}`)).toBe(403)
		expect(await api(cat, "PUT", `/settlements/${SETTLEMENT}/removal`)).toBe(409)

		expect(await say(ann, "confirmed")).toBe(204)
		expect(await owed()).toBe(0)
	})

	test("either of the two can remove one that didn't arrive, to settle it again", async () => {
		for (const person of [ann, ben]) {
			await settle(ben)
			await say(ann, "disputed")
			expect(await api(person, "DELETE", `/settlements/${SETTLEMENT}`)).toBe(204)
		}
		expect(await settle(ben)).toBe(204)
	})

	test("changing the note leaves the answer alone", async () => {
		await settle(ben)
		await say(ann, "disputed")
		await settle(ann, SETTLEMENT, "Cash")
		expect(await receipt()).toBe("disputed")
	})

	test("the receiver answers on its page, and everyone else only sees the answer", async () => {
		await settle(ben)
		await open(ben)
		expect(document.body.textContent).toContain("Not confirmed yet")
		expect(button("Got it")).toBeUndefined()

		await open(ann)
		expect(button("Ask to remove")).toBeUndefined()
		await press("Didn't get this")
		expect(await receipt()).toBe("disputed")
		expect(document.body.textContent).toContain("You didn't get this")

		await press("Got it after all")
		expect(await receipt()).toBe("confirmed")
		expect(button("Ask to remove")).toBeDefined()
	})
})

describe("when two phones change the same thing", () => {
	const other = crypto.randomUUID()
	const cash = (as: string, id: string, seen: Ledger) =>
		api(as, "PUT", `/settlements/${id}`, {
			...entry,
			amount: 10000,
			from_id: ben,
			to_id: ann,
			records: [],
			basis: basisOf(seen, ben, ann),
		})

	test("a record is only settled once, even at the same moment", async () => {
		const both = await Promise.all([settle(ben), settle(ann, other)])
		expect(both.sort()).toEqual([204, 409])
		expect(await owed()).toBe(0)
	})

	test("the same part of a record is only settled once", async () => {
		const seen = await ledger()
		expect(await settle(ben, SETTLEMENT, "Cash", { amount: 4000, seen })).toBe(204)
		expect(await settle(ann, other, "Cash", { amount: 4000, seen })).toBe(409)
		expect(await owed()).toBe(-6000)
	})

	test("the same part is only settled once, even if the first didn't arrive", async () => {
		const seen = await ledger()
		await settle(ben, SETTLEMENT, "Cash", { amount: 3000, seen })
		expect(await say(ann, "disputed")).toBe(204)
		expect(await settle(ann, other, "Cash", { amount: 3000, seen })).toBe(409)
	})

	test("money that isn't for a record is only saved once too", async () => {
		const seen = await ledger()
		const both = await Promise.all([cash(ben, SETTLEMENT, seen), cash(ann, other, seen)])
		expect(both.sort()).toEqual([204, 409])
		expect(await owed()).toBe(0)
	})

	test("a settlement and a change to its record can't miss each other", async () => {
		const [before] = (await ledger()).records
		const cheaper = { ...before!, amount: 15000, expected: before }
		const [, saved] = await Promise.all([
			api(ann, "PUT", `/records/${RECORD}`, cheaper),
			settle(ben),
		])
		// Either it was settled first, or 10,000 is too much by now
		const { settlements } = await ledger()
		expect(settlements).toHaveLength(saved === 204 ? 1 : 0)
		expect(await owed()).toBe(saved === 204 ? 5000 : -5000)
	})

	test("confirming can't be undone by an answer sent at the same moment", async () => {
		await settle(ben)
		await Promise.all([say(ann, "confirmed"), say(ann, "disputed")])
		expect(await receipt()).toBe("confirmed")
	})

	test("saving again after a lost reply doesn't add another", async () => {
		expect(await settle(ben)).toBe(204)
		expect(await settle(ben)).toBe(204)
		expect((await ledger()).settlements).toHaveLength(1)
	})

	test("an old edit doesn't bring back a settlement that was removed", async () => {
		await settle(ben)
		const [old] = (await ledger()).settlements
		expect(await api(ben, "DELETE", `/settlements/${SETTLEMENT}`)).toBe(204)
		const edit = { ...old, title: "New note" }
		expect(await api(ann, "PUT", `/settlements/${SETTLEMENT}`, edit)).toBe(409)
		expect((await ledger()).settlements).toEqual([])
	})
})

describe("what the pages ask for", () => {
	const page = async (as: string, path: string) => {
		await open(as, path)
		return document.body.textContent!
	}

	test("is only what is left, after cash and a typo", async () => {
		const records = [RECORD, crypto.randomUUID(), crypto.randomUUID()]
		for (const id of records.slice(1)) {
			const [dinner] = (await ledger()).records
			await api(ann, "PUT", `/records/${id}`, { ...dinner, expected: null })
		}
		const basis = basisOf(await ledger(), ben, ann)
		const cash = { ...entry, amount: 30000, from_id: ben, to_id: ann, records: [] }
		const saved = { ...cash, basis }
		expect(await api(ben, "PUT", `/settlements/${SETTLEMENT}`, saved)).toBe(204)
		expect(await page(ben, "/balances")).not.toContain("You pay Ann")

		const before = (await ledger()).records.find(r => r.id === RECORD)!
		const fixed = { ...before, amount: 30300, expected: before }
		expect(await api(ann, "PUT", `/records/${RECORD}`, fixed)).toBe(204)

		const balances = await page(ben, "/balances")
		expect(balances).toContain("You owe₩100")
		expect(balances).toContain("You pay Ann₩100 · 1 record")
		expect(await page(ben, "/settlements/new")).toContain("Settles 1 record")
		expect(await page(ben, "")).toContain("You owe ₩100")
	})

	test("is worked out again when an old link is opened", async () => {
		const link = `/settlements/new?from=${ben}&to=${ann}&for=all`
		await open(ben, link)
		expect(document.querySelector<HTMLInputElement>("#amount")?.value).toBe("10000")

		expect(await settle(ann)).toBe(204)
		await open(ben, link)
		expect(document.querySelector<HTMLInputElement>("#amount")?.value).toBe("")
	})

	test("is never an amount that was settled before the page loaded", async () => {
		await open(ben, "/balances")
		// This phone still has the ledger from before
		expect(await settle(ann)).toBe(204)
		await act(async () => link("Settle").click())
		await pause()
		expect(document.querySelector<HTMLInputElement>("#amount")?.value ?? "").toBe("")
	})

	test("is checked again when someone settles it while the form is open", async () => {
		await open(ben, `/settlements/new?from=${ben}&to=${ann}`)
		expect(document.body.textContent).toContain("Settles 1 record")
		expect(await settle(ann)).toBe(204)
		await act(async () => queryClient.refetchQueries(ledgerQuery(LEDGER)))
		await pause()
		expect(button("Save")).toBeUndefined()

		await press("Check what's left")
		expect(document.body.textContent).toContain("No records are open between these two")
	})

	test("says so when it's more than what is owed, also when that's nothing", async () => {
		await settle(ben)
		await open(ben, `/settlements/new?from=${ben}&to=${ann}`)
		const input = document.querySelector<HTMLInputElement>("#amount")!
		const { set } = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!
		await act(async () => {
			set!.call(input, "10000")
			input.dispatchEvent(new Event("input", { bubbles: true }))
		})
		expect(document.body.textContent).toContain("₩10,000 more than You owe")
	})

	test("is looked up again before it's copied", async () => {
		const copied: string[] = []
		vi.stubGlobal(
			"ClipboardItem",
			class {
				data: Record<string, Promise<Blob>>
				constructor(data: Record<string, Promise<Blob>>) {
					this.data = data
				}
			},
		)
		vi.spyOn(navigator, "clipboard", "get").mockReturnValue({
			write: async ([item]: { data: Record<string, Promise<Blob>> }[]) => {
				copied.push(await (await item!.data["text/plain"]!).text())
			},
		} as unknown as Clipboard)
		const copy = async () => {
			await act(async () =>
				document.querySelector<HTMLElement>('[aria-label="Copy amount"]')!.click(),
			)
			await pause()
		}

		await open(ben, `/records/${RECORD}`)
		await copy()
		expect(copied).toEqual(["10000"])

		await open(ben, `/records/${RECORD}`)
		expect(await settle(ann)).toBe(204)
		await copy()
		expect(copied).toEqual(["10000"])
	})

	test("isn't kept when the person changes", async () => {
		await open(ben, `/settlements/new?from=${ben}&to=${ann}&for=all`)
		const amount = () => document.querySelector<HTMLInputElement>("#amount")?.value
		expect(amount()).toBe("10000")
		const select = document.querySelector<HTMLSelectElement>('select[aria-label="To"]')!
		await act(async () => {
			select.value = cat
			select.dispatchEvent(new Event("change", { bubbles: true }))
		})
		expect(amount()).toBe("")
	})

	test("includes a refund for someone who settled and was taken out", async () => {
		await settle(ben)
		const [before] = (await ledger()).records
		const without = { ...before!, splits: before!.splits.filter(s => s.person_id !== ben) }
		const saved = { ...without, expected: before }
		expect(await api(ann, "PUT", `/records/${RECORD}`, saved)).toBe(204)

		expect(await page(ben, "/balances")).toContain("Ann pays you₩10,000 · 1 record")
		expect(await page(ann, `/records/${RECORD}`)).toContain("overpaid by ₩10,000")
	})

	test("can be saved as it is, also when it isn't for a record", async () => {
		await settle(ben)
		await api(ann, "DELETE", `/records/${RECORD}`)
		expect(await page(ann, "/balances")).toContain("You pay Ben₩10,000 · not for a record")

		await open(ann, "/settlements/new")
		await press("Save")
		expect(Object.values(balancesOf(await ledger()))).toEqual([0, 0, 0])
	})
})

test("nothing from before the ledger's currency changed is saved", async () => {
	const empty = await api(ann, "DELETE", `/records/${RECORD}`)
	expect(empty).toBe(204)
	const before = await ledger()
	const { title, icon } = before
	expect(await api(cat, "PUT", "", { title, icon, currency: "USD", people })).toBe(204)

	const cash = { ...entry, from_id: ben, to_id: ann, records: [] }
	const basis = basisOf(before, ben, ann)
	expect(await api(ben, "PUT", `/settlements/${SETTLEMENT}`, { ...cash, basis })).toBe(409)
	expect((await ledger()).settlements).toEqual([])

	const late = { ...entry, type: "expense", payer_id: ann, split_mode: "shares" }
	const splits = people.map(p => ({ person_id: p.id, value: 1 }))
	expect(await api(ann, "PUT", `/records/${RECORD}`, { ...late, splits })).toBe(409)
	expect((await ledger()).records).toEqual([])
})

test("a rate that would stop the ledger from opening isn't saved", async () => {
	const [before] = (await ledger()).records
	for (const wrong of [{ currency: "SGD", rate: 1e306 }, { rate: 2 }]) {
		const edited = { ...before!, ...wrong, expected: before }
		expect(await api(ann, "PUT", `/records/${RECORD}`, edited)).toBe(400)
	}
	expect(await owed()).toBe(-10000)
})

const entry = {
	title: "Dinner",
	icon: "🍛",
	amount: 30000,
	currency: "KRW",
	rate: 1,
	date: "2026-12-25",
	time: null,
	image_id: null,
}

async function send(request: Request) {
	const headers = new Headers(request.headers)
	headers.set("cookie", `ledger_${LEDGER}=key`)
	const body = request.method === "GET" ? undefined : await request.clone().text()
	const copy = new Request(request.url, { method: request.method, body })
	// Pages can't set cookies on a request, so the DOM would drop this one
	Object.defineProperty(copy, "headers", { value: headers })
	return worker.fetch(copy, { DB: d1(db), VERSION: { id: "test" } })
}

async function api(as: string, method: string, path: string, body?: object) {
	const isRecord = path.startsWith("/records/")
	const { status } = await send(
		new Request(`http://localhost/api/ledgers/${LEDGER}${path}`, {
			method,
			headers: { "x-person-id": as },
			body: body && JSON.stringify(isRecord ? { ledger_currency: "KRW", ...body } : body),
		}),
	)
	return status
}

/** `seen` is the ledger as it was when this person opened the form. */
const settle = async (
	as: string,
	id: string = SETTLEMENT,
	title = "Settlement",
	{ amount = 10000, seen }: { amount?: number; seen?: Ledger } = {},
) =>
	api(as, "PUT", `/settlements/${id}`, {
		...entry,
		title,
		amount,
		from_id: ben,
		to_id: ann,
		records: [{ record_id: RECORD, amount }],
		basis: basisOf(seen ?? (await ledger()), ben, ann),
	})

const say = (as: string, answer: string) =>
	api(as, "PUT", `/settlements/${SETTLEMENT}/receipt`, { receipt: answer })

const ledger = async () =>
	(await send(new Request(`http://localhost/api/ledgers/${LEDGER}`))).json() as Promise<Ledger>
const receipt = async () => (await ledger()).settlements[0]!.receipt
const owed = async () => balancesOf(await ledger())[ben]

async function open(as: string, path = `/settlements/${SETTLEMENT}`) {
	await act(async () => root?.unmount())
	document.body.innerHTML = '<div id="root"></div>'
	localStorage.setItem(`me:${LEDGER}`, as)
	queryClient.clear()
	queryClient.setQueryData(ledgerQuery(LEDGER).queryKey, await ledger())
	root = createRoot(document.getElementById("root")!)
	await act(async () =>
		root!.render(
			<QueryClientProvider client={queryClient}>
				<MemoryRouter initialEntries={[`/ledgers/${LEDGER}${path}`]}>
					<App />
				</MemoryRouter>
			</QueryClientProvider>,
		),
	)
	await pause()
}

const link = (name: string) =>
	[...document.querySelectorAll("a")].find(a => a.textContent === name)!
const button = (name: string) =>
	[...document.querySelectorAll("button")].find(b => b.textContent === name)

async function press(name: string) {
	await act(async () => button(name)!.click())
	await pause()
}

/** Long enough for a save and the reload after it. */
const pause = () => act(async () => new Promise(resolve => setTimeout(resolve, 60)))
