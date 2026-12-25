import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js"
import { z } from "zod"
import {
	balancesOf,
	closedState,
	inLedgerCurrency,
	openBetween,
	openPairs,
	outstandingOf,
	resolveSplits,
	settle,
	settledAt,
	sharesOf,
} from "~/ledger"
import {
	CURRENCIES,
	CURRENCY_CODES,
	type Currency,
	formatMoney,
	parseDecimal,
	toDecimalText,
} from "~/money"
import { fetchRate } from "~/rates"
import {
	type Ledger,
	type LedgerRecord,
	PERCENT_DECIMALS,
	type Person,
	recordInput,
	type Settlement,
	type SettlementInput,
	SPLIT_MODES,
	type SplitMode,
	settlementInput,
} from "~/schemas"
import {
	addToKeyring,
	deleteEntry,
	loadLedger,
	requestRemoval,
	saveRecord,
	saveSettlement,
} from "./ledgers"
import type { Caller } from "./notifications"

type Summary = Pick<Ledger, "id" | "title" | "icon" | "currency">
type Unlock = (ledgerId: string, password: string) => Promise<Summary & { access_key: string }>

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/

const ledgerName = z
	.string()
	.optional()
	.describe(
		"The ledger's title or id, as list_ledgers shows. Can be left out when there is only one",
	)

const person = z.string().describe("A person's name, as get_ledger lists them")
const entryFields = {
	title: z.string(),
	amount: z.string().describe('In normal units as typed, like "12.50" or "30000"'),
	currency: z.enum(CURRENCY_CODES),
	rate: z
		.number()
		.positive()
		.describe(
			"How much one unit of `currency` is worth in the ledger's currency. " +
				"Leave out to look it up, unless the user gives one",
		),
	date: z.iso.date().describe("YYYY-MM-DD"),
}
const recordFields = {
	...entryFields,
	payer: person.describe("Who paid, or who received the income"),
	type: z.enum(["expense", "income"]),
	split_mode: z
		.enum(SPLIT_MODES)
		.describe("amount: money each, percent: percent each, shares: weights like 1 or 2"),
	split_between: z
		.array(
			z.object({
				person,
				value: z
					.string()
					.optional()
					.describe("Their amount, percent or shares. Blank people share what is left"),
			}),
		)
		.describe("Everyone in the split"),
	icon: z.string().describe("One emoji"),
}
const settlementFields = {
	title: z.string().describe("A short note, like how it was paid"),
	date: entryFields.date,
}

type SplitBetween = z.infer<typeof recordFields.split_between>

