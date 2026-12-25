import { sharesOf } from "./ledger"
import { formatMoney } from "./money"
import type { Ledger, LedgerRecord, ReceiptInput, Settlement, SettlementInput } from "./schemas"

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

/** What to tell friends about a new settlement. */
export function addedSettlementText(ledger: People, actor: string, settlement: SettlementInput) {
	const { from, to } = names(ledger, settlement)
	const count = settlement.records.length
	const covers = count ? `, settling ${count} ${count === 1 ? "record" : "records"}` : ""

	return actor === from
		? `${from} paid ${to} ${money(settlement)}${covers}`
		: `${actor} marked ${money(settlement)} from ${from} to ${to} as paid${covers}`
}

/** What to tell friends when the person who received a settlement says whether it arrived. */
export function receiptText(
	ledger: People,
	actor: string,
	settlement: SettlementInput,
	{ receipt }: ReceiptInput,
) {
	const what = `${names(ledger, settlement).from}'s ${money(settlement)} settlement`
	return receipt === "confirmed"
		? `${actor} got ${what}`
		: `${actor} didn't get ${what}, so it no longer counts`
}

/** What to tell friends when someone asks to remove a settlement, or that request is dropped. */
export function removalText(
	ledger: People,
	actor: string,
	settlement: SettlementInput,
	requested: boolean,
) {
	const { from, to } = names(ledger, settlement)
	const what = `${from}'s ${money(settlement)} settlement to ${to}`
	return requested
		? `${actor} wants to remove ${what}. ${from} has to approve`
		: `${actor} kept ${what}`
}

export function deletedText(ledger: People, actor: string, entry: LedgerRecord | Settlement) {
	if ("payer_id" in entry) return `${actor} deleted ${entry.title}, ${money(entry)}`

	const { from, to } = names(ledger, entry)
	return `${actor} removed the ${money(entry)} settlement from ${from} to ${to}`
}

const money = (entry: LedgerRecord | SettlementInput) => formatMoney(entry.amount, entry.currency)

function names({ people }: People, settlement: SettlementInput) {
	const name = (id: string) => people.find(p => p.id === id)?.name ?? "Someone"
	return { from: name(settlement.from_id), to: name(settlement.to_id) }
}
