import { describe, expect, test } from "vitest"
import {
	amountProblem,
	balancesOf,
	basisOf,
	debtsOf,
	openBetween,
	openPairs,
	outstandingOf,
	resolveSplits,
	settle,
	settleAll,
	settledText,
	settlementProblem,
	sharesOf,
} from "./ledger"
import { allocate, convert, formatMoney, parseDecimal, parseRate, toDecimalText } from "./money"
import type { Ledger, LedgerRecord, Settlement } from "./schemas"

const people = ["a", "b", "c"].map(id => ({ id, name: id.toUpperCase() }))

const record = (data: Partial<LedgerRecord>): LedgerRecord => ({
	id: "r1",
	type: "expense",
	title: "Dinner",
	icon: "🍛",
	amount: 1000,
	currency: "KRW",
	rate: 1,
	date: "2026-12-25",
	time: null,
	payer_id: "a",
	split_mode: "shares",
	splits: people.map(p => ({ person_id: p.id, value: 1 })),
	image_id: null,
	created_at: 0,
	...data,
})

const settlement = (data: Partial<Settlement>): Settlement => ({
	id: "t1",
	title: "Settlement",
	icon: "💸",
	amount: 333,
	currency: "KRW",
	rate: 1,
	date: "2026-12-25",
	time: null,
	from_id: "b",
	to_id: "a",
	records: [],
	image_id: null,
	receipt: "confirmed",
	removal_requested_at: null,
	removal_requested_by: null,
	created_at: 0,
	...data,
})

const ledger = (records: LedgerRecord[], settlements: Settlement[] = []): Ledger => ({
	id: "l1",
	title: "Korea",
	icon: "🇰🇷",
	currency: "KRW",
	people,
	records,
	settlements,
})

const sum = (values: number[]) => values.reduce((acc, v) => acc + v, 0)

function netOf(owed: { from_id: string; to_id: string; amount: number }[]) {
	const net: Record<string, number> = {}
	for (const { from_id, to_id, amount } of owed) {
		net[from_id] = (net[from_id] ?? 0) - amount
		net[to_id] = (net[to_id] ?? 0) + amount
	}
	return net
}

describe("money", () => {
	test("allocate always adds back up to the total", () => {
		expect(allocate(1000, [1, 1, 1])).toEqual([334, 333, 333])
		expect(allocate(178430, [1, 1, 1, 1, 1])).toEqual([35686, 35686, 35686, 35686, 35686])
		expect(allocate(1e12, [333333333333, 666666666667])).toEqual([333333333333, 666666666667])
		for (let total = 0; total < 300; total++) {
			expect(sum(allocate(total, [3, 1, 7, 2]))).toBe(total)
		}
	})

	test("parses typed amounts by currency decimals", () => {
		expect(parseDecimal("178,430", 0)).toBe(178430)
		expect(parseDecimal("1,234", 2)).toBe(123400)
		expect(parseDecimal("1,234.50", 2)).toBe(123450)
		expect(parseDecimal("12.5", 2)).toBe(1250)
		expect(parseDecimal("12,50", 2)).toBe(1250)
		expect(parseDecimal("12,5", 2)).toBe(1250)
		expect(parseDecimal(",50", 2)).toBe(50)
		expect(parseDecimal(".5", 2)).toBe(50)
		expect(parseDecimal("12.5", 0)).toBeNull()
		for (const text of ["12,50", "1,2345", "1,,234", "12,345,6"]) {
			expect(parseDecimal(text, 0)).toBeNull()
		}
		expect(parseDecimal("1,2345", 2)).toBeNull()
		expect(parseDecimal("0,500", 2)).toBeNull()
		expect(parseDecimal("12.505", 2)).toBeNull()
		expect(parseDecimal("", 2)).toBeNull()
		expect(parseDecimal(".", 2)).toBeNull()
		expect(parseDecimal("-5", 2)).toBeNull()
		expect(parseDecimal("abc", 2)).toBeNull()
	})

	test("reads a typed rate the way amounts are read", () => {
		expect(parseRate("1,400")).toBe(1400)
		expect(parseRate("1,076.5")).toBe(1076.5)
		expect(parseRate("1,234,567")).toBe(1234567)
		expect(parseRate("1,4")).toBe(1.4)
		expect(parseRate("0,725")).toBe(0.725)
		expect(parseRate("0.00093")).toBe(0.00093)
		for (const text of ["", "0", "-1", "abc", "1.2.3", "1.400,50", "1,2,3", "1,40,000"])
			expect(parseRate(text)).toBeNull()
	})

	test("typed text round-trips", () => {
		for (const value of [5, 50, 1000, 1250, 1255, 10000]) {
			expect(parseDecimal(toDecimalText(value, 2), 2)).toBe(value)
			expect(parseDecimal(toDecimalText(value, 0), 0)).toBe(value)
		}
	})

	test("converts between currencies with different decimals", () => {
		expect(convert(1000, "SGD", "KRW", 1026.9)).toBe(10269)
		expect(convert(10269, "KRW", "SGD", 1 / 1026.9)).toBe(1000)
		expect(formatMoney(178430, "KRW")).toBe("₩178,430")
		expect(formatMoney(2550, "SGD")).toBe("SGD\u00a025.50")
	})
})