/** Answers one MCP request with a fresh server, so nothing is kept between requests. */
export async function handleMcp(
	request: Request,
	db: D1Database,
	keyringId: string,
	unlock: Unlock,
) {
	const server = new McpServer(
		{ name: "slopsplit", version: "1.0.0" },
		{
			instructions:
				"Splits shared costs between friends, in ledgers. Call list_ledgers first, then get_ledger to learn who is in one.",
		},
	)
	// Nobody says who is behind a connection, so its changes notify everyone
	const caller: Caller = {
		origin: new URL(request.url).origin,
		personId: null,
		fallbackName: "An assistant",
	}

	// Only rows whose key still matches, so a changed password drops the ledger
	const ledgers = async () =>
		(
			await db
				.prepare(
					`SELECT ledgers.id, title, icon, currency FROM keyring_ledgers
					JOIN ledgers ON ledgers.id = ledger_id AND ledgers.access_key = keyring_ledgers.access_key
					WHERE keyring_id = ? ORDER BY keyring_ledgers.created_at`,
				)
				.bind(keyringId)
				.all<Summary>()
		).results

	const load = async (name?: string) => {
		const all = await ledgers()
		const list = all.map(l => `${l.icon} ${l.title}`).join(", ")
		if (!all.length) {
			throw new Error("No ledgers yet. Add one with add_ledger")
		}

		const match = name
			? all.find(l => l.id === name.trim() || same(l.title, name))
			: all.length === 1 && all[0]
		if (!match) {
			throw new Error(
				name ? `No ledger called "${name}". Ledgers: ${list}` : `Say which ledger: ${list}`,
			)
		}
		return loadLedger(db, match)
	}

	server.registerTool(
		"list_ledgers",
		{
			title: "List ledgers",
			description: "The ledgers this connection can use.",
			annotations: { readOnlyHint: true },
		},
		async () => {
			const all = await ledgers()
			return text(
				...(all.length
					? all.map(l => `- ${l.icon} ${l.title} (${l.currency}, id ${l.id})`)
					: ["No ledgers yet. Add one with add_ledger."]),
			)
		},
	)

	server.registerTool(
		"add_ledger",
		{
			title: "Add ledger",
			description:
				"Lets this connection use a ledger, given its link or id and its password. " +
				"Every ledger is added this way, the first one too.",
			inputSchema: {
				link: z.string().describe("The ledger's link, or just its id"),
				password: z.string().describe("The ledger's password"),
			},
			annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
		},
		async ({ link, password }) => {
			const ledgerId = link.toLowerCase().match(UUID)?.[0]
			if (!ledgerId) throw new Error("That isn't a ledger link or id")

			const ledger = await unlock(ledgerId, password)
			await addToKeyring(db, keyringId, ledger.id, ledger.access_key).run()
			return text(`Added ${ledger.icon} ${ledger.title} (${ledger.currency})`)
		},
	)

	server.registerTool(
		"remove_ledger",
		{
			title: "Remove ledger",
			description: "Stops this connection using a ledger. The ledger itself is kept.",
			inputSchema: { ledger: z.string().describe("The ledger's title or id") },
			annotations: { destructiveHint: false, idempotentHint: true },
		},
		async ({ ledger: name }) => {
			const ledger = await load(name)
			await db
				.prepare("DELETE FROM keyring_ledgers WHERE keyring_id = ? AND ledger_id = ?")
				.bind(keyringId, ledger.id)
				.run()
			return text(`Removed ${ledger.icon} ${ledger.title} from this connection`)
		},
	)

	server.registerTool(
		"get_ledger",
		{
			title: "Get ledger",
			description: "The ledger's people, currency and latest records and settlements.",
			inputSchema: { ledger: ledgerName, limit: z.int().min(1).max(200).default(20) },
			annotations: { readOnlyHint: true },
		},
		async ({ ledger: ledgerId, limit }) => {
			const ledger = await load(ledgerId)

			const entries = [
				...ledger.records.map(r => ({ ...r, line: recordLine(ledger, r) })),
				...ledger.settlements.map(t => ({ ...t, line: settlementLine(ledger, t) })),
			]
				.toSorted(
					(a, b) =>
						b.date.localeCompare(a.date) ||
						(b.time ?? "").localeCompare(a.time ?? "") ||
						b.created_at - a.created_at,
				)
				.slice(0, limit)

			return text(
				`${ledger.icon} ${ledger.title} (${ledger.currency})`,
				`People: ${ledger.people.map(p => p.name).join(", ")}`,
				entries.length
					? `Latest ${entries.length} of ${ledger.records.length + ledger.settlements.length}, newest first:`
					: "Nothing has been added yet.",
				...entries.map(e => `- ${e.date} ${e.line}`),
			)
		},
	)

	server.registerTool(
		"get_record",
		{
			title: "Get record",
			description:
				"One record's details, the settlements linked to it, and who has paid their share back.",
			inputSchema: { ledger: ledgerName, id: z.uuid().describe("From get_ledger") },
			annotations: { readOnlyHint: true },
		},
		async ({ ledger: ledgerId, id }) => {
			const ledger = await load(ledgerId)
			const record = recordOf(ledger, id)
			const name = nameOf(ledger)
			const money = (value: number) => formatMoney(value, ledger.currency)

			const outstanding = outstandingOf(ledger, record)
			const settled = settledAt(ledger)
			const allSettled = Object.values(balancesOf(ledger)).every(b => b === 0)
			const payer = name(record.payer_id)
			const isExpense = record.type === "expense"

			const stateOf = (personId: string) => {
				const left = outstanding[personId]
				if (left === undefined) return isExpense ? "paid for this" : "received this"
				if (left < 0) return `overpaid by ${money(-left)}`
				if (left === 0) return isExpense ? "paid back" : "paid out"

				const settlement = closedState(record, personId, settled, allSettled)
				if (settlement === "settled") return "settled through balances"
				if (settlement === "via-balances") {
					return `${payer} is settled up, so this is now part of the group's balances`
				}
				return isExpense
					? `still owes ${payer} ${money(left)}`
					: `still owed ${money(left)} by ${payer}`
			}

			const shares = sharesOf(ledger, record, inLedgerCurrency(ledger, record))
			const settlements = ledger.settlements.filter(s => coversRecord(s, id))
			return text(
				`${record.date} ${recordLine(ledger, record)}`,
				`Split by ${record.split_mode}:`,
				...Object.entries(shares).map(
					([personId, share]) =>
						`- ${name(personId)}: ${money(share)}, ${stateOf(personId)}`,
				),
				settlements.length ? "Linked settlements:" : "No linked settlements.",
				...settlements.map(t => `- ${t.date} ${settlementLine(ledger, t)}`),
			)
		},
	)

	server.registerTool(
		"add_record",
		{
			title: "Add record",
			description:
				"Adds an expense someone paid for the group, or income someone received for it, and splits it. " +
				"Leave split_between out to split equally between everyone, currency out for the ledger's, " +
				"and date out for today in UTC.",
			inputSchema: {
				ledger: ledgerName,
				...recordFields,
				currency: recordFields.currency.optional(),
				rate: recordFields.rate.optional(),
				date: recordFields.date.optional(),
				type: recordFields.type.default("expense"),
				split_mode: recordFields.split_mode.default("shares"),
				split_between: recordFields.split_between.optional(),
				icon: recordFields.icon.default("🧾"),
			},
			annotations: { destructiveHint: false, idempotentHint: false },
		},
		async input => {
			const ledger = await load(input.ledger)
			const currency = input.currency ?? ledger.currency
			const date = input.date ?? today()
			const amount = parse(input.amount, currency)

			const data = check(recordInput, {
				type: input.type,
				title: input.title,
				icon: input.icon,
				amount,
				currency,
				rate: await rateOf(ledger, currency, date, input.rate),
				date,
				time: null,
				payer_id: finder(ledger)(input.payer).id,
				split_mode: input.split_mode,
				splits: splitsOf(ledger, input.split_mode, input.split_between, amount, currency),
				image_id: null,
			})

			const id = crypto.randomUUID()
			await saveRecord(db, caller, ledger.id, id, data)
			return text(`Added ${recordLine(ledger, { ...data, id, created_at: 0 })}`)
		},
	)

	server.registerTool(
		"edit_record",
		{
			title: "Edit record",
			description:
				"Changes a record. Only pass what should change, the rest is kept. " +
				"split_between replaces the whole split, so list everyone in it.",
			inputSchema: {
				ledger: ledgerName,
				id: z.uuid().describe("From get_ledger"),
				...z.object(recordFields).partial().shape,
			},
			annotations: { destructiveHint: true, idempotentHint: true },
		},
		async input => {
			const ledger = await load(input.ledger)
			const { id, created_at, ...record } = recordOf(ledger, input.id)
			const { amount, currency, rate, date } = await editedEntry(ledger, record, input)
			const mode = input.split_mode ?? record.split_mode

			if (!input.split_between) {
				if (mode !== record.split_mode) {
					throw new Error("Changing split_mode needs split_between too")
				}
				if (
					mode === "amount" &&
					(amount !== record.amount || currency !== record.currency)
				) {
					throw new Error(
						"This record is split by exact amounts, so changing the total needs split_between too",
					)
				}
			}

			const data = check(recordInput, {
				...record,
				type: input.type ?? record.type,
				title: input.title ?? record.title,
				icon: input.icon ?? record.icon,
				amount,
				currency,
				rate,
				date,
				payer_id: input.payer ? finder(ledger)(input.payer).id : record.payer_id,
				split_mode: mode,
				splits: input.split_between
					? splitsOf(ledger, mode, input.split_between, amount, currency)
					: record.splits,
			})

			await saveRecord(db, caller, ledger.id, id, data)
			return text(`Saved ${recordLine(ledger, { ...data, id, created_at })}`)
		},
	)

	server.registerTool(
		"add_settlement",
		{
			title: "Add settlement",
			description:
				"Records money one person gave another to pay back what they owe. One settlement can cover many records. " +
				"Leave records and amount out to settle everything open between the two, or list the records it covers. " +
				"Records the receiver owes on are taken off the total. " +
				"Pass only amount for money that isn't for any record. Leave date out for today in UTC.",
			inputSchema: {
				ledger: ledgerName,
				from: person.describe("Who gave the money"),
				to: person.describe("Who got it"),
				records: z
					.array(
						z.object({
							record_id: z.uuid().describe("From get_ledger"),
							amount: z
								.string()
								.optional()
								.describe(
									"Only for settling part of it, in the ledger's currency. Leave out for all that is left",
								),
						}),
					)
					.optional()
					.describe("The records this settles"),
				amount: entryFields.amount
					.optional()
					.describe(
						"Only when no records are listed. " +
							'In normal units, like "12.50" or "30000"',
					),
				currency: entryFields.currency.optional().describe("Only together with amount"),
				rate: entryFields.rate.optional(),
				date: settlementFields.date.optional(),
				title: settlementFields.title.default("Settlement"),
			},
			annotations: { destructiveHint: false, idempotentHint: false },
		},
		async input => {
			const ledger = await load(input.ledger)
			const find = finder(ledger)
			const from = find(input.from)
			const to = find(input.to)
			const date = input.date ?? today()

			if (input.records && input.amount) {
				throw new Error(
					"Pass records or amount, not both, because the records decide the amount",
				)
			}
			if (!input.amount && input.currency && input.currency !== ledger.currency) {
				throw new Error(`A settlement of records is in ${ledger.currency}`)
			}

			const open = input.amount ? [] : openBetween(ledger, from.id, to.id)
			const records = (
				input.records ?? open.map(o => ({ record_id: o.record.id, amount: undefined }))
			).map(({ record_id, amount }) => {
				const left = open.find(o => o.record.id === record_id)?.amount
				if (!left) {
					const { title } = recordOf(ledger, record_id)
					throw new Error(
						`Nothing is open on ${title} between ${from.name} and ${to.name}`,
					)
				}
				return {
					record_id,
					amount: amount ? Math.sign(left) * parse(amount, ledger.currency) : left,
				}
			})

			const currency = input.amount ? (input.currency ?? ledger.currency) : ledger.currency
			const amount = input.amount
				? parse(input.amount, currency)
				: records.reduce((acc, r) => acc + r.amount, 0)
			if (!records.length && !input.amount) {
				throw new Error(`Nothing is open between ${from.name} and ${to.name}`)
			}
			if (amount <= 0) {
				throw new Error(
					`${from.name} doesn't owe ${to.name} anything on these once they're netted off`,
				)
			}

			const data = check(settlementInput, {
				title: input.title,
				icon: "💸",
				amount,
				currency,
				rate: await rateOf(ledger, currency, date, input.rate),
				date,
				time: null,
				from_id: from.id,
				to_id: to.id,
				records,
				image_id: null,
			})

			const id = crypto.randomUUID()
			// An assistant can't attach a screenshot, so people add one in the app
			await saveSettlement(db, caller, ledger, id, data, { needsPhoto: false })
			return text(`Added ${settlementLine(ledger, { ...data, id })}`)
		},
	)

	server.registerTool(
		"edit_settlement",
		{
			title: "Edit settlement",
			description:
				"Changes a settlement's note or date. Its amount, people and records can't be changed, " +
				"so remove it with delete_entry and add it again for that.",
			inputSchema: {
				ledger: ledgerName,
				id: z.uuid().describe("From get_ledger"),
				...z.object(settlementFields).partial().shape,
			},
			annotations: { destructiveHint: true, idempotentHint: true },
		},
		async input => {
			const ledger = await load(input.ledger)
			const settlement = ledger.settlements.find(s => s.id === input.id)
			if (!settlement) throw new Error("No settlement with that id in this ledger")

			const data = check(settlementInput, {
				...settlement,
				title: input.title ?? settlement.title,
				date: input.date ?? settlement.date,
			})
			await saveSettlement(db, caller, ledger, input.id, data, { needsPhoto: false })
			return text(`Saved ${settlementLine(ledger, { ...data, id: input.id })}`)
		},
	)

	server.registerTool(
		"delete_entry",
		{
			title: "Delete entry",
			description:
				"Deletes a record for everyone in the ledger, which can't be undone. " +
				"For a settlement, this only asks the person who paid to approve removing it in the app. " +
				"Check with the user which entry they mean first.",
			inputSchema: { ledger: ledgerName, id: z.uuid().describe("From get_ledger") },
			annotations: { destructiveHint: true, idempotentHint: false },
		},
		async ({ ledger: ledgerId, id }) => {
			const ledger = await load(ledgerId)

			const settlement = ledger.settlements.find(t => t.id === id)
			if (settlement) {
				await requestRemoval(db, caller, ledger.id, id, true)
				return text(
					`Asked ${nameOf(ledger)(settlement.from_id)} to approve removing this in the app. It stays until then:`,
					settlementLine(ledger, settlement),
				)
			}

			const record = recordOf(ledger, id)
			await deleteEntry(db, caller, "records", ledger.id, id)
			const linked = ledger.settlements.filter(s => coversRecord(s, id))
			return text(
				`Deleted ${recordLine(ledger, record)}`,
				...(linked.length
					? [
							"Its settlements are kept and still count towards balances:",
							...linked.map(t => `- ${settlementLine(ledger, t)}`),
						]
					: []),
			)
		},
	)

	server.registerTool(
		"get_balances",
		{
			title: "Get balances",
			description: "How much each person owes the group, or is owed by it.",
			inputSchema: { ledger: ledgerName },
			annotations: { readOnlyHint: true },
		},
		async ({ ledger: ledgerId }) => {
			const ledger = await load(ledgerId)
			const balances = balancesOf(ledger)

			return text(
				...ledger.people.map(p => {
					const value = balances[p.id]!
					if (!value) return `- ${p.name} is settled up`
					const money = formatMoney(Math.abs(value), ledger.currency)
					return value > 0 ? `- ${p.name} is owed ${money}` : `- ${p.name} owes ${money}`
				}),
			)
		},
	)

	server.registerTool(
		"settle_up",
		{
			title: "Settle up",
			description:
				"Who owes whom on open records, and the fewest settlements that would clear every balance instead. " +
				"Once one is paid, record it with add_settlement.",
			inputSchema: { ledger: ledgerName },
			annotations: { readOnlyHint: true },
		},
		async ({ ledger: ledgerId }) => {
			const ledger = await load(ledgerId)
			const name = nameOf(ledger)
			const money = (value: number) => formatMoney(value, ledger.currency)
			const pairs = openPairs(ledger)
			const fewest = settle(balancesOf(ledger))
			if (!fewest.length) return text("Everyone is settled up.")

			return text(
				...(pairs.length ? ["By record:"] : []),
				...pairs.map(
					p =>
						`- ${name(p.from_id)} pays ${name(p.to_id)} ${money(p.amount)} for ${p.count} ${p.count === 1 ? "record" : "records"}`,
				),
				"Fewest settlements, not tied to records (add these with amount):",
				...fewest.map(p => `- ${name(p.from_id)} pays ${name(p.to_id)} ${money(p.amount)}`),
			)
		},
	)

	const transport = new WebStandardStreamableHTTPServerTransport({ enableJsonResponse: true })
	await server.connect(transport)
	return transport.handleRequest(request)
}

