import { sharesOf } from "./ledger"
import { formatMoney } from "./money"
import type { Ledger, LedgerRecord, Transfer } from "./schemas"

type People = Pick<Ledger, "people">

/** What to tell friends about a saved record, or null when nobody's money moved. */
export function savedRecordText(
	ledger: People,
	actor: string,
	before: LedgerRecord | null,
	after: LedgerRecord,
) {
	if (!before) return `${actor} added ${after.title}, ${money(after)}`
	if (before.amount !== after.amount || before.currency !== after.currency) {
		return `${actor} changed ${after.title} from ${money(before)} to ${money(after)}`
	}

	const [from, to] = [before, after].map(record =>
		JSON.stringify([
			record.type,
			record.payer_id,
			record.rate,
			sharesOf(ledger, record, record.amount),
		]),
	)
	return from === to ? null : `${actor} changed who owes what for ${after.title}`
}

/** What to tell friends about a saved transfer, or null when nobody's money moved. */
export function savedTransferText(
	ledger: People,
	actor: string,
	before: Transfer | null,
	after: Transfer,
) {
	const { from, to } = names(ledger, after)

	if (!before) {
		return actor === from
			? `${from} paid ${to} ${money(after)} (${after.title})`
			: `${actor} marked ${money(after)} from ${from} to ${to} as paid (${after.title})`
	}
	if (before.amount !== after.amount || before.currency !== after.currency) {
		return `${actor} changed ${from}'s payment to ${to} from ${money(before)} to ${money(after)}`
	}
	if (
		before.from_id !== after.from_id ||
		before.to_id !== after.to_id ||
		before.rate !== after.rate
	) {
		return `${actor} edited a payment, now ${money(after)} from ${from} to ${to}`
	}
	return null
}

export function deletedText(ledger: People, actor: string, entry: LedgerRecord | Transfer) {
	if ("payer_id" in entry) return `${actor} deleted ${entry.title}, ${money(entry)}`

	const { from, to } = names(ledger, entry)
	return `${actor} deleted the ${money(entry)} payment from ${from} to ${to} (${entry.title})`
}

const money = (entry: LedgerRecord | Transfer) => formatMoney(entry.amount, entry.currency)

function names({ people }: People, transfer: Transfer) {
	const name = (id: string) => people.find(p => p.id === id)?.name ?? "Someone"
	return { from: name(transfer.from_id), to: name(transfer.to_id) }
}
