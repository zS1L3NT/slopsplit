// @vitest-environment happy-dom
import { QueryClientProvider } from "@tanstack/react-query"
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { MemoryRouter } from "react-router"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"
import { App } from "@/app"
import { ledgerQuery, queryClient } from "@/lib/api"
import { d1, openDatabase } from "@/lib/test-database"
import { balancesOf } from "~/ledger"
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
	const { status } = await send(
		new Request(`http://localhost/api/ledgers/${LEDGER}${path}`, {
			method,
			headers: { "x-person-id": as },
			body: body && JSON.stringify(body),
		}),
	)
	return status
}

const settle = (as: string, id: string = SETTLEMENT, title = "Settlement") =>
	api(as, "PUT", `/settlements/${id}`, {
		...entry,
		title,
		amount: 10000,
		from_id: ben,
		to_id: ann,
		records: [{ record_id: RECORD, amount: 10000 }],
	})

const say = (as: string, answer: string) =>
	api(as, "PUT", `/settlements/${SETTLEMENT}/receipt`, { receipt: answer })

const ledger = async () =>
	(await send(new Request(`http://localhost/api/ledgers/${LEDGER}`))).json() as Promise<Ledger>
const receipt = async () => (await ledger()).settlements[0]!.receipt
const owed = async () => balancesOf(await ledger())[ben]

async function open(as: string) {
	await act(async () => root?.unmount())
	document.body.innerHTML = '<div id="root"></div>'
	localStorage.setItem(`me:${LEDGER}`, as)
	queryClient.clear()
	queryClient.setQueryData(ledgerQuery(LEDGER).queryKey, await ledger())
	root = createRoot(document.getElementById("root")!)
	await act(async () =>
		root!.render(
			<QueryClientProvider client={queryClient}>
				<MemoryRouter initialEntries={[`/ledgers/${LEDGER}/settlements/${SETTLEMENT}`]}>
					<App />
				</MemoryRouter>
			</QueryClientProvider>,
		),
	)
	await pause()
}

const button = (name: string) =>
	[...document.querySelectorAll("button")].find(b => b.textContent === name)

async function press(name: string) {
	await act(async () => button(name)!.click())
	await pause()
}

/** Long enough for a save and the reload after it. */
const pause = () => act(async () => new Promise(resolve => setTimeout(resolve, 60)))
