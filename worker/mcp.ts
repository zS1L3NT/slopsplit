import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js"
import { z } from "zod"
import { balancesOf, inLedgerCurrency, resolveSplits, settle, sharesOf } from "~/ledger"
import {
	CURRENCIES,
	CURRENCY_CODES,
	type Currency,
	formatMoney,
	parseDecimal,
	toDecimalText,
} from "~/money"
import { type Ledger, PERCENT_DECIMALS, recordInput, SPLIT_MODES, transferInput } from "~/schemas"
import { addToKeyring, loadLedger, saveRecord, saveTransfer } from "./ledgers"

type Summary = Pick<Ledger, "id" | "title" | "icon" | "currency">
type Unlock = (ledgerId: string, password: string) => Promise<Summary & { access_key: string }>

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/

const ledgerName = z
	.string()
	.optional()
	.describe(
		"The ledger's title or id, as list_ledgers shows. Can be left out when there is only one",
	)

const amount = z.string().describe('In normal units as typed, like "12.50" or "30000"')
const person = z.string().describe("A person's name, as get_ledger lists them")
const date = z.iso.date().optional().describe("YYYY-MM-DD, today in UTC when left out")
const foreign = {
	currency: z.enum(CURRENCY_CODES).optional().describe("Left out for the ledger's currency"),
	rate: z
		.number()
		.positive()
		.optional()
		.describe("How much one unit of `currency` is worth in the ledger's currency"),
}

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
			description: "The ledger's people, currency and latest records and transfers.",
			inputSchema: { ledger: ledgerName, limit: z.int().min(1).max(200).default(20) },
			annotations: { readOnlyHint: true },
		},
		async ({ ledger: ledgerId, limit }) => {
			const ledger = await load(ledgerId)
			const name = nameOf(ledger)
			const money = (value: number) => formatMoney(value, ledger.currency)

			const entries = [
				...ledger.records.map(r => {
					const shares = sharesOf(ledger, r, inLedgerCurrency(ledger, r))
					const split = Object.entries(shares)
						.map(([id, share]) => `${name(id)} ${money(share)}`)
						.join(", ")
					const verb = r.type === "expense" ? "paid by" : "received by"
					return {
						...r,
						line: `${r.icon} ${r.title}: ${formatMoney(r.amount, r.currency)} ${verb} ${name(r.payer_id)}, split ${split} (record ${r.id})`,
					}
				}),
				...ledger.transfers.map(t => ({
					...t,
					line: `${t.icon} ${t.title}: ${name(t.from_id)} paid ${name(t.to_id)} ${formatMoney(t.amount, t.currency)} (transfer ${t.id})`,
				})),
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
					? `Latest ${entries.length} of ${ledger.records.length + ledger.transfers.length}, newest first:`
					: "Nothing has been added yet.",
				...entries.map(e => `- ${e.date} ${e.line}`),
			)
		},
	)

	server.registerTool(
		"add_record",
		{
			title: "Add record",
			description:
				"Adds an expense someone paid for the group, or income someone received for it, and splits it. " +
				"Leave split_between out to split equally between everyone.",
			inputSchema: {
				ledger: ledgerName,
				title: z.string(),
				amount,
				payer: person.describe("Who paid, or who received the income"),
				type: z.enum(["expense", "income"]).default("expense"),
				split_mode: z
					.enum(SPLIT_MODES)
					.default("shares")
					.describe(
						"amount: money each, percent: percent each, shares: weights like 1 or 2",
					),
				split_between: z
					.array(
						z.object({
							person,
							value: z
								.string()
								.optional()
								.describe(
									"Their amount, percent or shares. Blank people share what is left",
								),
						}),
					)
					.optional(),
				...foreign,
				date,
				icon: z.string().default("🧾").describe("One emoji"),
			},
			annotations: { destructiveHint: false, idempotentHint: false },
		},
		async input => {
			const ledger = await load(input.ledger)
			const find = finder(ledger)
			const { currency, rate } = currencyOf(ledger, input)
			const total = parse(input.amount, currency)

			const people = input.split_between?.map(s => find(s.person)) ?? ledger.people
			const typed = Object.fromEntries(
				(input.split_between ?? []).map(s => [find(s.person).id, s.value ?? ""]),
			)
			const split = resolveSplits(people, input.split_mode, typed, total, currency)
			if (!split) throw new Error("A split value isn't a number this currency allows")
			if (split.left) {
				const left =
					input.split_mode === "amount"
						? formatMoney(Math.abs(split.left), currency)
						: `${toDecimalText(Math.abs(split.left), PERCENT_DECIMALS)}%`
				throw new Error(
					`The split has ${left} ${split.left > 0 ? "left to split" : "too much"}`,
				)
			}

			const { data, error } = recordInput.safeParse({
				type: input.type,
				title: input.title,
				icon: input.icon,
				amount: total,
				currency,
				rate,
				date: input.date ?? today(),
				time: null,
				payer_id: find(input.payer).id,
				split_mode: input.split_mode,
				splits: split.splits,
				image_id: null,
			})
			if (error) throw new Error(error.issues[0]!.message)

			const id = crypto.randomUUID()
			await saveRecord(db, ledger.id, id, data)

			const name = nameOf(ledger)
			const record = { ...data, id, created_at: 0 }
			const shares = sharesOf(ledger, record, inLedgerCurrency(ledger, record))
			return text(
				`Added ${data.icon} ${data.title} (record ${id}). Shares:`,
				...Object.entries(shares).map(
					([personId, share]) =>
						`- ${name(personId)}: ${formatMoney(share, ledger.currency)}`,
				),
			)
		},
	)

	server.registerTool(
		"add_transfer",
		{
			title: "Add transfer",
			description:
				"Records money one person gave another, like paying back what they owe. " +
				"Pass record_id when it pays for one record.",
			inputSchema: {
				ledger: ledgerName,
				from: person.describe("Who gave the money"),
				to: person.describe("Who got it"),
				amount,
				...foreign,
				record_id: z.uuid().optional(),
				date,
				title: z.string().default("Transfer"),
			},
			annotations: { destructiveHint: false, idempotentHint: false },
		},
		async input => {
			const ledger = await load(input.ledger)
			const find = finder(ledger)
			const { currency, rate } = currencyOf(ledger, input)

			const { data, error } = transferInput.safeParse({
				title: input.title,
				icon: "💸",
				amount: parse(input.amount, currency),
				currency,
				rate,
				date: input.date ?? today(),
				time: null,
				from_id: find(input.from).id,
				to_id: find(input.to).id,
				record_id: input.record_id ?? null,
				image_id: null,
			})
			if (error) throw new Error(error.issues[0]!.message)

			const id = crypto.randomUUID()
			await saveTransfer(db, ledger.id, id, data)
			return text(
				`Added: ${input.from} paid ${input.to} ${formatMoney(data.amount, currency)} (transfer ${id})`,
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
				"The fewest payments that clear every balance. Record each one with add_transfer once it's paid.",
			inputSchema: { ledger: ledgerName },
			annotations: { readOnlyHint: true },
		},
		async ({ ledger: ledgerId }) => {
			const ledger = await load(ledgerId)
			const name = nameOf(ledger)
			const payments = settle(balancesOf(ledger))

			return text(
				...(payments.length
					? payments.map(
							p =>
								`- ${name(p.from_id)} pays ${name(p.to_id)} ${formatMoney(p.amount, ledger.currency)}`,
						)
					: ["Everyone is settled up."]),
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

function currencyOf(ledger: Ledger, input: { currency?: Currency; rate?: number }) {
	const currency = input.currency ?? ledger.currency
	if (currency === ledger.currency) return { currency, rate: 1 }
	if (!input.rate) throw new Error(`Give the rate from ${currency} to ${ledger.currency}`)
	return { currency, rate: input.rate }
}

function parse(text: string, currency: Currency) {
	const value = parseDecimal(text, CURRENCIES[currency])
	if (!value) throw new Error(`"${text}" isn't an amount in ${currency}`)
	return value
}