const text = (...lines: string[]) => ({
	content: [{ type: "text" as const, text: lines.join("\n") }],
})

/** Names come from the model, so case and spacing are forgiven. */
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

const today = () => new Date().toISOString().slice(0, 10)

function nameOf(ledger: Ledger) {
	const names = new Map(ledger.people.map(p => [p.id, p.name]))
	return (id: string) => names.get(id) ?? "someone removed"
}

function finder(ledger: Ledger) {
	return (name: string) => {
		const match = ledger.people.find(p => same(p.name, name))
		if (!match) {
			throw new Error(
				`Nobody called "${name}". People: ${ledger.people.map(p => p.name).join(", ")}`,
			)
		}
		return match
	}
}

function recordOf(ledger: Ledger, id: string) {
	const record = ledger.records.find(r => r.id === id)
	if (!record) throw new Error("No record with that id in this ledger")
	return record
}

function recordLine(ledger: Ledger, record: LedgerRecord) {
	const name = nameOf(ledger)
	const split = Object.entries(sharesOf(ledger, record, inLedgerCurrency(ledger, record)))
		.map(([id, share]) => `${name(id)} ${formatMoney(share, ledger.currency)}`)
		.join(", ")
	const verb = record.type === "expense" ? "paid by" : "received by"

	return `${record.icon} ${record.title}: ${moneyOf(ledger, record)} ${verb} ${name(record.payer_id)}, split ${split} (record ${record.id})`
}

