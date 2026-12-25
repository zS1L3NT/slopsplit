import { describe, expect, test } from "vitest"
import {
	balancesOf,
	closedState,
	openBetween,
	openPairs,
	outstandingOf,
	resolveSplits,
	settle,
	settledAt,
	settledText,
	settlementProblem,
	sharesOf,
	withDisputed,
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

describe("outstanding", () => {
	test("only settlements linked to the record count", () => {
		const settlements = [
			settlement({ amount: 100, records: [{ record_id: "r1", amount: 100 }] }),
			settlement({ id: "t2", from_id: "c" }),
		]
		expect(outstandingOf(ledger([record({})], settlements), record({}))).toEqual({
			b: 233,
			c: 333,
		})
	})

	test("income is paid out by the receiver", () => {
		const income = record({ type: "income" })
		const paid = settlement({
			from_id: "a",
			to_id: "b",
			records: [{ record_id: "r1", amount: 333 }],
		})
		expect(outstandingOf(ledger([income], [paid]), income)).toEqual({ b: 0, c: 333 })
	})

	test("paying too much leaves negative outstanding", () => {
		const paid = settlement({ amount: 400, records: [{ record_id: "r1", amount: 400 }] })
		expect(outstandingOf(ledger([record({})], [paid]), record({}))).toEqual({
			b: -67,
			c: 333,
		})
	})
})

describe("settledAt", () => {
	test("marks one person settled net while another still owes", () => {
		const r1 = record({ created_at: 100 })
		const t1 = settlement({ from_id: "b", to_id: "a", amount: 333, created_at: 200 })
		const l = ledger([r1], [t1])
		const settled = settledAt(l)

		expect(settled).toEqual({ b: 200 })
		expect(closedState(r1, "b", settled, false)).toBe("settled")
		expect(closedState(r1, "c", settled, false)).toBeNull()
	})

	test("keeps old expenses closed after a new expense is added", () => {
		const r1 = record({ id: "r1", created_at: 100 })
		const t1 = settlement({ id: "t1", from_id: "b", to_id: "a", amount: 333, created_at: 200 })
		const t2 = settlement({ id: "t2", from_id: "c", to_id: "a", amount: 333, created_at: 210 })
		const r2 = record({ id: "r2", created_at: 300, amount: 300 })
		const l = ledger([r1, r2], [t1, t2])
		const settled = settledAt(l)

		expect(closedState(r1, "b", settled, false)).toBe("settled")
		expect(closedState(r1, "c", settled, false)).toBe("settled")
		expect(closedState(r2, "b", settled, false)).toBeNull()
		expect(closedState(r2, "c", settled, false)).toBeNull()
	})

	test("backdated expense added after settlement stays open", () => {
		const r1 = record({ id: "r1", date: "2026-12-24", created_at: 100 })
		const t1 = settlement({ id: "t1", from_id: "b", to_id: "a", amount: 333, created_at: 200 })
		const backdated = record({ id: "r2", date: "2026-12-20", created_at: 300 })
		const l = ledger([r1, backdated], [t1])
		const settled = settledAt(l)

		expect(closedState(r1, "b", settled, false)).toBe("settled")
		expect(closedState(backdated, "b", settled, false)).toBeNull()
	})

	test("partial net settlement leaves shares open", () => {
		const r1 = record({ created_at: 100 })
		const partial = settlement({ from_id: "b", to_id: "a", amount: 100, created_at: 200 })
		const l = ledger([r1], [partial])
		const settled = settledAt(l)

		expect(settled).toEqual({})
		expect(closedState(r1, "b", settled, false)).toBeNull()
	})

	test("opposite debts cleared by one net settlement close both sides", () => {
		const r1 = record({
			id: "r1",
			payer_id: "a",
			amount: 200,
			splits: [
				{ person_id: "a", value: 1 },
				{ person_id: "b", value: 1 },
			],
			created_at: 100,
		})
		const r2 = record({
			id: "r2",
			payer_id: "b",
			amount: 100,
			splits: [
				{ person_id: "a", value: 1 },
				{ person_id: "b", value: 1 },
			],
			created_at: 150,
		})
		const net = settlement({ from_id: "b", to_id: "a", amount: 50, created_at: 200 })
		const l = ledger([r1, r2], [net])
		const settled = settledAt(l)

		expect(settled).toEqual({ a: 200, b: 200, c: 200 })
		expect(closedState(r1, "b", settled, false)).toBe("settled")
		expect(closedState(r2, "a", settled, false)).toBe("settled")
	})

	test("multi-hop settlement closing the whole ledger closes bystander shares too", () => {
		const four = ["a", "b", "c", "d"].map(id => ({ id, name: id.toUpperCase() }))
		const r1 = record({
			id: "r1",
			payer_id: "a",
			amount: 1000,
			splits: [{ person_id: "b", value: 1 }],
			created_at: 100,
		})
		const r2 = record({
			id: "r2",
			payer_id: "b",
			amount: 1000,
			splits: [{ person_id: "c", value: 1 }],
			created_at: 110,
		})
		const r3 = record({
			id: "r3",
			payer_id: "c",
			amount: 1000,
			splits: [{ person_id: "d", value: 1 }],
			created_at: 120,
		})
		const t1 = settlement({ from_id: "d", to_id: "a", amount: 1000, created_at: 200 })
		const r4 = record({
			id: "r4",
			payer_id: "a",
			amount: 500,
			splits: [{ person_id: "d", value: 1 }],
			created_at: 300,
		})
		const l: Ledger = { ...ledger([r1, r2, r3, r4], [t1]), people: four }
		const settled = settledAt(l)

		expect(closedState(r2, "c", settled, false)).toBe("settled")
		expect(closedState(r4, "d", settled, false)).toBeNull()
	})

	test("equal expenses that cancel out stay closed after a later expense", () => {
		const r1 = record({
			id: "r1",
			payer_id: "a",
			amount: 1000,
			splits: [
				{ person_id: "a", value: 1 },
				{ person_id: "b", value: 1 },
			],
			created_at: 100,
		})
		const r2 = record({
			id: "r2",
			payer_id: "b",
			amount: 1000,
			splits: [
				{ person_id: "a", value: 1 },
				{ person_id: "b", value: 1 },
			],
			created_at: 150,
		})
		const r3 = record({
			id: "r3",
			payer_id: "a",
			amount: 400,
			splits: [
				{ person_id: "a", value: 1 },
				{ person_id: "b", value: 1 },
			],
			created_at: 200,
		})
		const settled = settledAt(ledger([r1, r2, r3]))

		expect(closedState(r1, "b", settled, false)).toBe("settled")
		expect(closedState(r2, "a", settled, false)).toBe("settled")
		expect(closedState(r3, "b", settled, false)).toBeNull()
	})

	test("when only the payer hits zero, debtor share is owed via balances", () => {
		const four = ["a", "b", "c", "d"].map(id => ({ id, name: id.toUpperCase() }))
		const r1 = record({
			id: "r1",
			payer_id: "a",
			amount: 50,
			splits: [{ person_id: "c", value: 1 }],
			created_at: 100,
		})
		const r2 = record({
			id: "r2",
			payer_id: "d",
			amount: 150,
			splits: [{ person_id: "a", value: 1 }],
			created_at: 110,
		})
		const t1 = settlement({ from_id: "a", to_id: "d", amount: 100, created_at: 200 })
		const l: Ledger = { ...ledger([r1, r2], [t1]), people: four }
		const settled = settledAt(l)

		expect(settled).toEqual({ a: 200 })
		expect(closedState(r1, "c", settled, false)).toBe("via-balances")
	})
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
		expect(settledAt(disputed)).toEqual(settledAt(trip))

		expect(openBetween(disputed, "n", "z")).toEqual([{ record: trip.records[0], amount: 6939 }])
		expect(settlementProblem(disputed, paid)).toMatch("Less is left")
		expect(balancesOf(withDisputed(disputed))).toEqual(balancesOf(after(paid)))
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
