import { allocate, CURRENCIES, convert, parseDecimal } from "./money"
import {
	FULL_PERCENT,
	type Ledger,
	type LedgerRecord,
	PERCENT_DECIMALS,
	type Person,
	type RecordInput,
	type Settlement,
	type SettlementInput,
	type SplitMode,
} from "./schemas"

type Amounts = Record<string, number>

export function inLedgerCurrency(ledger: Ledger, entry: LedgerRecord | SettlementInput) {
	return convert(entry.amount, entry.currency, ledger.currency, entry.rate)
}

/** A settlement counts unless the person who should have received it says that they didn't. */
const countedOf = (ledger: Ledger) => ledger.settlements.filter(s => s.receipt !== "disputed")

/** The ledger as if every disputed settlement had arrived, so that nothing is settled twice. */
export function withDisputed(ledger: Ledger): Ledger {
	return {
		...ledger,
		settlements: ledger.settlements.map(s => ({ ...s, receipt: "confirmed" })),
	}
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

	for (const settlement of countedOf(ledger)) {
		const total = inLedgerCurrency(ledger, settlement)
		balances[settlement.from_id]! += total
		balances[settlement.to_id]! -= total
	}

	return balances
}

/** What each person still has to pay back (or be paid, for income) on one record. */
export function outstandingOf(ledger: Ledger, record: LedgerRecord): Amounts {
	const outstanding = sharesOf(ledger, record, inLedgerCurrency(ledger, record))
	delete outstanding[record.payer_id]

	const sign = record.type === "expense" ? 1 : -1
	for (const settlement of countedOf(ledger)) {
		const part = settlement.records.find(r => r.record_id === record.id)
		if (!part) continue
		if (settlement.to_id === record.payer_id && settlement.from_id in outstanding) {
			outstanding[settlement.from_id]! -= sign * part.amount
		}
		if (settlement.from_id === record.payer_id && settlement.to_id in outstanding) {
			outstanding[settlement.to_id]! += sign * part.amount
		}
	}

	return outstanding
}

/**
 * When each person last reached zero via an unlinked settlement or when the entire ledger hit zero.
 * Single chronological pass so rendering stays O(n log n).
 */
export function settledAt(ledger: Ledger): Amounts {
	const settled: Amounts = {}
	const balances: Amounts = Object.fromEntries(ledger.people.map(p => [p.id, 0]))
	const entries = [...ledger.records, ...countedOf(ledger)].sort(
		(a, b) => a.created_at - b.created_at,
	)

	let i = 0
	while (i < entries.length) {
		const time = entries[i]!.created_at
		const unlinked: Settlement[] = []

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
				if (!entry.records.length) unlinked.push(entry)
			}
			i++
		}

		if (Object.values(balances).every(b => b === 0)) {
			for (const person of ledger.people) settled[person.id] = time
		} else {
			for (const settlement of unlinked) {
				for (const id of [settlement.from_id, settlement.to_id]) {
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
export function closedState(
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

/** Settlements that clear every balance: at most one fewer than the number of people. */
export function settle(balances: Amounts) {
	const left = Object.entries(balances).map(([id, amount]) => ({ id, amount }))
	const settlements: { from_id: string; to_id: string; amount: number }[] = []

	while (true) {
		const debtors = left.filter(l => l.amount < 0).sort((a, b) => a.amount - b.amount)
		const creditors = left.filter(l => l.amount > 0).sort((a, b) => b.amount - a.amount)
		if (!debtors[0] || !creditors[0]) return settlements

		// Two people who cancel out exactly are cleared by a single settlement
		const exact = debtors.find(d => creditors.some(c => c.amount === -d.amount))
		const from = exact ?? debtors[0]
		const to = (exact && creditors.find(c => c.amount === -exact.amount)) ?? creditors[0]
		const amount = Math.min(-from.amount, to.amount)

		settlements.push({ from_id: from.id, to_id: to.id, amount })
		from.amount += amount
		to.amount -= amount
	}
}

/**
 * The records still open between two people, and what `fromId` owes `toId` on each.
 * Negative where `toId` owes `fromId`, so that one settlement can take it off the total.
 * What a disputed settlement covers isn't open, because it still counts if it turns up.
 */
export function openBetween(current: Ledger, fromId: string, toId: string) {
	const ledger = withDisputed(current)
	const settled = settledAt(ledger)
	const allSettled = Object.values(balancesOf(ledger)).every(b => b === 0)

	return ledger.records.flatMap(record => {
		if (record.payer_id !== fromId && record.payer_id !== toId) return []
		const otherId = record.payer_id === fromId ? toId : fromId
		const left = outstandingOf(ledger, record)[otherId]
		if (!left || closedState(record, otherId, settled, allSettled)) return []

		const isOwed = (record.payer_id === toId) === (record.type === "expense")
		return [{ record, amount: isOwed ? left : -left }]
	})
}

/** Why a new settlement can't be saved, or null when its records add up and are still open. */
export function settlementProblem(ledger: Ledger, input: SettlementInput) {
	if (!input.records.length) return null

	const total = convert(input.amount, input.currency, ledger.currency, input.rate)
	if (input.records.reduce((acc, r) => acc + r.amount, 0) !== total) {
		return "The records don't add up to the settlement"
	}

	const open = new Map(
		openBetween(ledger, input.from_id, input.to_id).map(o => [o.record.id, o.amount]),
	)
	const fits = input.records.every(r => {
		const left = open.get(r.record_id) ?? 0
		return Math.sign(left) === Math.sign(r.amount) && Math.abs(r.amount) <= Math.abs(left)
	})
	return fits ? null : "Less is left on one of these records now, so go back and start again"
}

/** Everyone with records open between them, and who has to pay whom once those are netted off. */
export function openPairs(ledger: Ledger) {
	return ledger.people.flatMap((a, i) =>
		ledger.people.slice(i + 1).flatMap(b => {
			const open = openBetween(ledger, a.id, b.id)
			const net = open.reduce((acc, o) => acc + o.amount, 0)
			if (!net) return []

			const [from, to] = net > 0 ? [a, b] : [b, a]
			return [{ from_id: from.id, to_id: to.id, amount: Math.abs(net), count: open.length }]
		}),
	)
}

/** What a settlement was for, like "Settled 3 records". */
export function settledText(ledger: Pick<Ledger, "records">, settlement: SettlementInput) {
	const [first, ...others] = settlement.records
	if (!first) return "Settled balances"
	if (others.length) return `Settled ${settlement.records.length} records`
	return `Settled ${ledger.records.find(r => r.id === first.record_id)?.title ?? "1 record"}`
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