describe("balances", () => {
	test("an expense is owed to whoever paid", () => {
		expect(balancesOf(ledger([record({})]))).toEqual({ a: 666, b: -333, c: -333 })
	})

	test("income is owed by whoever received it", () => {
		expect(balancesOf(ledger([record({ type: "income" })]))).toEqual({
			a: -666,
			b: 333,
			c: 333,
		})
	})

	test("linked and unlinked settlements both count", () => {
		const settlements = [
			settlement({ records: [{ record_id: "r1", amount: 333 }] }),
			settlement({ id: "t2", from_id: "c" }),
		]
		expect(balancesOf(ledger([record({})], settlements))).toEqual({ a: 0, b: 0, c: 0 })
	})

	test("foreign records still sum to zero", () => {
		const foreign = record({ amount: 1999, currency: "SGD", rate: 1026.89513765 })
		expect(sum(Object.values(balancesOf(ledger([foreign]))))).toBe(0)
	})

	test("percent and amount splits", () => {
		const percent = record({
			split_mode: "percent",
			splits: [
				{ person_id: "c", value: 7500 },
				{ person_id: "b", value: 2500 },
			],
		})
		expect(sharesOf(ledger([]), percent, 1000)).toEqual({ b: 250, c: 750 })
		expect(balancesOf(ledger([percent]))).toEqual({ a: 1000, b: -250, c: -750 })
	})
})

const half = (id: string, payer_id: string, amount: number, created_at: number) =>
	record({
		id,
		payer_id,
		amount,
		splits: ["a", "b"].map(person_id => ({ person_id, value: 1 })),
		created_at,
	})
const only = (id: string, payer_id: string, person_id: string, amount: number, created_at = 0) =>
	record({ id, payer_id, amount, splits: [{ person_id, value: 1 }], created_at })
const leftOn = (l: Ledger, id: string) => outstandingOf(l, l.records.find(r => r.id === id)!)

describe("what is left on a record", () => {
	test("goes down with settlements for it, and with any other money between the two", () => {
		const settlements = [
			settlement({ amount: 100, records: [{ record_id: "r1", amount: 100 }] }),
			settlement({ id: "t2", from_id: "c", amount: 300 }),
		]
		expect(leftOn(ledger([record({})], settlements), "r1")).toEqual({ b: 233, c: 33 })
	})

	test("income is paid out by the receiver", () => {
		const paid = settlement({
			from_id: "a",
			to_id: "b",
			records: [{ record_id: "r1", amount: 333 }],
		})
		const l = ledger([record({ type: "income" })], [paid])
		expect(leftOn(l, "r1")).toEqual({ b: 0, c: 333 })
	})

	test("is negative when it was too much", () => {
		const paid = settlement({ amount: 400, records: [{ record_id: "r1", amount: 400 }] })
		expect(leftOn(ledger([record({})], [paid]), "r1")).toEqual({ b: -67, c: 333 })
	})
})