const coversRecord = (settlement: Settlement, recordId: string) =>
	settlement.records.some(r => r.record_id === recordId)

function settlementLine(ledger: Ledger, settlement: SettlementInput & { id: string }) {
	const name = nameOf(ledger)
	const covers = settlement.records
		.map(
			r => `${recordOf(ledger, r.record_id).title} ${formatMoney(r.amount, ledger.currency)}`,
		)
		.join(", ")

	return `${settlement.icon} ${settlement.title}: ${name(settlement.from_id)} paid ${name(settlement.to_id)} ${moneyOf(ledger, settlement)}${covers && `, settling ${covers}`} (settlement ${settlement.id})`
}

/** Foreign amounts also show what they came to, so a wrong rate is easy to spot. */
function moneyOf(ledger: Ledger, entry: LedgerRecord | SettlementInput) {
	const money = formatMoney(entry.amount, entry.currency)
	if (entry.currency === ledger.currency) return money
	return `${money} (${formatMoney(inLedgerCurrency(ledger, entry), ledger.currency)} at ${entry.rate})`
}

async function rateOf(ledger: Ledger, currency: Currency, date: string, given?: number) {
	if (currency === ledger.currency) return 1

	const rate = given ?? (await fetchRate(currency, ledger.currency, date))
	if (!rate) {
		throw new Error(
			`Couldn't look up the rate from ${currency} to ${ledger.currency}, so ask the user for it`,
		)
	}
	return rate
}

