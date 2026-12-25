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

/** With more disputed settlements than this, nothing can be settled until some are sorted out. */
export const MAX_DISPUTED = 4

/** What `from_id` owes `to_id`. Negative when it's the other way round. */
export type Debt = {
	/** Null for money that isn't owed for any record. */
	record: LedgerRecord | null
	from_id: string
	to_id: string
	amount: number
}

export function inLedgerCurrency(ledger: Ledger, entry: LedgerRecord | SettlementInput) {
	return convert(entry.amount, entry.currency, ledger.currency, entry.rate)
}

/** A settlement counts unless the person who should have received it says that they didn't. */
const countedOf = (ledger: Ledger) => ledger.settlements.filter(s => s.receipt !== "disputed")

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

/**
 * Everything still owed, which always adds up to `balancesOf`. Every screen and every settlement
 * reads what is owed from here, so that none of them can ask for something else.
 *
 * It goes through everything in the order it was added, so a new settlement only ever changes what
 * it settles. What it gives to a record comes off that record. Any other money goes:
 * 1. To what the payer owes the receiver, oldest record first. That can be through others: if B
 *    owes C and C owes A, then B giving A money settles both.
 * 2. To what the payer owes anyone else, as long as the payer owed that much overall and the
 *    receiver was owed it, like in `settleAll`. Whoever owes the receiver then owes that person.
 * 3. Whatever is left is owed back to the payer.
 */