describe("money that isn't for a record", () => {
	test("settles the oldest first, whatever date they have", () => {
		const r1 = record({ id: "r1", created_at: 100 })
		const backdated = record({ id: "r2", date: "2026-12-20", created_at: 150 })
		const l = ledger([r1, backdated], [settlement({ amount: 400, created_at: 200 })])
		expect(leftOn(l, "r1")).toEqual({ b: 0, c: 333 })
		expect(leftOn(l, "r2")).toEqual({ b: 266, c: 333 })
	})

	test("leaves later expenses open", () => {
		const l = ledger(
			[record({ created_at: 100 }), record({ id: "r2", amount: 300, created_at: 300 })],
			[
				settlement({ created_at: 200 }),
				settlement({ id: "t2", from_id: "c", created_at: 210 }),
			],
		)
		expect(leftOn(l, "r1")).toEqual({ b: 0, c: 0 })
		expect(leftOn(l, "r2")).toEqual({ b: 100, c: 100 })
	})

	test("given early goes to the next expense", () => {
		const l = ledger([record({ created_at: 200 })], [settlement({ created_at: 100 })])
		expect(leftOn(l, "r1")).toEqual({ b: 0, c: 333 })
	})

	test("clears debts in both directions", () => {
		const l = ledger(
			[half("r1", "a", 200, 100), half("r2", "b", 100, 150)],
			[settlement({ amount: 50, created_at: 200 })],
		)
		expect(debtsOf(l)).toEqual([])
	})

	test("clears the people in between, and leaves later expenses open", () => {
		const l: Ledger = {
			...ledger(
				[
					only("r1", "a", "b", 1000, 100),
					only("r2", "b", "c", 1000, 110),
					only("r3", "c", "d", 1000, 120),
					only("r4", "a", "d", 500, 300),
				],
				[settlement({ from_id: "d", amount: 1000, created_at: 200 })],
			),
			people: ["a", "b", "c", "d"].map(id => ({ id, name: id.toUpperCase() })),
		}
		expect(openPairs(l)).toEqual([{ from_id: "d", to_id: "a", amount: 500, count: 1 }])
	})

	test("leaves the rest owed to whoever it was passed on to", () => {
		// C owes A 50 and A owes D 150, so once A gives D 100, C owes that 50 to D
		const l: Ledger = {
			...ledger(
				[only("r1", "a", "c", 50, 100), only("r2", "d", "a", 150, 110)],
				[settlement({ from_id: "a", to_id: "d", amount: 100, created_at: 200 })],
			),
			people: ["a", "b", "c", "d"].map(id => ({ id, name: id.toUpperCase() })),
		}
		expect(balancesOf(l)).toEqual({ a: 0, b: 0, c: -50, d: 50 })
		expect(netOf(openPairs(l))).toEqual({ c: -50, a: 0, d: 50 })
	})
})

describe("expenses that cancel out", () => {
	test("stay closed after a later one", () => {
		const l = ledger([
			half("r1", "a", 1000, 100),
			half("r2", "b", 1000, 150),
			half("r3", "a", 400, 200),
		])
		expect(leftOn(l, "r1")).toEqual({ b: 0 })
		expect(leftOn(l, "r2")).toEqual({ a: 0 })
		expect(openPairs(l)).toEqual([{ from_id: "b", to_id: "a", amount: 200, count: 1 }])
	})

	test("in a circle are closed even while two others owe each other", () => {
		const l: Ledger = {
			...ledger([
				only("r1", "a", "b", 100),
				only("r2", "b", "c", 100),
				only("r3", "c", "a", 100),
				only("r4", "d", "e", 20),
			]),
			people: ["a", "b", "c", "d", "e"].map(id => ({ id, name: id.toUpperCase() })),
		}
		expect(openPairs(l)).toEqual([{ from_id: "e", to_id: "d", amount: 20, count: 1 }])
	})

	test("are closed even while someone else still owes", () => {
		const l = ledger([
			only("r1", "c", "a", 500),
			only("r2", "a", "b", 1000),
			only("r3", "b", "a", 1000),
		])
		expect(openPairs(l)).toEqual([{ from_id: "a", to_id: "c", amount: 500, count: 1 }])
		expect(leftOn(l, "r2")).toEqual({ b: 0 })
	})
})

