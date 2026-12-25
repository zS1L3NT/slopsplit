import {
	balancesOf,
	inLedgerCurrency,
	outstandingOf,
	settledAt,
	shareSettlement,
	sharesOf,
} from "./ledger"
import type { Ledger, LedgerRecord, RecordInput } from "./schemas"

/** Everything about a record that decides who owes what, in a form that compares with ===. */
export function moneyKey(
	record: Omit<RecordInput, "title" | "icon" | "date" | "time" | "image_id">,
) {
	return JSON.stringify([
		record.type,
		record.payer_id,
		record.amount,
		record.currency,
		record.rate,
		record.split_mode,
		record.splits.map(s => `${s.person_id} ${s.value}`).sort(),
	])
}

export function sameRecord(a: RecordInput | null, b: RecordInput | null) {
	if (!a || !b) return a === b
	return (
		a.title === b.title &&
		a.icon === b.icon &&
		a.date === b.date &&
		a.time === b.time &&
		a.image_id === b.image_id &&
		moneyKey(a) === moneyKey(b)
	)
}

/**
 * Puts an edit onto the record as it's stored now, where `base` is the copy the edit started from.
 * Whatever the edit didn't touch stays as stored. The money counts as one thing, because parts of
 * two different splits don't add up, so it's null when both sides changed it.
 */
export function mergeRecord(
	base: RecordInput | null,
	edited: RecordInput,
	stored: RecordInput | null,
): RecordInput | null {
	if (!stored) return base ? null : edited

	const merged = {
		...stored,
		title: edited.title === base?.title ? stored.title : edited.title,
		icon: edited.icon === base?.icon ? stored.icon : edited.icon,
		date: edited.date === base?.date ? stored.date : edited.date,
		time: edited.time === base?.time ? stored.time : edited.time,
		image_id: edited.image_id === base?.image_id ? stored.image_id : edited.image_id,
	}
	const [from, to, now] = [base && moneyKey(base), moneyKey(edited), moneyKey(stored)]
	if (to === from || to === now) return merged
	if (now !== from) return null

	const { type, payer_id, amount, currency, rate, split_mode, splits } = edited
	return { ...merged, type, payer_id, amount, currency, rate, split_mode, splits }
}

/**
 * Whose shares an edit changes, in the ledger's currency. `after` is null for someone taken out of
 * the split. `paid` is what they already settled on this record, and `isClosed` means that their
 * share was settled through balances instead.
 */
export function shareChanges(ledger: Ledger, before: LedgerRecord, edited: RecordInput) {
	const after = { ...before, ...edited }
	const old = sharesOf(ledger, before, inLedgerCurrency(ledger, before))
	const next = sharesOf(ledger, after, inLedgerCurrency(ledger, after))
	// Shares are settled with the payer, so a new one leaves what was already paid with the old one
	const isMoved = before.payer_id !== after.payer_id || before.type !== after.type

	const outstanding = outstandingOf(ledger, before)
	const settled = settledAt(ledger)
	const allSettled = Object.values(balancesOf(ledger)).every(b => b === 0)

	return ledger.people.flatMap(({ id }) => {
		const share = old[id] ?? null
		const left = outstanding[id]
		const paid = share !== null && left !== undefined ? share - left : 0
		const isClosed = !!left && shareSettlement(before, id, settled, allSettled) === "settled"

		if (share === (next[id] ?? null) && !(isMoved && (paid || isClosed))) return []
		return [{ person_id: id, before: share, after: next[id] ?? null, paid, isClosed }]
	})
}

/** The changes someone has to agree to first: anyone taken out, or who had already settled. */
export const needsReview = (changes: ReturnType<typeof shareChanges>) =>
	changes.some(c => (c.before !== null && c.after === null) || c.paid !== 0 || c.isClosed)
