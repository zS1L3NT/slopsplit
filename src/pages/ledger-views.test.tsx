// @vitest-environment happy-dom
import { QueryClientProvider } from "@tanstack/react-query"
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { MemoryRouter } from "react-router"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"
import { App } from "@/app"
import { ledgerQuery, queryClient } from "@/lib/api"
import type { Ledger, LedgerRecord, Settlement } from "~/schemas"

const LEDGER = crypto.randomUUID()
const [ann, ben, cat, dan] = [
	crypto.randomUUID(),
	crypto.randomUUID(),
	crypto.randomUUID(),
	crypto.randomUUID(),
] as [string, string, string, string]

const people = [
	{ id: ann, name: "Ann" },
	{ id: ben, name: "Ben" },
	{ id: cat, name: "Cat" },
	{ id: dan, name: "Dan" },
]

const baseRecord = (over: Partial<LedgerRecord> & { id: string; title: string }): LedgerRecord => ({
	type: "expense",
	icon: "🍽️",
	amount: 20000,
	currency: "KRW",
	rate: 1,
	date: "2026-12-25",
	time: null,
	payer_id: ann,
	split_mode: "shares",
	splits: [
		{ person_id: ann, value: 1 },
		{ person_id: ben, value: 1 },
	],
	image_id: null,
	created_at: 1,
	...over,
})

const baseSettlement = (
	over: Partial<Settlement> & { id: string; from_id: string; to_id: string },
): Settlement => ({
	title: "Settlement",
	icon: "💸",
	amount: 10000,
	currency: "KRW",
	rate: 1,
	date: "2026-12-26",
	time: null,
	records: [],
	image_id: null,
	created_at: 2,
	receipt: "confirmed",
	removal_requested_at: null,
	removal_requested_by: null,
	...over,
})

const makeLedger = (records: LedgerRecord[] = [], settlements: Settlement[] = []): Ledger => ({
	id: LEDGER,
	title: "Trip",
	icon: "✈️",
	currency: "KRW",
	people,
	records,
	settlements,
})

let root: Root | undefined

beforeEach(() => {
	localStorage.clear()
	vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
	vi.stubGlobal("scrollTo", () => null)
})

afterEach(async () => {
	await act(async () => root?.unmount())
	root = undefined
	document.body.innerHTML = ""
	queryClient.clear()
	vi.unstubAllGlobals()
})

async function open(data: Ledger, as: string, path = "") {
	await act(async () => root?.unmount())
	document.body.innerHTML = '<div id="root"></div>'
	localStorage.setItem(`me:${LEDGER}`, as)
	vi.stubGlobal("fetch", () => Promise.resolve(Response.json(data)))
	queryClient.clear()
	queryClient.setQueryData(ledgerQuery(LEDGER).queryKey, data)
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
}

const toggleSwitch = (label: string) =>
	[...document.querySelectorAll<HTMLButtonElement>('[role="switch"]')].find(
		el => el.textContent?.trim() === label,
	)

const radio = (label: string) =>
	[...document.querySelectorAll<HTMLButtonElement>('[role="radio"]')].find(
		el => el.textContent?.trim() === label,
	)

async function click(el: HTMLElement | undefined) {
	expect(el).toBeDefined()
	await act(async () => el!.click())
}