// Each of these once made Settle up ask for money that wasn't owed, or hid money that was
describe("settle up never asks for more than what is owed", () => {
	const linked = (data: Partial<Settlement>, records: Record<string, number>) =>
		settlement({
			amount: sum(Object.values(records)),
			records: Object.entries(records).map(([record_id, amount]) => ({ record_id, amount })),
			created_at: 500,
			...data,
		})

	test("after part of it was given in cash", () => {
		const l = ledger([only("r1", "a", "b", 10000)], [settlement({ amount: 9000 })])
		expect(openPairs(l)).toEqual([{ from_id: "b", to_id: "a", amount: 1000, count: 1 }])
		expect(settlementProblem(l, linked({}, { r1: 10000 }))).toMatch("Less is left")
	})

	test("after a typo is fixed on a record that was settled", () => {
		const records = [1, 2, 3].map(i => only(`r${i}`, "a", "b", 10000, i))
		const paid = settlement({ amount: 30000, created_at: 10 })
		expect(openPairs(ledger(records, [paid]))).toEqual([])

		const more = [{ ...records[0]!, amount: 10100 }, ...records.slice(1)]
		expect(openPairs(ledger(more, [paid]))).toEqual([
			{ from_id: "b", to_id: "a", amount: 100, count: 1 },
		])
		const less = [{ ...records[0]!, amount: 9900 }, ...records.slice(1)]
		expect(openPairs(ledger(less, [paid]))).toEqual([
			{ from_id: "a", to_id: "b", amount: 100, count: 0 },
		])
	})

	test("after cash and a settlement for a record", () => {
		const l = ledger(
			[
				only("r0", "c", "a", 500),
				only("r1", "a", "b", 10000, 1),
				only("r2", "a", "b", 10000, 2),
			],
			[settlement({ amount: 10000, created_at: 3 }), linked({ id: "t2" }, { r1: 10000 })],
		)
		expect(openPairs(l)).toEqual([{ from_id: "a", to_id: "c", amount: 500, count: 1 }])
	})

	test("after a settled record is deleted, or added again", () => {
		const paid = linked({}, { r1: 333 })
		const deleted = { ...paid, records: [] }
		expect(openPairs(ledger([], [deleted]))).toEqual([
			{ from_id: "a", to_id: "b", amount: 333, count: 0 },
		])
		const again = record({ id: "r2", created_at: 600 })
		expect(leftOn(ledger([again], [deleted]), "r2")).toEqual({ b: 0, c: 333 })
	})

	test("after a record that was taken off a settlement is deleted", () => {
		const paid = linked({}, { r1: 10000, r2: -3000 })
		const l = ledger([only("r1", "a", "b", 10000)], [{ ...paid, records: [paid.records[0]!] }])
		expect(openPairs(l)).toEqual([{ from_id: "b", to_id: "a", amount: 3000, count: 0 }])
	})

	test("after someone who settled is taken out, or someone else paid", () => {
		const paid = linked({}, { r1: 333 })
		const without = record({ splits: ["a", "c"].map(person_id => ({ person_id, value: 1 })) })
		expect(leftOn(ledger([without], [paid]), "r1")).toEqual({ b: -333, c: 500 })
		expect(openPairs(ledger([without], [paid]))).toContainEqual({
			from_id: "a",
			to_id: "b",
			amount: 333,
			count: 1,
		})

		const moved = ledger([record({ payer_id: "c" })], [paid])
		expect(netOf(openPairs(moved))).toEqual(balancesOf(moved))
	})

	test("after money that was too much is given back", () => {
		const cheaper = only("r1", "a", "b", 6000)
		const back = settlement({
			id: "t2",
			from_id: "a",
			to_id: "b",
			amount: 4000,
			created_at: 600,
		})
		const l = ledger([cheaper], [linked({}, { r1: 10000 }), back])
		expect(leftOn(l, "r1")).toEqual({ b: 0 })
		expect(openPairs(l)).toEqual([])
	})

	test("whatever order a settlement and its records were saved in", () => {
		const late = only("r1", "a", "b", 10000, 900)
		expect(openPairs(ledger([late], [linked({}, { r1: 10000 })]))).toEqual([])
		const disputed = linked({ receipt: "disputed" }, { r1: 10000 })
		expect(openPairs(ledger([late], [disputed]))).toEqual([])
	})

	test("in whatever order people follow what it suggests", () => {
		const l: Ledger = {
			...ledger([
				only("r1", "b", "a", 9000),
				only("r2", "d", "a", 1000),
				only("r3", "d", "c", 6000),
				only("r4", "d", "e", 6000),
			]),
			people: ["a", "b", "c", "d", "e"].map(id => ({ id, name: id.toUpperCase() })),
		}
		const first = settleAll(l).find(p => p.from_id === "e")!
		const paid = settlement({ ...first, id: "t9", created_at: 900 })
		const after = { ...l, settlements: [paid] }
		expect(openPairs(after).some(p => p.to_id === "e")).toBe(false)
	})

	test("while a settlement that didn't arrive is sorted out", () => {
		const disputed = linked({ receipt: "disputed" }, { r1: 10000 })
		const cheaper = ledger([only("r1", "a", "b", 6000)], [disputed])
		expect(openPairs(cheaper)).toEqual([])
		expect(settleAll(cheaper)).toEqual([])

		// The part it didn't cover can still be settled
		const dearer = ledger([only("r1", "a", "b", 13000)], [disputed])
		expect(openPairs(dearer)).toEqual([{ from_id: "b", to_id: "a", amount: 3000, count: 1 }])

		// It may cover something else by now, because the record it was for got cheaper
		const moved = ledger([only("r1", "a", "b", 4000), only("r2", "a", "b", 6000)], [disputed])
		expect(openPairs(moved)).toEqual([])
		expect(settleAll(moved)).toEqual([])
		expect(settlementProblem(moved, linked({ id: "t2" }, { r2: 6000 }))).toMatch("Less is left")

		// Whoever is owed money overall isn't asked to clear everyone else
		const owed = ledger([only("r1", "a", "b", 10000), only("r2", "c", "a", 9000)], [disputed])
		expect(openPairs(owed)).toEqual([{ from_id: "a", to_id: "c", amount: 9000, count: 1 }])
		expect(balancesOf(owed)["a"]).toBe(1000)
		expect(settleAll(owed)).toEqual([])

		// Settling one record on its own can't be too much either
		const both = ledger(
			[only("r1", "b", "a", 10000), only("r2", "a", "b", 2000), only("r3", "b", "a", 1000)],
			[linked({ from_id: "a", to_id: "b", receipt: "disputed" }, { r3: 7000 })],
		)
		expect(openBetween(both, "a", "b").map(o => o.amount)).toEqual([2000])

		// Someone else's doesn't change how much is for records
		const early = [10, 20].map((amount, i) =>
			settlement({ id: `e${i}`, from_id: "b", to_id: "a", amount, created_at: i }),
		)
		const record30 = only("r1", "a", "b", 60, 10)
		const theirs = settlement({ id: "x", from_id: "c", amount: 1, receipt: "disputed" })
		expect(
			openPairs(ledger([record30], [...early, theirs])).filter(p => p.from_id === "b"),
		).toEqual(openPairs(ledger([record30], early)))

		// Only what it could be for is held back, not everything its payer owes
		const loose = settlement({ receipt: "disputed", amount: 100 })
		const l = ledger([only("r1", "a", "b", 100), only("r2", "c", "b", 90000)], [loose])
		expect(openPairs(l)).toEqual([{ from_id: "b", to_id: "c", amount: 90000, count: 1 }])
		expect(settlementProblem(l, settlement({ id: "t2", amount: 50 }))).toMatch("didn't arrive")
	})
})

