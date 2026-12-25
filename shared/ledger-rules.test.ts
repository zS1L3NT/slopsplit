import { describe, expect, test } from "vitest"
import {
	balancesOf,
	debtsOf,
	inLedgerCurrency,
	openBetween,
	openPairs,
	outstandingOf,
	paidOf,
	settleAll,
	settlementProblem,
	sharesOf,
} from "./ledger"
import type { Ledger, LedgerRecord, Settlement } from "./schemas"

type Row = ReturnType<typeof openPairs>[number]

// Random histories of everything that people can do to a ledger, with the rules that must hold after
// every step. Money can only be asked for once, so add any new kind of change here too.
const LEDGERS = 200
const STEPS = 12

describe.each([1, 2, 3, 4])("in random ledgers, set %i", seed => {
	test("what is owed always adds up to the balances", () => {
		play(seed, ledger => {
			const balances = balancesOf(ledger)
			expect(sum(Object.values(balances))).toBe(0)
			expect(netOf(ledger, debtsOf(ledger))).toEqual(balances)
		})
	})

	test("suggestions ask for exactly what is owed, and paying them clears everyone", () => {
		play(seed, ledger => {
			if (ledger.settlements.some(s => s.receipt === "disputed")) return
			const balances = balancesOf(ledger)
			const pairs = openPairs(ledger)
			expect(netOf(ledger, pairs)).toEqual(balances)
			expect(netOf(ledger, settleAll(ledger))).toEqual(balances)

			let paid = ledger
			for (const pair of pairs) {
				// People who are left owing each other in a circle don't have to pay
				if (!openPairs(paid).some(p => sameRow(p, pair) && p.amount === pair.amount))
					continue
				const settlement = payPair(paid, pair)
				expect(settlementProblem(paid, settlement)).toBeNull()
				paid = { ...paid, settlements: [...paid.settlements, settlement] }
			}
			const all = {
				...ledger,
				settlements: [...ledger.settlements, ...settleAll(ledger).map(pay)],
			}
			for (const after of [paid, all]) {
				expect(Object.values(balancesOf(after)).every(b => b === 0)).toBe(true)
				expect(debtsOf(after)).toEqual([])
				expect(settleAll(after)).toEqual([])
			}
		})
	})

	test("nothing is settled twice, whichever disputed settlements turn up", () => {
		play(seed, ledger => {
			const disputed = ledger.settlements.filter(s => s.receipt === "disputed")
			if (!disputed.length) return
			const ways = disputed.reduce<Settlement[][]>(
				(all, s) => [...all, ...all.map(arrived => [...arrived, s])],
				[[]],
			)
			const outcomes = ways.map(arrived => ({
				...ledger,
				settlements: ledger.settlements.map(s =>
					arrived.includes(s) ? { ...s, receipt: "confirmed" as const } : s,
				),
			}))
			for (const pair of openPairs(ledger)) {
				const paid = payPair(ledger, pair)
				expect(settlementProblem(ledger, paid)).toBeNull()
				for (const outcome of outcomes) {
					// Money that wasn't owed would only make them owe each other the other way
					const before = betweenTwo(outcome, pair)
					const after = { ...outcome, settlements: [...outcome.settlements, paid] }
					expect(pair.amount).toBeLessThanOrEqual(before)
					expect(betweenTwo(after, pair)).toBeGreaterThanOrEqual(0)
				}
			}
			for (const { from_id, to_id } of openPairs(ledger).filter(p => p.count)) {
				const nets = outcomes.map(outcome => betweenTwo(outcome, { from_id, to_id }))
				if (new Set(nets).size === 1) continue
				// Also when someone only settles one of the records
				for (const { amount } of openBetween(ledger, from_id, to_id)) {
					expect(amount).toBeGreaterThan(0)
					expect(amount).toBeLessThanOrEqual(Math.min(...nets))
				}
			}
			for (const settlement of settleAll(ledger)) {
				expect(settlementProblem(ledger, pay(settlement))).toBeNull()
			}
		})
	})

	test("settling any row clears that row, and leaves all others as they were", () => {
		play(seed, ledger => {
			const isDisputed = ledger.settlements.some(s => s.receipt === "disputed")
			const pairs = openPairs(ledger)
			for (const pair of pairs) {
				const paid = payPair(ledger, pair)
				const after = openPairs({ ...ledger, settlements: [...ledger.settlements, paid] })
				if (isDisputed) continue

				expect(after.some(p => sameRow(p, pair))).toBe(false)
				for (const other of after) expect(pairs).toContainEqual(other)
				// The only others that can go are people who are left owing each other in a circle
				const gone = pairs.filter(p => p !== pair && !after.some(o => sameRow(o, p)))
				expect(Object.values(netOf(ledger, gone)).every(net => net === 0)).toBe(true)
			}

			if (isDisputed) return
			const [first, ...rest] = settleAll(ledger)
			if (!first) return
			const next = { ...ledger, settlements: [...ledger.settlements, pay(first)] }
			expect(settleAll(next)).toEqual(rest)
		})
	})

	test("following any suggestion never makes the app suggest giving it back", () => {
		play(seed, ledger => {
			for (const { from_id, to_id, amount } of settleAll(ledger)) {
				const paid = pay({ from_id, to_id, amount })
				const after = { ...ledger, settlements: [...ledger.settlements, paid] }
				const back = openPairs(after).find(p => p.from_id === to_id && p.to_id === from_id)
				const already = openPairs(ledger).find(
					p => p.from_id === to_id && p.to_id === from_id,
				)
				expect(back?.amount ?? 0).toBeLessThanOrEqual(already?.amount ?? 0)
			}
		})
	})

	test("the same settlement can't be saved twice", () => {
		play(seed, ledger => {
			for (const pair of openPairs(ledger).filter(p => p.count)) {
				const paid = payPair(ledger, pair)
				expect(settlementProblem(ledger, paid)).toBeNull()
				for (const receipt of ["confirmed", "unconfirmed", "disputed"] as const) {
					const after = {
						...ledger,
						settlements: [...ledger.settlements, { ...paid, receipt }],
					}
					expect(settlementProblem(after, paid)).not.toBeNull()
				}
			}
		})
	})

	test("nobody owes more on a record than their share, and what they were given for it", () => {
		play(seed, ledger => {
			const debts = debtsOf(ledger)
			for (const record of ledger.records) {
				const shares = sharesOf(ledger, record, inLedgerCurrency(ledger, record))
				// One at a time, because giving some back doesn't undo what was settled before
				const givenBack = ledger.settlements.map(settlement =>
					paidOf({ ...ledger, settlements: [settlement] }, record),
				)
				for (const [id, left] of Object.entries(outstandingOf(ledger, record, debts))) {
					expect(left).toBeLessThanOrEqual(
						(shares[id] ?? 0) +
							sum(givenBack.map(paid => Math.max(-(paid[id] ?? 0), 0))),
					)
				}
			}
		})
	})
})

