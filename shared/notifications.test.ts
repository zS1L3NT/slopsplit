import { describe, expect, test } from "vitest"
import {
	addedSettlementText,
	deletedText,
	receiptText,
	removalText,
	savedRecordText,
} from "./notifications"
import type { LedgerRecord, Settlement } from "./schemas"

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

const settlement: Settlement = {
	...entry,
	id: "t1",
	title: "Dinner",
	from_id: "b",
	to_id: "a",
	records: [{ record_id: "r1", amount: 30000 }],
	receipt: "confirmed",
	removal_requested_at: null,
	removal_requested_by: null,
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

describe("settlements", () => {
	test("says who paid, and who marked it when that's someone else", () => {
		expect(addedSettlementText(ledger, "Ben", settlement)).toBe(
			"Ben paid Ann ₩30,000, settling 1 record",
		)
		expect(addedSettlementText(ledger, "Ann", { ...settlement, records: [] })).toBe(
			"Ann marked ₩30,000 from Ben to Ann as paid",
		)
	})

	test("says whether it arrived", () => {
		expect(receiptText(ledger, "Ann", settlement, { receipt: "confirmed" })).toBe(
			"Ann got Ben's ₩30,000 settlement",
		)
		expect(receiptText(ledger, "Ann", settlement, { receipt: "disputed" })).toBe(
			"Ann didn't get Ben's ₩30,000 settlement, so it no longer counts",
		)
	})

	test("says who has to approve a removal", () => {
		expect(removalText(ledger, "Ann", settlement, true)).toBe(
			"Ann wants to remove Ben's ₩30,000 settlement to Ann. Ben has to approve",
		)
		expect(removalText(ledger, "Ben", settlement, false)).toBe(
			"Ben kept Ben's ₩30,000 settlement to Ann",
		)
	})
})

test("says what was deleted", () => {
	expect(deletedText(ledger, "Ann", record)).toBe("Ann deleted Dinner, ₩30,000")
	expect(deletedText(ledger, "Ann", settlement)).toBe(
		"Ann removed the ₩30,000 settlement from Ben to Ann",
	)
})