test("refuses an amount that the ledger couldn't add up", () => {
	const amount = { amount: 1000, currency: "SGD" as const, rate: 1026 }
	expect(amountProblem({ currency: "KRW" }, amount)).toBeNull()
	expect(amountProblem({ currency: "KRW" }, { ...amount, rate: 1e306 })).toMatch("too large")
	expect(amountProblem({ currency: "SGD" }, { ...amount, rate: 2 })).toMatch("has to be 1")
})

// Five people, z, y, n, r and s, who have paid for each other in every direction
describe("settling several records at once", () => {
	const five = ["z", "y", "n", "r", "s"].map(id => ({ id, name: id.toUpperCase() }))
	const split = (id: string, payer_id: string, shares: Record<string, number>) =>
		record({
			id,
			title: id,
			payer_id,
			amount: sum(Object.values(shares)),
			split_mode: "amount",
			splits: Object.entries(shares).map(([person_id, value]) => ({ person_id, value })),
		})
	const trip: Ledger = {
		...ledger([
			split("before", "z", { z: 6937, y: 6939, n: 6939 }),
			split("after", "z", { z: 1533, y: 1534, n: 1533 }),
			split("dinner", "z", { z: 13000, y: 13000, n: 13000 }),
			split("daiso", "y", { z: 1400, s: 1400, y: 1400, n: 1400, r: 1400 }),
			split("olive", "n", { y: 28800, n: 6900 }),
		]),
		people: five,
	}
	const pay = (from_id: string, to_id: string, records: Record<string, number>) =>
		settlement({
			id: `${from_id}${to_id}${Object.keys(records)}`,
			from_id,
			to_id,
			amount: sum(Object.values(records)),
			records: Object.entries(records).map(([record_id, amount]) => ({ record_id, amount })),
		})
	const after = (...settlements: Settlement[]): Ledger => ({ ...trip, settlements })
	const left = (l: Ledger, id: string) => outstandingOf(l, l.records.find(r => r.id === id)!)

	test("everything open between two people nets into one amount", () => {
		const open = openBetween(trip, "y", "z").map(o => [o.record.id, o.amount])
		expect(Object.fromEntries(open)).toEqual({
			before: 6939,
			after: 1534,
			dinner: 13000,
			daiso: -1400,
		})
		expect(openPairs(trip)).toContainEqual({
			from_id: "y",
			to_id: "z",
			amount: 20073,
			count: 4,
		})
		// Asking the other way round gives the same amounts, negated
		expect(sum(openBetween(trip, "z", "y").map(o => o.amount))).toBe(-20073)
	})

	test("one settlement closes every record it covers, for that person only", () => {
		const paid = pay("y", "z", { before: 6939, after: 1534, dinner: 13000, daiso: -1400 })
		expect(paid.amount).toBe(20073)
		expect(settlementProblem(trip, paid)).toBeNull()

		const l = after(paid)
		expect(openBetween(l, "y", "z")).toEqual([])
		expect(left(l, "dinner")).toEqual({ y: 0, n: 13000 })
		expect(left(l, "daiso")).toEqual({ z: 0, n: 1400, r: 1400, s: 1400 })
		expect(balancesOf(l)["y"]).toBe(balancesOf(trip)["y"]! + 20073)
		expect(sum(Object.values(balancesOf(l)))).toBe(0)
	})

	test("part of a record can be settled now and the rest later", () => {
		const first = pay("y", "n", { olive: 13000 })
		expect(settlementProblem(trip, first)).toBeNull()
		expect(left(after(first), "olive")).toEqual({ y: 15800 })

		const rest = pay("y", "n", { olive: 15800, daiso: -1400 })
		expect(rest.amount).toBe(14400)
		expect(settlementProblem(after(first), rest)).toBeNull()
		expect(openBetween(after(first, rest), "y", "n")).toEqual([])
	})

	test("refuses records that don't add up, aren't open, or are settled twice", () => {
		const paid = pay("n", "z", { dinner: 13000, after: 1533 })
		const problem = (data: Partial<Settlement>, l = trip) =>
			settlementProblem(l, { ...paid, ...data })

		expect(problem({})).toBeNull()
		expect(problem({ amount: 14532 })).toMatch("add up")
		expect(problem({}, after(paid))).toMatch("Less is left")
		expect(problem({ from_id: "z", to_id: "n" })).toMatch("Less is left")
		expect(problem({ from_id: "r" })).toMatch("Less is left")
		expect(settlementProblem(trip, pay("n", "z", { dinner: 13001 }))).toMatch("Less is left")
		expect(settlementProblem(trip, pay("n", "z", { olive: 100 }))).toMatch("Less is left")
	})

	test("one that didn't arrive doesn't count, but can't be settled again either", () => {
		const paid = pay("n", "z", { dinner: 13000, after: 1533 })
		const disputed = after({ ...paid, receipt: "disputed" })

		expect(balancesOf(after({ ...paid, receipt: "unconfirmed" }))).toEqual(
			balancesOf(after(paid)),
		)
		expect(balancesOf(disputed)).toEqual(balancesOf(trip))
		expect(left(disputed, "dinner")).toEqual(left(trip, "dinner"))

		expect(openBetween(disputed, "n", "z")).toEqual([{ record: trip.records[0], amount: 6939 }])
		expect(settlementProblem(disputed, paid)).toMatch("Less is left")
	})

	test("the order of a settlement's records doesn't matter", () => {
		const l = ledger([only("r1", "b", "a", 10000), only("r2", "a", "b", 3000)])
		for (const ids of [
			["r1", "r2"],
			["r2", "r1"],
		]) {
			const amounts: Record<string, number> = { r1: 7000, r2: -3000 }
			const records = ids.map(id => ({ record_id: id, amount: amounts[id]! }))
			const paid = settlement({ from_id: "a", to_id: "b", amount: 4000, records })
			const after = { ...l, settlements: [paid] }
			expect(leftOn(after, "r1")).toEqual({ a: 3000 })
			expect(leftOn(after, "r2")).toEqual({ b: 0 })
		}
	})

	test("settling some records leaves the others open", () => {
		const l = ledger([
			only("d1", "b", "a", 10000, 1),
			only("d2", "b", "a", 10000, 2),
			only("d3", "b", "a", 10000, 3),
			only("lunch", "a", "b", 10000, 4),
		])
		const parts = { d1: 10000, d2: 10000, lunch: -10000 }
		const records = Object.entries(parts).map(([record_id, amount]) => ({ record_id, amount }))
		const paid = settlement({
			from_id: "a",
			to_id: "b",
			amount: 10000,
			records,
			created_at: 9,
		})
		const after = { ...l, settlements: [paid] }
		expect(openBetween(after, "a", "b").map(o => [o.record.id, o.amount])).toEqual([
			["d3", 10000],
		])
	})

	test("a new settlement has to be checked again after any dispute", () => {
		const l = ledger([only("r1", "a", "b", 10000), only("r2", "c", "a", 10000)])
		const theirs = settlement({ amount: 10000, receipt: "disputed" })
		expect(settleAll(l)).toEqual([{ from_id: "b", to_id: "c", amount: 10000 }])
		const after = { ...l, settlements: [theirs] }
		expect(basisOf(after, "b", "c")).not.toBe(basisOf(l, "b", "c"))
		expect(basisOf(l, "b", "c")).toBe(basisOf(l, "c", "b"))
	})

	test("without records it only counts towards balances", () => {
		const general = pay("n", "z", {})
		expect(settlementProblem(trip, { ...general, amount: 5000 })).toBeNull()
	})

	test("income is settled the other way round", () => {
		const income = record({ type: "income" })
		const l = ledger([income])
		expect(openBetween(l, "a", "b").map(o => o.amount)).toEqual([333])

		const paid = pay("a", "b", { r1: 333 })
		expect(settlementProblem(l, paid)).toBeNull()
		expect(openBetween({ ...l, settlements: [paid] }, "a", "b")).toEqual([])
	})

	test("paying too much is taken off the next settlement", () => {
		const paid = pay("n", "z", { dinner: 13000 })
		const cheaper = split("dinner", "z", { z: 13000, y: 13000, n: 10000 })
		const l = after(paid)
		l.records = l.records.map(r => (r.id === "dinner" ? cheaper : r))

		const open = openBetween(l, "n", "z").map(o => [o.record.id, o.amount])
		expect(Object.fromEntries(open)).toEqual({ before: 6939, after: 1533, dinner: -3000 })
	})

	test("says what was settled", () => {
		expect(settledText(trip, pay("y", "z", { before: 6939, after: 1534 }))).toBe(
			"Settled 2 records",
		)
		expect(settledText(trip, pay("n", "z", { dinner: 13000 }))).toBe("Settled dinner")
		expect(settledText(trip, pay("n", "z", {}))).toBe("Settled balances")
	})
})