test.each([1, 2, 3, 4])("settling any records takes exactly that off each, set %i", seed => {
	const { int, random, newRecord } = randomsOf(seed)
	const people = ["a", "b"].map(id => ({ id, name: id }))
	for (let i = 0; i < LEDGERS; i++) {
		let ledger: Ledger = { ...EMPTY, people }
		for (let step = 0; step < STEPS; step++) {
			// Whole thousands for one person each, so that they often cancel out halfway through
			const [payer, other] = people.toSorted(() => random() - 0.5)
			const added = {
				...newRecord(people),
				currency: "KRW" as const,
				rate: 1,
				amount: 1000 * (1 + int(3)),
				payer_id: payer!.id,
				splits: [{ person_id: other!.id, value: 1 }],
			}
			ledger = { ...ledger, records: [...ledger.records, added] }
			const pair = openPairs(ledger).find(p => p.count)
			if (!pair || random() < 0.4) continue

			const before = openBetween(ledger, pair.from_id, pair.to_id)
			const parts = before
				.filter(() => random() < 0.7)
				.map(({ record, amount }) => ({
					record_id: record.id,
					amount:
						random() < 0.6 ? amount : Math.sign(amount) * (1 + int(Math.abs(amount))),
				}))
				.sort(() => random() - 0.5)
			const amount = sum(parts.map(p => p.amount))
			if (amount <= 0) continue

			const paid = pay({ ...pair, amount, records: parts })
			expect(settlementProblem(ledger, paid)).toBeNull()
			ledger = { ...ledger, settlements: [...ledger.settlements, paid] }

			const after = openBetween(ledger, pair.from_id, pair.to_id)
			const expected = before
				.map(({ record, amount }) => ({
					record,
					amount: amount - (parts.find(p => p.record_id === record.id)?.amount ?? 0),
				}))
				.filter(o => o.amount !== 0)
			// Unless the rest cancels out
			if (after.length) expect(after).toEqual(expected)
			else expect(sum(expected.map(o => o.amount))).toBe(0)
		}
	}
})