describe("main screen filter switches", () => {
	test("Involving you hides records and settlements you are not part of", async () => {
		const minePaid = baseRecord({
			id: crypto.randomUUID(),
			title: "Coffee",
			payer_id: ann,
			splits: [{ person_id: ben, value: 1 }],
		})
		const mineSplit = baseRecord({
			id: crypto.randomUUID(),
			title: "Dinner",
			payer_id: ben,
			splits: [
				{ person_id: ann, value: 1 },
				{ person_id: ben, value: 1 },
			],
		})
		const othersRecord = baseRecord({
			id: crypto.randomUUID(),
			title: "Museum",
			payer_id: ben,
			splits: [
				{ person_id: ben, value: 1 },
				{ person_id: cat, value: 1 },
			],
		})
		const refundedRecord = baseRecord({
			id: crypto.randomUUID(),
			title: "Removed split",
			payer_id: ben,
			splits: [{ person_id: ben, value: 1 }],
		})
		const mineSettlement = baseSettlement({
			id: crypto.randomUUID(),
			from_id: ann,
			to_id: ben,
			records: [{ record_id: refundedRecord.id, amount: 5000 }],
			amount: 5000,
		})
		const othersSettlement = baseSettlement({
			id: crypto.randomUUID(),
			from_id: cat,
			to_id: ben,
			amount: 10000,
		})

		const data = makeLedger(
			[minePaid, mineSplit, othersRecord, refundedRecord],
			[mineSettlement, othersSettlement],
		)
		await open(data, ann)

		expect(document.body.textContent).toContain("Coffee")
		expect(document.body.textContent).toContain("Dinner")
		expect(document.body.textContent).toContain("Museum")
		expect(document.body.textContent).toContain("Removed split")
		expect(document.body.textContent).toContain("You paid Ben")
		expect(document.body.textContent).toContain("Cat paid Ben")

		const sw = toggleSwitch("Involving you")
		expect(sw?.getAttribute("aria-checked")).toBe("false")
		await click(sw)
		expect(toggleSwitch("Involving you")?.getAttribute("aria-checked")).toBe("true")

		expect(document.body.textContent).toContain("Coffee")
		expect(document.body.textContent).toContain("Dinner")
		expect(document.body.textContent).toContain("Removed split")
		expect(document.body.textContent).toContain("You paid Ben")
		expect(document.body.textContent).not.toContain("Museum")
		expect(document.body.textContent).not.toContain("Cat paid Ben")

		// Persists across remounts
		await open(data, ann)
		expect(toggleSwitch("Involving you")?.getAttribute("aria-checked")).toBe("true")
		expect(document.body.textContent).not.toContain("Museum")
	})

	test("Hide settlements hides confirmed settlements but keeps ones needing your action", async () => {
		const confirmed = baseSettlement({
			id: crypto.randomUUID(),
			from_id: ben,
			to_id: ann,
			receipt: "confirmed",
		})
		const needsConfirm = baseSettlement({
			id: crypto.randomUUID(),
			from_id: cat,
			to_id: ann,
			receipt: "unconfirmed",
		})
		const data = makeLedger(
			[baseRecord({ id: crypto.randomUUID(), title: "Lunch" })],
			[confirmed, needsConfirm],
		)

		await open(data, ann)
		expect(document.body.textContent).toContain("Ben paid you")
		expect(document.body.textContent).toContain("Cat paid you")

		await click(toggleSwitch("Hide settlements"))
		expect(toggleSwitch("Hide settlements")?.getAttribute("aria-checked")).toBe("true")
		expect(document.body.textContent).not.toContain("Ben paid you")
		expect(document.body.textContent).toContain("Cat paid you")
		expect(localStorage.getItem(`hide-settlements:${LEDGER}`)).toBe("1")
	})

	test("shows filtered empty state instead of No expenses yet when nothing involves you", async () => {
		const data = makeLedger([
			baseRecord({
				id: crypto.randomUUID(),
				title: "Taxi",
				payer_id: ben,
				splits: [
					{ person_id: ben, value: 1 },
					{ person_id: cat, value: 1 },
				],
			}),
		])

		await open(data, dan)
		await click(toggleSwitch("Involving you"))
		expect(document.body.textContent).toContain("Nothing involving you")
		expect(document.body.textContent).not.toContain("No expenses yet")
	})
})