export function debtsOf(ledger: Ledger): Debt[] {
	// What two people owe each other, by both of their ids
	const byPair = new Map<string, Debt[]>()
	const listOf = (a: string, b: string) => {
		const key = a < b ? `${a} ${b}` : `${b} ${a}`
		if (!byPair.has(key)) byPair.set(key, [])
		return byPair.get(key)!
	}
	const owedIn = (debt: Debt, fromId: string) =>
		debt.from_id === fromId ? debt.amount : -debt.amount
	const owed = (fromId: string, toId: string) =>
		listOf(fromId, toId).reduce((acc, d) => acc + owedIn(d, fromId), 0)

	const balances: Amounts = Object.fromEntries(ledger.people.map(p => [p.id, 0]))
	const move = (fromId: string, toId: string, amount: number) => {
		balances[fromId]! += amount
		balances[toId]! -= amount
	}

	/**
	 * Takes money off what one person owes another, first what isn't for a record and then the oldest
	 * record. Whatever is too much is owed back.
	 */
	const takeOff = (from_id: string, to_id: string, amount: number) => {
		const list = listOf(from_id, to_id)
		let left = amount
		for (const debt of [...list.filter(d => !d.record), ...list.filter(d => d.record)]) {
			const part = Math.min(Math.max(owedIn(debt, from_id), 0), left)
			debt.amount -= debt.from_id === from_id ? part : -part
			left -= part
		}
		if (left) {
			list.push({ record: null, from_id: to_id, to_id: from_id, amount: left })
		}
	}

	/** Changes what one person owes another for a record. */
	const change = (record: LedgerRecord, from_id: string, to_id: string, amount: number) => {
		const list = listOf(from_id, to_id)
		const debt = list.find(d => d.record?.id === record.id)
		if (debt) debt.amount += debt.from_id === from_id ? amount : -amount
		else list.push({ record, from_id, to_id, amount })
	}

	/** Money that wasn't for a record goes to one that's owed the other way. */
	const useLoose = (a: string, b: string) => {
		const list = listOf(a, b)
		const loose = list.filter(d => !d.record)
		list.splice(0, list.length, ...list.filter(d => d.record))
		for (const { from_id, to_id, amount } of loose) takeOff(to_id, from_id, amount)
	}

	/** The shortest way that one person owes another, through the people in between. */
	const pathBetween = (fromId: string, toId: string) => {
		const paths = [[fromId]]
		const seen = new Set([fromId])
		for (const path of paths) {
			for (const { id } of ledger.people) {
				if (seen.has(id) || owed(path.at(-1)!, id) <= 0) continue
				if (id === toId) return [...path, id]
				seen.add(id)
				paths.push([...path, id])
			}
		}
		return null
	}

	/** Uses money for what the payer owes the receiver, and returns what is left of it. */
	const payOff = (fromId: string, toId: string, amount: number) => {
		let left = amount
		while (left) {
			const path = pathBetween(fromId, toId)
			if (!path) break

			const steps = path.slice(1).map((id, i) => [path[i]!, id] as const)
			const part = Math.min(left, ...steps.map(([from, to]) => owed(from, to)))
			for (const [from, to] of steps) takeOff(from, to, part)
			left -= part
		}
		return left
	}

	const records = new Map(ledger.records.map(r => [r.id, r]))
	// Never before the records it's for, whatever order they were saved in
	const addedAt = (entry: LedgerRecord | Settlement) =>
		"payer_id" in entry
			? entry.created_at
			: Math.max(
					entry.created_at,
					...entry.records.map(r => records.get(r.record_id)!.created_at),
				)
	const entries = [...ledger.records, ...countedOf(ledger)].sort(
		(a, b) =>
			addedAt(a) - addedAt(b) ||
			Number("payer_id" in b) - Number("payer_id" in a) ||
			a.id.localeCompare(b.id),
	)
	for (const entry of entries) {
		const total = inLedgerCurrency(ledger, entry)

		if ("payer_id" in entry) {
			const sign = entry.type === "expense" ? 1 : -1
			for (const [personId, share] of Object.entries(sharesOf(ledger, entry, total))) {
				if (personId === entry.payer_id) continue
				move(personId, entry.payer_id, -sign * share)
				change(entry, personId, entry.payer_id, sign * share)
				useLoose(personId, entry.payer_id)
			}
		} else {
			const { from_id, to_id } = entry
			move(from_id, to_id, total)
			for (const { record_id, amount } of entry.records) {
				change(records.get(record_id)!, from_id, to_id, -amount)
			}
			useLoose(from_id, to_id)

			// Everything, unless it was for records. Deleting one of those leaves its part here.
			const rest = total - entry.records.reduce((acc, r) => acc + r.amount, 0)
			if (rest < 0) takeOff(to_id, from_id, payOff(to_id, from_id, -rest))

			let left = rest > 0 ? payOff(from_id, to_id, rest) : 0
			// Neither of them can end up past zero, because that part has to go back
			const past = Math.max(balances[from_id]!, -balances[to_id]!, 0)
			while (left > past) {
				const creditor = ledger.people.find(p => owed(from_id, p.id) > 0)?.id
				if (!creditor) break

				const debtor = ledger.people.find(p => owed(p.id, to_id) > 0)?.id
				const part = Math.min(
					left - past,
					owed(from_id, creditor),
					debtor ? owed(debtor, to_id) : left - past,
				)
				takeOff(from_id, creditor, part)
				if (debtor) takeOff(debtor, to_id, part)
				const next = debtor ?? to_id
				takeOff(creditor, next, payOff(creditor, next, part))
				left -= part
			}
			takeOff(from_id, to_id, left)
		}

		// What two people owe each other cancels out, so neither has to give the other anything. Only
		// after the whole entry, because parts of one settlement can cancel out before the rest.
		for (const list of byPair.values()) {
			const [first] = list
			if (first && owed(first.from_id, first.to_id) === 0) list.length = 0
		}
		// People who only owe each other in a circle don't have to give anyone anything
		const checked = new Set<string>()
		for (const { id } of ledger.people) {
			if (checked.has(id)) continue
			const group = [id]
			for (const member of group) {
				checked.add(member)
				for (const p of ledger.people) {
					if (!group.includes(p.id) && owed(member, p.id) !== 0) group.push(p.id)
				}
			}
			if (group.some(member => balances[member] !== 0)) continue
			for (const a of group) for (const b of group) if (a < b) listOf(a, b).length = 0
		}
	}

	return [...byPair.values()].flat().filter(debt => debt.amount !== 0)
}

/**
 * What each person still has to pay back (or be paid, for income) on one record. Negative when it
 * was too much, also for someone who settled it and was then taken out of the split.
 */
export function outstandingOf(
	ledger: Ledger,
	record: LedgerRecord,
	debts = debtsOf(ledger),
): Amounts {
	const outstanding = Object.fromEntries(
		Object.keys(sharesOf(ledger, record, 0))
			.filter(id => id !== record.payer_id)
			.map(id => [id, 0]),
	)

	const sign = record.type === "expense" ? 1 : -1
	for (const { record: owedFor, from_id, to_id, amount } of debts) {
		if (owedFor?.id !== record.id) continue
		const [personId, left] =
			to_id === record.payer_id ? [from_id, sign * amount] : [to_id, -sign * amount]
		// Between two others, it's a refund from before someone else was the payer
		if (from_id !== record.payer_id && to_id !== record.payer_id) continue
		outstanding[personId] = (outstanding[personId] ?? 0) + left
	}
	return outstanding
}