const sum = (values: number[]) => values.reduce((acc, v) => acc + v, 0)

function netOf(ledger: Ledger, owed: { from_id: string; to_id: string; amount: number }[]) {
	const net = Object.fromEntries(ledger.people.map(p => [p.id, 0]))
	for (const { from_id, to_id, amount } of owed) {
		net[from_id]! -= amount
		net[to_id]! += amount
	}
	return net
}

const betweenTwo = (ledger: Ledger, { from_id, to_id }: { from_id: string; to_id: string }) =>
	debtsOf(ledger).reduce((acc, d) => {
		if (d.from_id === from_id && d.to_id === to_id) return acc + d.amount
		return d.from_id === to_id && d.to_id === from_id ? acc - d.amount : acc
	}, 0)
const sameRow = (a: Row, b: Row) =>
	a.from_id === b.from_id && a.to_id === b.to_id && a.count === b.count

const EMPTY: Ledger = {
	id: "l1",
	title: "Trip",
	icon: "✈️",
	currency: "KRW",
	people: [],
	records: [],
	settlements: [],
}

let clock = 0
const pay = (data: Partial<Settlement>): Settlement => ({
	id: `s${++clock}`,
	title: "Settlement",
	icon: "💸",
	amount: 1,
	currency: "KRW",
	rate: 1,
	date: "2026-12-26",
	time: null,
	from_id: "a",
	to_id: "b",
	records: [],
	image_id: null,
	receipt: "confirmed",
	removal_requested_at: null,
	removal_requested_by: null,
	...data,
	created_at: clock,
})

/** What the app saves for one row of Settle up. */
function payPair(ledger: Ledger, { from_id, to_id, amount, count }: Row) {
	const open = count ? openBetween(ledger, from_id, to_id) : []
	const records = open.map(o => ({ record_id: o.record.id, amount: o.amount }))
	return pay({ from_id, to_id, amount, records })
}

/** Random choices that are the same every time for a seed. */
function randomsOf(seed: number) {
	let state = seed * 7919
	const random = () => {
		state = (state * 1103515245 + 12345) % 2147483648
		return state / 2147483648
	}
	const int = (max: number) => Math.floor(random() * max)
	const pick = <T>(list: T[]) => list[int(list.length)]!

	const newRecord = (people: Ledger["people"]): LedgerRecord => {
		const isForeign = random() < 0.2
		const chosen = people.filter(() => random() < 0.7)
		// Few different amounts, so that debts often cancel out or reach zero exactly
		const amount = random() < 0.5 ? 6000 * (1 + int(3)) : 1 + int(90000)
		return {
			id: `r${++clock}`,
			type: random() < 0.85 ? "expense" : "income",
			title: "Dinner",
			icon: "🍛",
			amount,
			currency: isForeign ? "SGD" : "KRW",
			rate: isForeign ? 9 + random() * 3 : 1,
			date: "2026-12-25",
			time: null,
			payer_id: pick(people).id,
			split_mode: "shares",
			splits: (chosen.length ? chosen : [pick(people)]).map(p => ({
				person_id: p.id,
				value: random() < 0.6 ? 1 : 1 + int(4),
			})),
			image_id: null,
			created_at: clock,
		}
	}
	return { random, int, pick, newRecord }
}

