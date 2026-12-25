import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js"
import { z } from "zod"
import {
	balancesOf,
	basisOf,
	inLedgerCurrency,
	MAX_DISPUTED,
	mostOwed,
	openBetween,
	openPairs,
	outstandingOf,
	paidOf,
	resolveSplits,
	settleAll,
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
import { needsReview, shareChanges } from "~/record-edits"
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
	saveReceipt,
	saveRecord,
	saveSettlement,
} from "./ledgers"
import type { Caller } from "./notifications"

type Summary = Pick<Ledger, "id" | "title" | "icon" | "currency">
/** `me` is the person behind the connection, or null until they say. */
type Opened = Ledger & { me: string | null }
type Unlock = (ledgerId: string, password: string) => Promise<Summary & { access_key: string }>

const REPEAT_MINUTES = 10

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/

const ledgerName = z
	.string()
	.optional()
	.describe(
		"The ledger's title or id, as list_ledgers shows. Can be left out when there is only one",
	)

const person = z
	.string()
	.describe('A person\'s name, as get_ledger lists them, or "me" for the user')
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
	date: z.iso
		.date()
		.describe("YYYY-MM-DD. For today, use the date where the user is, not the UTC date"),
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

const repeat = z
	.boolean()
	.default(false)
	.describe("Only true when the user confirms they want a second, identical entry")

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
				"Splits shared costs between friends, in ledgers. Call list_ledgers first, then get_ledger to learn who is in one. " +
				"The user is one person in each ledger. If they haven't said who, ask them and call choose_person, never guess.",
		},
	)
	const callerOf = (ledger: Opened): Caller => ({
		origin: new URL(request.url).origin,
		personId: ledger.me,
		fallbackName: "An assistant",
	})

	// Only rows whose key still matches, so a changed password drops the ledger
	const ledgers = async () =>
		(
			await db
				.prepare(
					`SELECT ledgers.id, title, icon, currency, person_id FROM keyring_ledgers
					JOIN ledgers ON ledgers.id = ledger_id AND ledgers.access_key = keyring_ledgers.access_key
					WHERE keyring_id = ? ORDER BY keyring_ledgers.created_at`,
				)
				.bind(keyringId)
				.all<Summary & { person_id: string | null }>()
		).results

	const load = async (name?: string): Promise<Opened> => {
		const all = await ledgers()
		const list = all.map(l => `${l.icon} ${l.title}`).join(", ")
		if (!all.length) {
			throw new Error("No ledgers yet. Add one with add_ledger")
		}

		const matches = name
			? all.filter(l => l.id === name.trim().toLowerCase() || same(l.title, name))
			: all
		if (!matches.length) throw new Error(`No ledger called "${name}". Ledgers: ${list}`)
		if (matches.length > 1) {
			throw new Error(
				name
					? `More than one ledger is called "${name}", so ask the user which and pass its id: ${matches.map(l => l.id).join(", ")}`
					: `Say which ledger: ${list}`,
			)
		}

		const { person_id, ...ledger } = matches[0]!
		return { ...(await loadLedger(db, ledger)), me: person_id }
	}

	/** For changes, which go out to everyone else under this person's name. */
	const loadToChange = async (name?: string) => {
		const ledger = await load(name)
		if (!ledger.me) throw new Error(askWho(ledger))
		return ledger
	}

	const choosePerson = async (ledger: Opened, name: string): Promise<Opened> => {
		const { id } = finder(ledger)(name)
		await db
			.prepare(
				"UPDATE keyring_ledgers SET person_id = ? WHERE keyring_id = ? AND ledger_id = ?",
			)
			.bind(id, keyringId, ledger.id)
			.run()
		return { ...ledger, me: id }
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
				person: z
					.string()
					.optional()
					.describe(
						"Which person in the ledger the user is. Leave out unless they said, to see the names",
					),
			},
			annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
		},
		async ({ link, password, person: name }) => {
			const ledgerId = link.toLowerCase().match(UUID)?.[0]
			if (!ledgerId) throw new Error("That isn't a ledger link or id")

			const { access_key } = await unlock(ledgerId, password)
			await addToKeyring(db, keyringId, ledgerId, access_key).run()

			const ledger = await load(ledgerId)
			const added = `Added ${ledger.icon} ${ledger.title} (${ledger.currency})`
			if (!name) return text(added, ledger.me ? youAre(ledger) : askWho(ledger))
			return text(added, youAre(await choosePerson(ledger, name)))
		},
	)

	server.registerTool(
		"choose_person",
		{
			title: "Choose person",
			description:
				"Sets which person in a ledger the user is, so changes are made in their name. " +
				"Ask the user, never guess.",
			inputSchema: {
				ledger: ledgerName,
				person: z.string().describe("The user's name, as get_ledger lists it"),
			},
			annotations: { destructiveHint: false, idempotentHint: true },
		},
		async ({ ledger: ledgerId, person: name }) =>
			text(youAre(await choosePerson(await load(ledgerId), name))),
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
			description:
				"The ledger's people, currency, and records and settlements, newest first. " +
				"Use search or offset to reach older ones.",
			inputSchema: {
				ledger: ledgerName,
				search: z.string().optional().describe("Only entries with this in their title"),
				limit: z.int().min(1).max(200).default(20),
				offset: z.int().min(0).default(0).describe("How many of the newest to skip"),
			},
			annotations: { readOnlyHint: true },
		},
		async ({ ledger: ledgerId, search, limit, offset }) => {
			const ledger = await load(ledgerId)
			const name = nameOf(ledger)
			const wanted = search?.trim().toLowerCase() ?? ""

			const found = [
				...ledger.records.map(r => ({ ...r, line: recordLine(ledger, r) })),
				...ledger.settlements.map(t => ({ ...t, line: settlementLine(ledger, t) })),
			]
				.filter(e => e.title.toLowerCase().includes(wanted))
				.toSorted(
					(a, b) =>
						b.date.localeCompare(a.date) ||
						(b.time ?? "").localeCompare(a.time ?? "") ||
						b.created_at - a.created_at,
				)
			const entries = found.slice(offset, offset + limit)
			const next = offset + entries.length

			return text(
				`${ledger.icon} ${ledger.title} (${ledger.currency})`,
				`People: ${ledger.people.map(p => name(p.id)).join(", ")}`,
				ledger.me ? youAre(ledger) : askWho(ledger),
				entries.length
					? `Entries ${offset + 1} to ${next} of ${found.length}, newest first:`
					: found.length
						? `No more entries, there are only ${found.length}.`
						: wanted
							? `No entries have "${search}" in their title.`
							: "Nothing has been added yet.",
				...entries.map(e => `- ${e.date} ${e.line}`),
				...(entries.length && next < found.length
					? [`For older ones, pass offset ${next}.`]
					: []),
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
			const paid = paidOf(ledger, record)
			const payer = name(record.payer_id)
			const isExpense = record.type === "expense"

			const stateOf = (personId: string) => {
				const left = outstanding[personId]
				if (left === undefined) return isExpense ? "paid for this" : "received this"
				if (left < 0) return `overpaid by ${money(-left)}`
				if (left === 0) {
					if (paid[personId] !== shares[personId]) return "settled through balances"
					return isExpense ? "paid back" : "paid out"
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
				...Object.keys(outstanding)
					.filter(personId => !(personId in shares))
					.map(personId => `- ${name(personId)}: not in the split, ${stateOf(personId)}`),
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
				"Ask who paid if the user didn't say, never assume it was them. " +
				"Leave split_between out to split equally between everyone, " +
				"and currency out for the ledger's.",
			inputSchema: {
				ledger: ledgerName,
				...recordFields,
				currency: recordFields.currency.optional(),
				rate: recordFields.rate.optional(),
				type: recordFields.type.default("expense"),
				split_mode: recordFields.split_mode.default("shares"),
				split_between: recordFields.split_between.optional(),
				icon: recordFields.icon.default("🧾"),
				repeat,
			},
			annotations: { destructiveHint: false, idempotentHint: false },
		},
		async input => {
			const ledger = await loadToChange(input.ledger)
			const currency = input.currency ?? ledger.currency
			const amount = parse(input.amount, currency)

			const data = check(recordInput, {
				type: input.type,
				title: input.title,
				icon: input.icon,
				amount,
				currency,
				rate: await rateOf(ledger, currency, input.date, input.rate),
				date: input.date,
				time: null,
				payer_id: finder(ledger)(input.payer).id,
				split_mode: input.split_mode,
				splits: splitsOf(ledger, input.split_mode, input.split_between, amount, currency),
				image_id: null,
			})

			const twin = !input.repeat && recentTwin(ledger.records, data)
			if (twin) return text(alreadyAdded(recordLine(ledger, twin)))

			const id = crypto.randomUUID()
			await saveRecord(db, callerOf(ledger), ledger.id, id, data, null, ledger.currency)
			return text(
				`Added on ${data.date}: ${recordLine(ledger, { ...data, id, created_at: 0 })}`,
			)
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
				confirmed: z
					.boolean()
					.optional()
					.describe(
						"Only after the user agreed to the changed shares that an earlier try listed",
					),
			},
			annotations: { destructiveHint: true, idempotentHint: true },
		},
		async input => {
			const ledger = await loadToChange(input.ledger)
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

			const changes = shareChanges(ledger, { ...record, id, created_at }, data)
			if (needsReview(changes) && !input.confirmed) {
				const name = nameOf(ledger)
				const money = (value: number | null) =>
					value === null ? "not in it" : formatMoney(value, ledger.currency)
				throw new Error(
					[
						"Not saved yet, because this takes someone out of the split or changes a share that's already settled:",
						...changes.map(
							c =>
								`- ${name(c.person_id)}: ${money(c.before)} → ${money(c.after)}` +
								(c.paid || c.isClosed ? ", already settled" : ""),
						),
						"Check this with the user, then try again with confirmed set to true.",
					].join("\n"),
				)
			}

			await saveRecord(db, callerOf(ledger), ledger.id, id, data, record, ledger.currency)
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
				"Pass only amount for money that isn't for any record. " +
				"It counts straight away, and the receiver is asked whether it arrived unless they are the user.",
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
				date: settlementFields.date,
				title: settlementFields.title.default("Settlement"),
				repeat,
				more_than_owed: z
					.boolean()
					.default(false)
					.describe("Only true when the user confirms they gave more than what is owed"),
			},
			annotations: { destructiveHint: false, idempotentHint: false },
		},
		async input => {
			const ledger = await loadToChange(input.ledger)
			const find = finder(ledger)
			const from = find(input.from)
			const to = find(input.to)
			const { date } = input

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
						`Nothing is open on ${title} between ${from.name} and ${to.name}${ifDisputed(ledger)}`,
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
				throw new Error(
					`Nothing is open between ${from.name} and ${to.name}${ifDisputed(ledger)}`,
				)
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
				rate: await rateOf(ledger, currency, input.date, input.rate),
				date: input.date,
				time: null,
				from_id: from.id,
				to_id: to.id,
				records,
				image_id: null,
			})

			// Someone could have added the same money in the app, for a record or with another note
			const since = Date.now() - REPEAT_MINUTES * 60 * 1000
			const twin =
				!input.repeat &&
				ledger.settlements.find(
					s =>
						s.created_at > since &&
						s.from_id === data.from_id &&
						s.to_id === data.to_id &&
						// The same foreign money can come to something else at another rate
						((s.amount === data.amount && s.currency === data.currency) ||
							inLedgerCurrency(ledger, s) === inLedgerCurrency(ledger, data)),
				)
			if (twin) return text(alreadyAdded(settlementLine(ledger, twin)))

			const most = mostOwed(ledger, from.id, to.id)
			const given = inLedgerCurrency(ledger, data)
			if (!records.length && given > most && !input.more_than_owed) {
				const money = (value: number) => formatMoney(value, ledger.currency)
				throw new Error(
					`Nothing was added, because ${from.name} only owes ${to.name} ${money(most)} now, not ${money(given)}. ` +
						"It may be settled already. Check with the user, then try again with more_than_owed if they really gave that much.",
				)
			}

			const id = crypto.randomUUID()
			await saveSettlement(
				db,
				callerOf(ledger),
				ledger.id,
				id,
				data,
				basisOf(ledger, from.id, to.id),
			)
			const receipt = to.id === ledger.me ? "confirmed" : "unconfirmed"
			return text(`Added on ${date}: ${settlementLine(ledger, { ...data, id, receipt })}`)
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
			const ledger = await loadToChange(input.ledger)
			const settlement = ledger.settlements.find(s => s.id === input.id)
			if (!settlement) throw new Error("No settlement with that id in this ledger")

			const data = check(settlementInput, {
				...settlement,
				title: input.title ?? settlement.title,
				date: input.date ?? settlement.date,
			})
			await saveSettlement(db, callerOf(ledger), ledger.id, input.id, data)
			return text(`Saved ${settlementLine(ledger, { ...settlement, ...data })}`)
		},
	)

	server.registerTool(
		"confirm_settlement",
		{
			title: "Confirm settlement",
			description:
				"Saves whether a settlement to the user arrived. If it didn't, it stops counting and is owed again. " +
				"Once confirmed, that can't be taken back. Only call this when the user says which, never guess.",
			inputSchema: {
				ledger: ledgerName,
				id: z.uuid().describe("From get_ledger"),
				arrived: z.boolean().describe("Whether the user got the money"),
			},
			annotations: { destructiveHint: true, idempotentHint: true },
		},
		async ({ ledger: ledgerId, id, arrived }) => {
			const ledger = await loadToChange(ledgerId)
			const settlement = ledger.settlements.find(s => s.id === id)
			if (!settlement) throw new Error("No settlement with that id in this ledger")

			const receipt = arrived ? "confirmed" : "disputed"
			await saveReceipt(db, callerOf(ledger), ledger.id, id, { receipt })
			return text(`Saved ${settlementLine(ledger, { ...settlement, receipt })}`)
		},
	)

	server.registerTool(
		"delete_entry",
		{
			title: "Delete entry",
			description:
				"Deletes a record for everyone in the ledger, which can't be undone. " +
				"Only the person who paid a settlement can delete it, so for anyone else this asks them to approve it in the app. " +
				"If its receiver said it didn't arrive, they can delete it too. " +
				"Check with the user which entry they mean first.",
			inputSchema: { ledger: ledgerName, id: z.uuid().describe("From get_ledger") },
			annotations: { destructiveHint: true, idempotentHint: false },
		},
		async ({ ledger: ledgerId, id }) => {
			const ledger = await loadToChange(ledgerId)

			const settlement = ledger.settlements.find(t => t.id === id)
			if (settlement) {
				if (
					settlement.from_id === ledger.me ||
					(settlement.receipt === "disputed" && settlement.to_id === ledger.me)
				) {
					await deleteEntry(db, callerOf(ledger), "settlements", ledger.id, id)
					return text(`Removed ${settlementLine(ledger, settlement)}`)
				}
				await requestRemoval(db, callerOf(ledger), ledger.id, id, true)
				return text(
					`Asked ${nameOf(ledger)(settlement.from_id)} to approve removing this in the app. It stays until then:`,
					settlementLine(ledger, settlement),
				)
			}

			const record = recordOf(ledger, id)
			await deleteEntry(db, callerOf(ledger), "records", ledger.id, id)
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
			const name = nameOf(ledger)
			const balances = balancesOf(ledger)

			return text(
				...(ledger.me ? [youAre(ledger)] : []),
				...ledger.people.map(p => {
					const value = balances[p.id]!
					if (!value) return `- ${name(p.id)} is settled up`
					const money = formatMoney(Math.abs(value), ledger.currency)
					return value > 0
						? `- ${name(p.id)} is owed ${money}`
						: `- ${name(p.id)} owes ${money}`
				}),
			)
		},
	)

	server.registerTool(
		"settle_up",
		{
			title: "Settle up",
			description:
				"Who owes whom, and a shorter list of settlements that would clear every balance instead. Use one or the other, not both. " +
				"Once one is paid, record it with add_settlement.",
			inputSchema: { ledger: ledgerName },
			annotations: { readOnlyHint: true },
		},
		async ({ ledger: ledgerId }) => {
			const ledger = await load(ledgerId)
			const name = nameOf(ledger)
			const money = (value: number) => formatMoney(value, ledger.currency)
			const pairs = openPairs(ledger)
			const disputed = ledger.settlements.filter(s => s.receipt === "disputed")
			const disputedLines = disputed.length
				? [
						"Didn't arrive, so still owed. Left out of the lists below until removed:",
						...disputed.map(s => `- ${settlementLine(ledger, s)}`),
					]
				: []
			const all = settleAll(ledger)
			if (!pairs.length) {
				return text(
					...disputedLines,
					disputed.length > MAX_DISPUTED
						? "Too many settlements didn't arrive to work out what is left, so some of those have to be sorted out first."
						: disputed.length
							? "Nothing else to settle."
							: "Everyone is settled up.",
				)
			}

			return text(
				...(ledger.me ? [youAre(ledger)] : []),
				...disputedLines,
				"Who owes whom:",
				...pairs.map(
					p =>
						`- ${name(p.from_id)} pays ${name(p.to_id)} ${money(p.amount)} ${
							p.count
								? `for ${p.count} ${p.count === 1 ? "record" : "records"}`
								: "that isn't for a record (add this with amount)"
						}`,
				),
				...(all.length
					? [
							"Or, instead of all of those, clear everyone with settlements that aren't for records (add these with amount):",
							...all.map(
								p =>
									`- ${name(p.from_id)} pays ${name(p.to_id)} ${money(p.amount)}`,
							),
						]
					: []),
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

/** People who share a name also show their id, which `finder` takes too. */
function nameOf({ people }: Ledger) {
	return (id: string) => {
		const match = people.find(p => p.id === id)
		if (!match) return "someone removed"
		const shared = people.some(p => p.id !== id && same(p.name, match.name))
		return shared ? `${match.name} (id ${id})` : match.name
	}
}

const youAre = (ledger: Opened) => `The user is ${nameOf(ledger)(ledger.me!)}.`

const askWho = (ledger: Opened) =>
	`Ask the user which person they are, then call choose_person. People: ${ledger.people.map(p => nameOf(ledger)(p.id)).join(", ")}`

function finder(ledger: Opened) {
	const names = ledger.people.map(p => nameOf(ledger)(p.id)).join(", ")

	return (name: string) => {
		const id = name.toLowerCase().match(UUID)?.[0]
		const matches = ledger.people.filter(p => (id ? p.id === id : same(p.name, name)))
		if (matches.length > 1) {
			throw new Error(
				`More than one person is called "${name}", so ask the user which and pass their id. People: ${names}`,
			)
		}

		const match =
			matches[0] ?? (same(name, "me") && ledger.people.find(p => p.id === ledger.me))
		if (!match) throw new Error(`Nobody called "${name}". People: ${names}`)
		return match
	}
}

/** An identical entry added moments ago, which is most likely the same call sent again. */
function recentTwin<T extends LedgerRecord | Settlement>(
	entries: T[],
	input: Omit<
		T,
		"id" | "created_at" | "receipt" | "removal_requested_at" | "removal_requested_by"
	>,
) {
	const key = (entry: Partial<LedgerRecord & Settlement>) =>
		JSON.stringify([
			entry.type,
			entry.title,
			entry.amount,
			entry.currency,
			entry.date,
			entry.payer_id,
			entry.split_mode,
			entry.splits?.map(s => `${s.person_id} ${s.value}`).toSorted(),
			entry.from_id,
			entry.to_id,
			entry.records?.map(r => `${r.record_id} ${r.amount}`).toSorted(),
		])
	const since = Date.now() - REPEAT_MINUTES * 60 * 1000
	return entries.find(e => e.created_at > since && key(e) === key(input))
}

const alreadyAdded = (line: string) =>
	`Nothing was added, because the same entry was added in the last ${REPEAT_MINUTES} minutes: ${line}. ` +
	"If the user wants a second one, ask them, then call again with repeat."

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

/** Explains why something still owed isn't open. */
const ifDisputed = (ledger: Ledger) =>
	ledger.settlements.some(s => s.receipt === "disputed")
		? ". If a settlement for it didn't arrive, remove that one first"
		: ""

function settlementLine(
	ledger: Ledger,
	settlement: SettlementInput & Pick<Settlement, "id" | "receipt">,
) {
	const name = nameOf(ledger)
	const covers = settlement.records
		.map(
			r => `${recordOf(ledger, r.record_id).title} ${formatMoney(r.amount, ledger.currency)}`,
		)
		.join(", ")
	const receipt = {
		unconfirmed: `, not yet confirmed by ${name(settlement.to_id)}`,
		confirmed: "",
		disputed: `, which ${name(settlement.to_id)} didn't get, so it doesn't count`,
	}[settlement.receipt]

	return `${settlement.icon} ${settlement.title}: ${name(settlement.from_id)} paid ${name(settlement.to_id)} ${moneyOf(ledger, settlement)}${covers && `, settling ${covers}`}${receipt} (settlement ${settlement.id})`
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
	ledger: Opened,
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