describe("balances screen and settle mode setting", () => {
	test("defaults to Settle up and hides Settle everyone", async () => {
		// Ann paid for Ben, Ben paid for Cat -> Settle up has 2 pairs, Settle everyone has 1 (Cat -> Ann)
		const data = makeLedger([
			baseRecord({
				id: crypto.randomUUID(),
				title: "Lunch",
				payer_id: ann,
				amount: 10000,
				splits: [{ person_id: ben, value: 1 }],
			}),
			baseRecord({
				id: crypto.randomUUID(),
				title: "Taxi",
				payer_id: ben,
				amount: 10000,
				splits: [{ person_id: cat, value: 1 }],
			}),
		])

		await open(data, ann, "/balances")
		expect(document.body.textContent).toContain("Settle up")
		expect(document.body.textContent).toContain("Ben pays you")
		expect(document.body.textContent).toContain("Cat pays Ben")
		expect(document.body.textContent).not.toContain("Settle everyone")
		expect(document.body.textContent).not.toContain("Settle everything")
	})

	test("switching to Settle everyone in settings hides Settle up on Balances", async () => {
		const data = makeLedger([
			baseRecord({
				id: crypto.randomUUID(),
				title: "Lunch",
				payer_id: ann,
				amount: 10000,
				splits: [{ person_id: ben, value: 1 }],
			}),
			baseRecord({
				id: crypto.randomUUID(),
				title: "Taxi",
				payer_id: ben,
				amount: 10000,
				splits: [{ person_id: cat, value: 1 }],
			}),
		])

		await open(data, ann, "/edit")
		expect(radio("Settle up")?.getAttribute("aria-checked")).toBe("true")
		await click(radio("Settle everyone"))
		expect(radio("Settle everyone")?.getAttribute("aria-checked")).toBe("true")

		await open(data, ann, "/balances")
		expect(document.body.textContent).toContain("Settle everyone")
		expect(document.body.textContent).toContain("Cat pays you")
		expect(document.body.textContent).not.toContain("Settle up")
		expect(document.body.textContent).not.toContain("Cat pays Ben")
	})

	test("Involving you on Balances filters Settle up, Didn't arrive, and Settle everyone", async () => {
		const data = makeLedger(
			[
				baseRecord({
					id: crypto.randomUUID(),
					title: "Lunch",
					payer_id: ann,
					amount: 10000,
					splits: [{ person_id: ben, value: 1 }],
				}),
				baseRecord({
					id: crypto.randomUUID(),
					title: "Snacks",
					payer_id: cat,
					amount: 10000,
					splits: [{ person_id: dan, value: 1 }],
				}),
			],
			[
				baseSettlement({
					id: crypto.randomUUID(),
					from_id: dan,
					to_id: cat,
					amount: 5000,
					receipt: "disputed",
				}),
			],
		)

		await open(data, ann, "/balances")
		expect(document.body.textContent).toContain("Ben pays you")
		expect(document.body.textContent).toContain("Dan pays Cat")
		expect(document.body.textContent).toContain("Cat didn't get this")

		await click(toggleSwitch("Involving you"))
		expect(document.body.textContent).toContain("Ben pays you")
		expect(document.body.textContent).not.toContain("Dan pays Cat")
		expect(document.body.textContent).not.toContain("Cat didn't get this")

		// Shared with main screen
		await open(data, ann)
		expect(toggleSwitch("Involving you")?.getAttribute("aria-checked")).toBe("true")
		expect(document.body.textContent).toContain("Lunch")
		expect(document.body.textContent).not.toContain("Snacks")

		// In Settle everyone mode, someone with no transfers sees a clear message
		localStorage.setItem(`settle-mode:${LEDGER}`, "all")
		const othersOnly = makeLedger([
			baseRecord({
				id: crypto.randomUUID(),
				title: "Snacks",
				payer_id: cat,
				amount: 10000,
				splits: [{ person_id: dan, value: 1 }],
			}),
		])
		await open(othersOnly, ann, "/balances")
		expect(document.body.textContent).toContain("Nothing for you to settle.")
		expect(document.body.textContent).not.toContain("Dan pays Cat")
	})
})