describe("settle", () => {
	test("clears everyone in at most n - 1 settlements", () => {
		const cases: Record<string, number>[] = [
			{ a: 666, b: -333, c: -333 },
			{ a: 73000, b: -16000, c: -17400, d: -17400, e: -22200 },
			{ a: 50, b: -50, c: 30, d: -30 },
			{ a: 0, b: 0 },
		]
		for (const balances of cases) {
			const left = { ...balances }
			const settlements = settle(balances)
			for (const p of settlements) {
				left[p.from_id]! += p.amount
				left[p.to_id]! -= p.amount
			}
			expect(Object.values(left).every(v => v === 0)).toBe(true)
			expect(settlements.length).toBeLessThan(Object.keys(balances).length)
		}
	})

	test("prefers pairs that cancel out exactly", () => {
		expect(settle({ a: 50, b: -30, c: 30, d: -50 })).toHaveLength(2)
		expect(settle({ a: 100, b: 40, c: -40, d: -60, e: -40 })).toHaveLength(3)
	})
})

describe("resolveSplits", () => {
	const resolve = (mode: "amount" | "percent" | "shares", typed: Record<string, string>) =>
		resolveSplits(people, mode, typed, 1000, "KRW")

	test("blank people share what is left", () => {
		expect(resolve("amount", { a: "500" })).toEqual({
			splits: [
				{ person_id: "a", value: 500 },
				{ person_id: "b", value: 250 },
				{ person_id: "c", value: 250 },
			],
			left: 0,
		})
		expect(sum(resolve("percent", {})!.splits.map(s => s.value))).toBe(10000)
	})

	test("blank shares count as one, and zero leaves someone out", () => {
		expect(resolve("shares", { a: "2", b: "0" })!.splits).toEqual([
			{ person_id: "a", value: 2 },
			{ person_id: "c", value: 1 },
		])
	})

	test("reports what is missing or over", () => {
		expect(resolve("amount", { a: "500", b: "100", c: "100" })!.left).toBe(300)
		expect(resolve("amount", { a: "1500" })!.left).toBe(-500)
		expect(resolve("amount", { a: "1.5" })).toBeNull()
	})
})
