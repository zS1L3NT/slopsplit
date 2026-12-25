import { describe, expect, test } from "vitest"
import { mergeRecord, needsReview, sameRecord, shareChanges } from "./record-edits"
import type { Ledger, LedgerRecord, RecordInput, Settlement } from "./schemas"

const people = ["a", "b", "c"].map(id => ({ id, name: id.toUpperCase() }))
const split = (values: Record<string, number>) =>
	Object.entries(values).map(([person_id, value]) => ({ person_id, value }))

const base: RecordInput = {
	type: "expense",
	title: "Dinner",
	icon: "🍛",
	amount: 900,
	currency: "KRW",
	rate: 1,
	date: "2026-12-25",
	time: null,
	payer_id: "a",
	split_mode: "shares",
	splits: split({ a: 1, b: 1, c: 1 }),
	image_id: null,
}
const stored: LedgerRecord = { ...base, id: "r1", created_at: 0 }

const settlement: Settlement = {
	id: "s1",
	title: "Cash",
	icon: "💸",
	amount: 300,
	currency: "KRW",
	rate: 1,
	date: "2026-12-26",
	time: null,
	from_id: "c",
	to_id: "a",
	records: [{ record_id: "r1", amount: 300 }],
	image_id: null,
	created_at: 1,
	receipt: "confirmed",
	removal_requested_at: null,
	removal_requested_by: null,
}
const ledger = (settlements: Settlement[] = []): Ledger => ({
	id: "l1",
	title: "Trip",
	icon: "✈️",
	currency: "KRW",
	people,
	records: [stored],
	settlements,
})

test("the order of a split doesn't matter, but everything else does", () => {
	expect(sameRecord(base, { ...base, splits: base.splits.toReversed() })).toBe(true)
	expect(sameRecord(base, { ...base, time: "19:00" })).toBe(false)
	expect(sameRecord(base, { ...base, rate: 2 })).toBe(false)
	expect(sameRecord(null, null)).toBe(true)
	expect(sameRecord(base, null)).toBe(false)
})

describe("mergeRecord", () => {
	const theirs = { ...base, payer_id: "b", splits: split({ a: 1, b: 1 }) }

	test("keeps every stored value the edit didn't touch", () => {
		expect(mergeRecord(base, { ...base, title: "Lunch" }, theirs)).toEqual({
			...theirs,
			title: "Lunch",
		})
		expect(mergeRecord(base, base, theirs)).toEqual(theirs)
	})

	test("keeps their title when only the money was edited", () => {
		const edited = { ...base, amount: 1200 }
		expect(mergeRecord(base, edited, { ...base, title: "Theirs" })).toEqual({
			...edited,
			title: "Theirs",
		})
	})

	test("refuses to mix two changes to the money", () => {
		expect(mergeRecord(base, { ...base, amount: 1200 }, theirs)).toBeNull()
		expect(mergeRecord(base, theirs, theirs)).toEqual(theirs)
	})

	test("adds a new record, but doesn't bring back a deleted one", () => {
		expect(mergeRecord(null, base, null)).toEqual(base)
		expect(mergeRecord(base, base, null)).toBeNull()
	})
})

describe("shareChanges", () => {
	test("is empty when nobody's share moves", () => {
		expect(shareChanges(ledger([settlement]), stored, { ...base, title: "Lunch" })).toEqual([])
	})

	test("a bigger total needs no review until someone has settled", () => {
		const edited = { ...base, amount: 1200 }
		expect(needsReview(shareChanges(ledger(), stored, edited))).toBe(false)

		const changes = shareChanges(ledger([settlement]), stored, edited)
		expect(needsReview(changes)).toBe(true)
		expect(changes.find(c => c.person_id === "c")).toMatchObject({
			before: 300,
			after: 400,
			paid: 300,
		})
	})

	test("taking someone out always needs review", () => {
		const changes = shareChanges(ledger(), stored, { ...base, splits: split({ a: 1, b: 1 }) })
		expect(needsReview(changes)).toBe(true)
		expect(changes.find(c => c.person_id === "c")).toMatchObject({ before: 300, after: null })
	})

	test("a different payer matters to whoever already settled with the old one", () => {
		const changes = shareChanges(ledger([settlement]), stored, { ...base, payer_id: "b" })
		expect(changes.map(c => c.person_id)).toEqual(["c"])
		expect(needsReview(changes)).toBe(true)
	})

	test("someone settled through balances counts as settled", () => {
		const unlinked = { ...settlement, records: [] }
		const changes = shareChanges(ledger([unlinked]), stored, { ...base, amount: 1200 })
		expect(changes.find(c => c.person_id === "c")).toMatchObject({ paid: 0, isClosed: true })
		expect(needsReview(changes)).toBe(true)
	})
})