/** Makes random ledgers one change at a time, and checks each after every change. */
function play(seed: number, check: (ledger: Ledger) => void) {
	const { random, int, pick, newRecord } = randomsOf(seed)
	for (let i = 0; i < LEDGERS; i++) {
		const people = ["a", "b", "c", "d", "e"].slice(0, 2 + int(4)).map(id => ({ id, name: id }))
		let ledger: Ledger = { ...EMPTY, people }
		const receipt = (): Settlement["receipt"] =>
			random() < 0.15 ? "disputed" : pick(["confirmed", "unconfirmed"] as const)
		const add = (settlement: Settlement) => {
			ledger = { ...ledger, settlements: [...ledger.settlements, settlement] }
		}

		for (let step = 0; step < STEPS; step++) {
			const { records, settlements } = ledger
			const action = random()
			if (action < 0.35 || !records.length) {
				ledger = { ...ledger, records: [...records, newRecord(people)] }
			} else if (action < 0.5) {
				const pairs = openPairs(ledger)
				if (pairs.length) add({ ...payPair(ledger, pick(pairs)), receipt: receipt() })
			} else if (action < 0.58) {
				// Only some of the records, or part of one
				const pair = pick([...openPairs(ledger).filter(p => p.count), null])
				const open = pair ? openBetween(ledger, pair.from_id, pair.to_id) : []
				const one = open.find(o => o.amount > 0)
				if (pair && one) {
					const amount = 1 + int(one.amount)
					const parts = [{ record_id: one.record.id, amount }]
					add({ ...pay({ ...pair, amount, records: parts }), receipt: receipt() })
				}
			} else if (action < 0.68) {
				const all = settleAll(ledger)
				for (const settlement of all.slice(0, 1 + int(all.length))) add(pay(settlement))
			} else if (action < 0.74) {
				// Any amount someone types in, so it can be too little or too much
				const from = pick(people)
				const to = pick(people.filter(p => p !== from))
				const isForeign = random() < 0.3
				add({
					...pay({ from_id: from.id, to_id: to.id, amount: 1 + int(30000) }),
					...(isForeign && { currency: "SGD", rate: 10.7 }),
					receipt: receipt(),
				})
			} else if (action < 0.88) {
				const old = pick(records)
				const { id, created_at } = old
				const amount = Math.max(1, old.amount + int(1000) - 500)
				const edited =
					random() < 0.5 ? { ...old, amount } : { ...newRecord(people), id, created_at }
				ledger = { ...ledger, records: records.map(r => (r === old ? edited : r)) }
			} else if (action < 0.94) {
				// Settlements lose the part that was for a deleted record, as in the database
				const { id } = pick(records)
				ledger = {
					...ledger,
					records: records.filter(r => r.id !== id),
					settlements: settlements.map(s => ({
						...s,
						records: s.records.filter(r => r.record_id !== id),
					})),
				}
			} else if (settlements.length) {
				const old = pick(settlements)
				const others = settlements.filter(s => s !== old)
				const isRemoved = random() < 0.5
				const answered = { ...old, receipt: receipt() }
				ledger = { ...ledger, settlements: isRemoved ? others : [...others, answered] }
			}
			check(ledger)
		}
	}
}
