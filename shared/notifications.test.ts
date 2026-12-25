import { describe, expect, test } from "vitest"
import { deletedText, savedRecordText, savedTransferText } from "./notifications"
import type { LedgerRecord, Transfer } from "./schemas"

const ledger = {
	people: [
		{ id: "a", name: "Ann" },
		{ id: "b", name: "Ben" },
	],
}

const entry = {
	icon: "🍛",
	amount: 30000,
	currency: "KRW",
	rate: 1,
	date: "2026-12-25",
	time: null,
	image_id: null,
	created_at: 0,
} as const

const record: LedgerRecord = {
	...entry,
	id: "r1",
	type: "expense",
	title: "Dinner",
	payer_id: "a",
	split_mode: "shares",
	splits: [
		{ person_id: "a", value: 1 },
		{ person_id: "b", value: 1 },
	],
}

const transfer: Transfer = {
	...entry,
	id: "t1",
	title: "Dinner",
	from_id: "b",
	to_id: "a",
	record_id: "r1",
}

describe("records", () => {
	const saved = (data: Partial<LedgerRecord>) =>
		savedRecordText(ledger, "Ann", record, { ...record, ...data })

	test("says what was added", () => {
		expect(savedRecordText(ledger, "Ann", null, record)).toBe("Ann added Dinner, ₩30,000")
	})

	test("says how the amount changed", () => {
		expect(saved({ amount: 40000 })).toBe("Ann changed Dinner from ₩30,000 to ₩40,000")
	})

	test("says when the split or payer changed", () => {
		const text = "Ann changed who owes what for Dinner"
		expect(saved({ payer_id: "b" })).toBe(text)
		expect(saved({ splits: [{ person_id: "a", value: 1 }] })).toBe(text)
	})

	test("stays quiet when no money moved", () => {
		expect(saved({})).toBeNull()
		expect(saved({ title: "Lunch", date: "2026-12-26" })).toBeNull()
		expect(
			saved({
				split_mode: "percent",
				splits: [
					{ person_id: "b", value: 5000 },
					{ person_id: "a", value: 5000 },
				],
			}),
		).toBeNull()
	})
})

describe("transfers", () => {
	const saved = (data: Partial<Transfer>) =>
		savedTransferText(ledger, "Ann", transfer, { ...transfer, ...data })

	test("says who paid, and who marked it when that's someone else", () => {
		expect(savedTransferText(ledger, "Ben", null, transfer)).toBe(
			"Ben paid Ann ₩30,000 (Dinner)",
		)
		expect(savedTransferText(ledger, "Ann", null, transfer)).toBe(
			"Ann marked ₩30,000 from Ben to Ann as paid (Dinner)",
		)
	})

	test("says what changed, and stays quiet when no money moved", () => {
		expect(saved({ amount: 10000 })).toBe(
			"Ann changed Ben's payment to Ann from ₩30,000 to ₩10,000",
		)
		expect(saved({ from_id: "a", to_id: "b" })).toBe(
			"Ann edited a payment, now ₩30,000 from Ann to Ben",
		)
		expect(saved({ title: "Cash" })).toBeNull()
	})
})

test("says what was deleted", () => {
	expect(deletedText(ledger, "Ann", record)).toBe("Ann deleted Dinner, ₩30,000")
	expect(deletedText(ledger, "Ann", transfer)).toBe(
		"Ann deleted the ₩30,000 payment from Ben to Ann (Dinner)",
	)
})