/** What each person paid back (or was paid, for income) with settlements for one record. */
export function paidOf(ledger: Ledger, record: LedgerRecord): Amounts {
	const paid: Amounts = {}
	const sign = record.type === "expense" ? 1 : -1
	for (const { from_id, to_id, records } of countedOf(ledger)) {
		const part = records.find(r => r.record_id === record.id)?.amount ?? 0
		if (to_id === record.payer_id) paid[from_id] = (paid[from_id] ?? 0) + sign * part
		if (from_id === record.payer_id) paid[to_id] = (paid[to_id] ?? 0) - sign * part
	}
	return paid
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

const isBetween = (entry: { from_id: string; to_id: string }, a: string, b: string) =>
	(entry.from_id === a && entry.to_id === b) || (entry.from_id === b && entry.to_id === a)

/**
 * What can be settled now. Money that didn't arrive may still turn up, so this only has what is
 * owed whether it does or not. Otherwise someone could settle the same thing twice.
 */
export function openDebts(ledger: Ledger): Debt[] {
	const now = debtsOf(ledger)
	const disputed = ledger.settlements.filter(s => s.receipt === "disputed")
	if (!disputed.length) return now

	// Each one doubles the ways it can turn out, so too many have to be sorted out first
	if (disputed.length > MAX_DISPUTED) return []

	const later = disputed
		.reduce<Settlement[][]>((all, s) => [...all, ...all.map(arrived => [...arrived, s])], [[]])
		.slice(1)
		.map(arrived =>
			debtsOf({
				...ledger,
				settlements: ledger.settlements.map(s =>
					arrived.includes(s) ? { ...s, receipt: "confirmed" } : s,
				),
			}),
		)
	const leastOf = (first: number, ...others: number[]) =>
		others.every(o => Math.sign(o) === Math.sign(first))
			? Math.sign(first) * Math.min(...[first, ...others].map(Math.abs))
			: 0

	return ledger.people
		.flatMap((a, i) =>
			ledger.people.slice(i + 1).flatMap(b => {
				// Every amount here is what `a` owes `b`
				const owedIn = (debts: Debt[], recordId?: string | null) =>
					debts
						.filter(d => isBetween(d, a.id, b.id))
						.filter(d => recordId === undefined || (d.record?.id ?? null) === recordId)
						.reduce((acc, d) => acc + (d.from_id === a.id ? d.amount : -d.amount), 0)
				const most = leastOf(owedIn(now), ...later.map(debts => owedIn(debts)))

				const records = [
					...new Set(now.filter(d => isBetween(d, a.id, b.id)).map(d => d.record)),
				]
				const debts = records.map(record => ({
					record,
					from_id: a.id,
					to_id: b.id,
					amount: owedIn(now, record?.id ?? null),
				}))
				const isSame = later.every(
					l =>
						owedIn(l) === owedIn(now) &&
						debts.every(d => owedIn(l, d.record?.id ?? null) === d.amount),
				)
				if (isSame) return debts

				// Only what is owed one way, so that settling any of these on its own isn't too much
				const open = debts.map(debt => {
					const amounts = later.map(l => owedIn(l, debt.record?.id ?? null))
					return {
						...debt,
						amount: leastOf(most, debt.amount) && leastOf(debt.amount, ...amounts),
					}
				})
				let extra = open.reduce((acc, d) => acc + d.amount, 0) - most
				for (const debt of open) {
					const part = leastOf(debt.amount, extra)
					debt.amount -= part
					extra -= part
				}
				return open
			}),
		)
		.filter(debt => debt.amount !== 0)
}

/**
 * The records still open between two people, and what `fromId` owes `toId` on each.
 * Negative where `toId` owes `fromId`, so that one settlement can take it off the total.
 */
export function openBetween(
	ledger: Ledger,
	fromId: string,
	toId: string,
	open = openDebts(ledger),
) {
	return open
		.filter(d => isBetween(d, fromId, toId))
		.flatMap(({ record, from_id, amount }) =>
			record ? [{ record, amount: from_id === fromId ? amount : -amount }] : [],
		)
}

/**
 * Different whenever something happens that could change what two people should settle, so that a
 * settlement is never saved from what was owed before. What is owed alone would miss one that was
 * added and then disputed, and that can be with someone else, who the money goes through.
 */
export function basisOf(ledger: Ledger, a: string, b: string) {
	const balances = balancesOf(ledger)
	const [first, second] = [a, b].sort() as [string, string]
	return JSON.stringify([
		ledger.currency,
		balances[first],
		balances[second],
		openBetween(ledger, first, second)
			.map(o => `${o.record.id} ${o.amount}`)
			.sort(),
		ledger.settlements
			.filter(s => s.receipt === "disputed" || isBetween(s, a, b))
			.map(s => `${s.id} ${s.receipt === "disputed"}`)
			.sort(),
	])
}

/** The most that one person can give another before some of it has to go back. */
export function mostOwed(ledger: Ledger, fromId: string, toId: string) {
	const isSame = (p: { from_id: string; to_id: string }) =>
		p.from_id === fromId && p.to_id === toId
	const pair = openPairs(ledger).filter(isSame)
	return Math.max(
		pair.reduce((acc, p) => acc + p.amount, 0),
		settleAll(ledger).find(isSame)?.amount ?? 0,
	)
}

/** Why an amount can't be saved, or null when the ledger can still add everything up with it. */
export function amountProblem(
	ledger: Pick<Ledger, "currency">,
	entry: Pick<RecordInput, "amount" | "currency" | "rate">,
) {
	if (entry.currency === ledger.currency && entry.rate !== 1) {
		return `The rate has to be 1, because the ledger is in ${ledger.currency} too`
	}
	return convert(entry.amount, entry.currency, ledger.currency, entry.rate) > 1e12
		? `Check the amount and rate, because this is too large in ${ledger.currency}`
		: null
}

/** Why a new settlement can't be saved, or null when its records add up and are still open. */
export function settlementProblem(ledger: Ledger, input: SettlementInput) {
	const total = convert(input.amount, input.currency, ledger.currency, input.rate)
	if (!input.records.length) {
		const { from_id, to_id } = input
		const isDisputed = ledger.settlements.some(
			s => s.receipt === "disputed" && s.from_id === from_id && s.to_id === to_id,
		)
		return !isDisputed || total <= mostOwed(ledger, from_id, to_id)
			? null
			: "An earlier settlement between these two didn't arrive. Remove it first, so it can't count twice"
	}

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

/**
 * Who has to pay whom, once what they owe each other is netted off. Money that isn't owed for a
 * record is on its own with a `count` of 0, because a settlement of records has to add up to them.
 */
export function openPairs(ledger: Ledger) {
	const debts = openDebts(ledger)
	return ledger.people.flatMap((a, i) =>
		ledger.people.slice(i + 1).flatMap(b => {
			const open = debts.filter(d => isBetween(d, a.id, b.id))
			return [open.filter(d => d.record), open.filter(d => !d.record)].flatMap(list => {
				const net = list.reduce(
					(acc, d) => acc + (d.from_id === a.id ? d.amount : -d.amount),
					0,
				)
				if (!net) return []

				const [from, to] = net > 0 ? [a, b] : [b, a]
				const count = list.filter(d => d.record).length
				return [{ from_id: from.id, to_id: to.id, amount: Math.abs(net), count }]
			})
		}),
	)
}

/**
 * A short list of settlements that clears everything in `openPairs`. Nobody gives or gets more than
 * their balance, whether or not what is disputed turns up.
 */
export function settleAll(ledger: Ledger) {
	const balances = balancesOf(ledger)
	const amounts: Amounts = Object.fromEntries(ledger.people.map(p => [p.id, 0]))
	for (const { from_id, to_id, amount } of openPairs(ledger)) {
		amounts[from_id]! -= amount
		amounts[to_id]! += amount
	}

	const [least, most] = [{ ...balances }, { ...balances }]
	for (const settlement of ledger.settlements.filter(s => s.receipt === "disputed")) {
		const total = inLedgerCurrency(ledger, settlement)
		most[settlement.from_id]! += total
		least[settlement.to_id]! -= total
	}
	return settle(
		Object.fromEntries(
			Object.entries(amounts).map(([id, amount]) => [
				id,
				amount < 0
					? Math.max(amount, Math.min(most[id]!, 0))
					: Math.min(amount, Math.max(least[id]!, 0)),
			]),
		),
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
