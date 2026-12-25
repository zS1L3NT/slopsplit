import { allocate, CURRENCIES, convert, parseDecimal } from "./money"
import {
	FULL_PERCENT,
	type Ledger,
	type LedgerRecord,
	PERCENT_DECIMALS,
	type Person,
	type RecordInput,
	type SplitMode,
	type Transfer,
} from "./schemas"

type Amounts = Record<string, number>

export function inLedgerCurrency(ledger: Ledger, entry: LedgerRecord | Transfer) {
	return convert(entry.amount, entry.currency, ledger.currency, entry.rate)
}

/** What each person's part of a record comes to, out of `total`. */
export function sharesOf(
	ledger: Pick<Ledger, "people">,
	record: LedgerRecord,
	total: number,
): Amounts {
	// Ledger order keeps the leftover won or cent on the same person everywhere
	const splits = ledger.people.flatMap(p => record.splits.filter(s => s.person_id === p.id))
	const parts = allocate(
		total,
		splits.map(s => s.value),
	)

	return Object.fromEntries(splits.map((s, i) => [s.person_id, parts[i]!]))
}

/** Positive means the group owes them, negative means they owe the group. */
export function balancesOf(ledger: Ledger): Amounts {
	const balances: Amounts = Object.fromEntries(ledger.people.map(p => [p.id, 0]))

	for (const record of ledger.records) {
		const total = inLedgerCurrency(ledger, record)
		const sign = record.type === "expense" ? 1 : -1

		balances[record.payer_id]! += sign * total
		for (const [personId, share] of Object.entries(sharesOf(ledger, record, total))) {
			balances[personId]! -= sign * share
		}
	}

	for (const transfer of ledger.transfers) {
		const total = inLedgerCurrency(ledger, transfer)
		balances[transfer.from_id]! += total
		balances[transfer.to_id]! -= total
	}

	return balances
}

/** What each person still has to pay back (or be paid, for income) on one record. */
export function outstandingOf(ledger: Ledger, record: LedgerRecord): Amounts {
	const outstanding = sharesOf(ledger, record, inLedgerCurrency(ledger, record))
	delete outstanding[record.payer_id]

	const sign = record.type === "expense" ? 1 : -1
	for (const transfer of ledger.transfers.filter(t => t.record_id === record.id)) {
		const total = sign * inLedgerCurrency(ledger, transfer)
		if (transfer.to_id === record.payer_id && transfer.from_id in outstanding) {
			outstanding[transfer.from_id]! -= total
		}
		if (transfer.from_id === record.payer_id && transfer.to_id in outstanding) {
			outstanding[transfer.to_id]! += total
		}
	}

	return outstanding
}

/**
 * When each person last reached zero via an unlinked transfer or when the entire ledger hit zero.
 * Single chronological pass so rendering stays O(n log n).
 */
export function settledAt(ledger: Ledger): Amounts {
	const settled: Amounts = {}
	const balances: Amounts = Object.fromEntries(ledger.people.map(p => [p.id, 0]))
	const entries = [...ledger.records, ...ledger.transfers].sort(
		(a, b) => a.created_at - b.created_at,
	)

	let i = 0
	while (i < entries.length) {
		const time = entries[i]!.created_at
		const unlinked: Transfer[] = []

		while (i < entries.length && entries[i]!.created_at === time) {
			const entry = entries[i]!
			const total = inLedgerCurrency(ledger, entry)
			if ("payer_id" in entry) {
				const sign = entry.type === "expense" ? 1 : -1
				balances[entry.payer_id]! += sign * total
				for (const [personId, share] of Object.entries(sharesOf(ledger, entry, total))) {
					balances[personId]! -= sign * share
				}
			} else {
				balances[entry.from_id]! += total
				balances[entry.to_id]! -= total
				if (!entry.record_id) unlinked.push(entry)
			}
			i++
		}

		if (Object.values(balances).every(b => b === 0)) {
			for (const person of ledger.people) settled[person.id] = time
		} else {
			for (const payment of unlinked) {
				for (const id of [payment.from_id, payment.to_id]) {
					if (balances[id] === 0) settled[id] = time
				}
			}
		}
	}

	return settled
}

/**
 * Whether an unpaid share was already closed through Balances:
 * - "settled": the whole ledger or this person reached zero after the record.
 * - "via-balances": only the payer reached zero; this person still owes the group.
 * - null: still open on this record.
 */
export function shareSettlement(
	record: LedgerRecord,
	personId: string,
	settled: Amounts,
	allSettled: boolean,
): "settled" | "via-balances" | null {
	if (allSettled) return "settled"
	const personSettled = settled[personId]
	if (personSettled !== undefined && record.created_at <= personSettled) return "settled"
	const payerSettled = settled[record.payer_id]
	if (payerSettled !== undefined && record.created_at <= payerSettled) return "via-balances"
	return null
}

/** Payments that clear every balance: at most one fewer than the number of people. */
export function settle(balances: Amounts) {
	const left = Object.entries(balances).map(([id, amount]) => ({ id, amount }))
	const payments: { from_id: string; to_id: string; amount: number }[] = []

	while (true) {
		const debtors = left.filter(l => l.amount < 0).sort((a, b) => a.amount - b.amount)
		const creditors = left.filter(l => l.amount > 0).sort((a, b) => b.amount - a.amount)
		if (!debtors[0] || !creditors[0]) return payments

		// Two people who cancel out exactly are cleared by a single payment
		const exact = debtors.find(d => creditors.some(c => c.amount === -d.amount))
		const from = exact ?? debtors[0]
		const to = (exact && creditors.find(c => c.amount === -exact.amount)) ?? creditors[0]
		const amount = Math.min(-from.amount, to.amount)

		payments.push({ from_id: from.id, to_id: to.id, amount })
		from.amount += amount
		to.amount -= amount
	}
}

/** Turns the split form into stored splits. People left blank share whatever nobody typed. */
export function resolveSplits(
	people: Person[],
	mode: SplitMode,
	typed: Record<string, string>,
	amount: number,
	currency: RecordInput["currency"],
): { splits: RecordInput["splits"]; left: number } | null {
	const decimals = { amount: CURRENCIES[currency], percent: PERCENT_DECIMALS, shares: 0 }[mode]
	const values = people.map(p => (typed[p.id] ? parseDecimal(typed[p.id]!, decimals) : undefined))
	if (values.includes(null)) return null

	const total = { amount, percent: FULL_PERCENT, shares: 0 }[mode]
	const blanks = values.filter(v => v === undefined).length
	const left =
		mode === "shares" ? 0 : total - values.reduce<number>((acc, v) => acc + (v ?? 0), 0)
	const fill = mode === "shares" ? 1 : null
	const rest = allocate(Math.max(left, 0), Array(blanks).fill(1))

	const splits = people
		.map((p, i) => ({ person_id: p.id, value: values[i] ?? fill ?? rest.shift()! }))
		.filter(s => s.value > 0)

	return { splits, left: blanks && left > 0 ? 0 : left }
}