/** Like the app, an edit keeps the saved rate unless the currency changes. */
async function editedEntry(
	ledger: Ledger,
	entry: Pick<LedgerRecord, "amount" | "currency" | "rate" | "date">,
	input: { amount?: string; currency?: Currency; rate?: number; date?: string },
) {
	const currency = input.currency ?? entry.currency
	if (currency !== entry.currency && !input.amount) {
		throw new Error("Changing the currency needs the amount too")
	}

	const date = input.date ?? entry.date
	const kept = currency === entry.currency ? entry.rate : undefined
	return {
		amount: input.amount ? parse(input.amount, currency) : entry.amount,
		currency,
		rate: await rateOf(ledger, currency, date, input.rate ?? kept),
		date,
	}
}

function splitsOf(
	ledger: Ledger,
	mode: SplitMode,
	between: SplitBetween | undefined,
	amount: number,
	currency: Currency,
) {
	const find = finder(ledger)
	const people: Person[] = between?.map(s => find(s.person)) ?? ledger.people
	const typed = Object.fromEntries((between ?? []).map(s => [find(s.person).id, s.value ?? ""]))

	const split = resolveSplits(people, mode, typed, amount, currency)
	if (!split) throw new Error("A split value isn't a number this currency allows")
	if (split.left) {
		const left =
			mode === "amount"
				? formatMoney(Math.abs(split.left), currency)
				: `${toDecimalText(Math.abs(split.left), PERCENT_DECIMALS)}%`
		throw new Error(`The split has ${left} ${split.left > 0 ? "left to split" : "too much"}`)
	}
	return split.splits
}

function check<T extends z.ZodType>(schema: T, value: z.input<T>) {
	const { data, error } = schema.safeParse(value)
	if (error) throw new Error(error.issues[0]!.message)
	return data
}

function parse(text: string, currency: Currency) {
	const value = parseDecimal(text, CURRENCIES[currency])
	if (!value) throw new Error(`"${text}" isn't an amount in ${currency}`)
	return value
}
