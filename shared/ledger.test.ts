import { describe, expect, test } from "vitest"
import { balancesOf, outstandingOf, resolveSplits, settle, sharesOf } from "./ledger"
import { allocate, convert, formatMoney, parseDecimal, toDecimalText } from "./money"
import type { Ledger, LedgerRecord, Transfer } from "./schemas"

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

const transfer = (data: Partial<Transfer>): Transfer => ({
	id: "t1",
	title: "Transfer",
	icon: "💸",
	amount: 333,
	currency: "KRW",
	rate: 1,
	date: "2026-12-25",
	time: null,
	from_id: "b",
	to_id: "a",
	record_id: null,
	image_id: null,
	created_at: 0,
	...data,
})

const ledger = (records: LedgerRecord[], transfers: Transfer[] = []): Ledger => ({
	id: "l1",
	title: "Korea",
	icon: "🇰🇷",
	currency: "KRW",
	people,
	records,
	transfers,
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
		expect(parseDecimal("12.5", 2)).toBe(1250)
		expect(parseDecimal(".5", 2)).toBe(50)
		expect(parseDecimal("12.5", 0)).toBeNull()
		expect(parseDecimal("12.505", 2)).toBeNull()
		expect(parseDecimal("", 2)).toBeNull()
		expect(parseDecimal(".", 2)).toBeNull()
		expect(parseDecimal("-5", 2)).toBeNull()
		expect(parseDecimal("abc", 2)).toBeNull()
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

	test("linked and unlinked transfers both count", () => {
		const transfers = [transfer({ record_id: "r1" }), transfer({ id: "t2", from_id: "c" })]
		expect(balancesOf(ledger([record({})], transfers))).toEqual({ a: 0, b: 0, c: 0 })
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
	test("only transfers linked to the record count", () => {
		const transfers = [
			transfer({ record_id: "r1", amount: 100 }),
			transfer({ id: "t2", from_id: "c" }),
		]
		expect(outstandingOf(ledger([record({})], transfers), record({}))).toEqual({
			b: 233,
			c: 333,
		})
	})

	test("income is paid out by the receiver", () => {
		const income = record({ type: "income" })
		const paid = transfer({ record_id: "r1", from_id: "a", to_id: "b" })
		expect(outstandingOf(ledger([income], [paid]), income)).toEqual({ b: 0, c: 333 })
	})
})

describe("settle", () => {
	test("clears everyone in at most n - 1 payments", () => {
		const cases: Record<string, number>[] = [
			{ a: 666, b: -333, c: -333 },
			{ a: 73000, b: -16000, c: -17400, d: -17400, e: -22200 },
			{ a: 50, b: -50, c: 30, d: -30 },
			{ a: 0, b: 0 },
		]
		for (const balances of cases) {
			const left = { ...balances }
			const payments = settle(balances)
			for (const p of payments) {
				left[p.from_id]! += p.amount
				left[p.to_id]! -= p.amount
			}
			expect(Object.values(left).every(v => v === 0)).toBe(true)
			expect(payments.length).toBeLessThan(Object.keys(balances).length)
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
