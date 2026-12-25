import { HTTPException } from "hono/http-exception"
import { settlementProblem } from "~/ledger"
import {
	addedSettlementText,
	deletedText,
	receiptText,
	removalText,
	savedRecordText,
} from "~/notifications"
import { sameRecord } from "~/record-edits"
import type {
	Ledger,
	LedgerRecord,
	ReceiptInput,
	RecordInput,
	Settlement,
	SettlementInput,
} from "~/schemas"
import { type Caller, notify } from "./notifications"

/** The whole ledger, as the app and the MCP server both read it. */
export async function loadLedger(
	db: D1Database,
	ledger: Pick<Ledger, "id" | "title" | "icon" | "currency">,
): Promise<Ledger> {
	const [people, records, splits, settlements, parts] = await db.batch<Record<string, unknown>>(
		[
			"SELECT id, name FROM people WHERE ledger_id = ? ORDER BY position",
			"SELECT * FROM records WHERE ledger_id = ?",
			`SELECT record_splits.* FROM record_splits
			JOIN records ON records.id = record_splits.record_id
			WHERE records.ledger_id = ?`,
			"SELECT * FROM settlements WHERE ledger_id = ?",
			`SELECT settlement_records.* FROM settlement_records
			JOIN settlements ON settlements.id = settlement_records.settlement_id
			WHERE settlements.ledger_id = ?`,
		].map(sql => db.prepare(sql).bind(ledger.id)),
	)

	const splitsByRecord = Map.groupBy(splits!.results, s => s.record_id)
	const partsBySettlement = Map.groupBy(parts!.results, p => p.settlement_id)
	return {
		...ledger,
		people: people!.results as Ledger["people"],
		records: records!.results.map(({ ledger_id, ...record }) => ({
			...record,
			splits: (splitsByRecord.get(record.id) ?? []).map(({ person_id, value }) => ({
				person_id,
				value,
			})),
		})) as Ledger["records"],
		settlements: settlements!.results.map(({ ledger_id, ...settlement }) => ({
			...settlement,
			records: (partsBySettlement.get(settlement.id) ?? []).map(({ record_id, amount }) => ({
				record_id,
				amount,
			})),
		})) as Ledger["settlements"],
	}
}

/**
 * Adds or changes a record. `expected` is the stored copy that the change was made from, or null for
 * a new record. Anything else being stored means someone changed it since, and saving over that
 * would undo their change without anyone seeing it.
 */
export async function saveRecord(
	db: D1Database,
	caller: Caller,
	ledgerId: string,
	id: string,
	input: RecordInput,
	expected: RecordInput | null,
) {
	const { splits, ...record } = input

	await checkNotElsewhere(db, ledgerId, "records", id)
	await checkBelongs(db, ledgerId, "people", [record.payer_id, ...splits.map(s => s.person_id)])
	await checkBelongs(db, ledgerId, "images", [record.image_id])

	// Read before the record, so that a change between the two fails the write below
	const version = await db
		.prepare("SELECT version FROM ledgers WHERE id = ?")
		.bind(ledgerId)
		.first<number>("version")
	const before = await findRecord(db, ledgerId, id)
	// An earlier try was saved, but its reply got lost
	if (sameRecord(before, input)) return
	if (!sameRecord(before, expected)) {
		throw new HTTPException(409, {
			message: "Someone changed this record, reload and try again",
		})
	}

	const writes = [
		// `version` can't be null, so this cancels the whole batch if anything was written meanwhile
		db
			.prepare(
				"UPDATE ledgers SET version = CASE version WHEN ? THEN version + 1 END WHERE id = ?",
			)
			.bind(version, ledgerId),
		deleteImage(db, "records", ledgerId, id, record.image_id),
		upsert(db, "records", { id, ledger_id: ledgerId, ...record, created_at: Date.now() }),
		db.prepare("DELETE FROM record_splits WHERE record_id = ?").bind(id),
		...splits.map(split =>
			db
				.prepare("INSERT INTO record_splits (record_id, person_id, value) VALUES (?, ?, ?)")
				.bind(id, split.person_id, split.value),
		),
	]
	try {
		await db.batch(writes)
	} catch (error) {
		if (!(error as Error).message.includes("ledgers.version")) throw error
		// Often it was another entry that changed, so this looks at the record again
		return saveRecord(db, caller, ledgerId, id, input, expected)
	}
	notify(db, caller, ledgerId, { path: `/records/${id}`, tag: id }, (ledger, actor) =>
		savedRecordText(ledger, actor, before, { ...input, id, created_at: 0 }),
	)
}

/**
 * Adds a settlement, or changes the note, date or photo of one. Its money never changes, because
 * that would be a way around needing the payer's approval to remove it.
 */
export async function saveSettlement(
	db: D1Database,
	caller: Caller,
	{ id: ledgerId, ...ledger }: Pick<Ledger, "id" | "title" | "icon" | "currency">,
	id: string,
	input: SettlementInput,
) {
	const { records, ...settlement } = input

	await checkNotElsewhere(db, ledgerId, "settlements", id)
	await checkBelongs(db, ledgerId, "people", [settlement.from_id, settlement.to_id])
	await checkBelongs(
		db,
		ledgerId,
		"records",
		records.map(r => r.record_id),
	)
	await checkBelongs(db, ledgerId, "images", [settlement.image_id])

	const current = await loadLedger(db, { id: ledgerId, ...ledger })
	const before = current.settlements.find(s => s.id === id)
	if (before && moneyOf(before) !== moneyOf(input)) {
		throw new HTTPException(409, {
			message: "A settlement's money can't be changed, so remove it and add it again",
		})
	}
	const problem = before ? null : settlementProblem(current, input)
	if (problem) throw new HTTPException(409, { message: problem })

	await db.batch([
		deleteImage(db, "settlements", ledgerId, id, settlement.image_id),
		upsert(db, "settlements", {
			id,
			ledger_id: ledgerId,
			...settlement,
			// An edit leaves it as it is. Whoever received it knows that it arrived.
			...(before
				? {}
				: { receipt: settlement.to_id === caller.personId ? "confirmed" : "unconfirmed" }),
			created_at: Date.now(),
		}),
		...(before ? [] : records).map(part =>
			db
				.prepare(
					`INSERT INTO settlement_records (settlement_id, record_id, amount) VALUES (?, ?, ?)
					ON CONFLICT DO NOTHING`,
				)
				.bind(id, part.record_id, part.amount),
		),
		bumpVersion(db, ledgerId),
	])
	if (!before) {
		notify(db, caller, ledgerId, { path: `/settlements/${id}`, tag: id }, (people, actor) =>
			addedSettlementText(people, actor, input),
		)
	}
}

/**
 * Saves whether a settlement arrived, which only the person who received it can say. Once they've
 * confirmed it they can't take that back, because that would get around `requestRemoval`.
 */
export async function saveReceipt(
	db: D1Database,
	caller: Caller,
	ledgerId: string,
	id: string,
	input: ReceiptInput,
) {
	const settlement = await findSettlement(db, ledgerId, id)
	if (!settlement) throw new HTTPException(404, { message: "This settlement doesn't exist" })
	if (settlement.to_id !== caller.personId) {
		throw new HTTPException(403, {
			message: "Only the person who received a settlement can say whether it arrived",
		})
	}
	if (settlement.receipt === input.receipt) return
	if (settlement.receipt === "confirmed") {
		throw new HTTPException(409, {
			message: "You already confirmed this, so ask the person who paid to remove it",
		})
	}

	await db.batch([
		// Either of them can remove a disputed one, so nobody has to approve that any more
		db
			.prepare(
				`UPDATE settlements SET receipt = ?1,
					removal_requested_at = iif(?1 = 'disputed', NULL, removal_requested_at),
					removal_requested_by = iif(?1 = 'disputed', NULL, removal_requested_by)
				WHERE id = ?2 AND ledger_id = ?3`,
			)
			.bind(input.receipt, id, ledgerId),
		bumpVersion(db, ledgerId),
	])
	notify(db, caller, ledgerId, { path: `/settlements/${id}`, tag: id }, (people, actor) =>
		receiptText(people, actor, settlement, input),
	)
}

/** Asks the person who paid to approve removing a settlement, or drops that request. */
export async function requestRemoval(
	db: D1Database,
	caller: Caller,
	ledgerId: string,
	id: string,
	requested: boolean,
) {
	const settlement = await findSettlement(db, ledgerId, id)
	if (!settlement) throw new HTTPException(404, { message: "This settlement doesn't exist" })
	if (settlement.receipt === "disputed") {
		throw new HTTPException(409, {
			message: "This didn't arrive, so only the two people in it can remove it",
		})
	}
	if (requested === (settlement.removal_requested_at !== null)) return

	if (requested && caller.personId) await checkBelongs(db, ledgerId, "people", [caller.personId])
	await db.batch([
		db
			.prepare(
				`UPDATE settlements SET removal_requested_at = ?, removal_requested_by = ?
				WHERE id = ? AND ledger_id = ?`,
			)
			.bind(requested ? Date.now() : null, requested ? caller.personId : null, id, ledgerId),
		bumpVersion(db, ledgerId),
	])
	notify(db, caller, ledgerId, { path: `/settlements/${id}`, tag: id }, (people, actor) =>
		removalText(people, actor, settlement, requested),
	)
}

/**
 * Deleting a record keeps its settlements, because that money still moved. Only the person who
 * paid a settlement can delete it, and everyone else has to ask them with `requestRemoval`. If it
 * never arrived, the person who should have received it can delete it too.
 */
export async function deleteEntry(
	db: D1Database,
	caller: Caller,
	table: "records" | "settlements",
	ledgerId: string,
	id: string,
) {
	const before = await (table === "records" ? findRecord : findSettlement)(db, ledgerId, id)
	const isAllowed =
		!before ||
		!("from_id" in before) ||
		before.from_id === caller.personId ||
		(before.receipt === "disputed" && before.to_id === caller.personId)
	if (!isAllowed) {
		throw new HTTPException(403, {
			message: "Only the person who paid can remove a settlement, so ask them to approve it",
		})
	}

	await db.batch([
		deleteImage(db, table, ledgerId, id, null),
		db.prepare(`DELETE FROM ${table} WHERE id = ? AND ledger_id = ?`).bind(id, ledgerId),
		bumpVersion(db, ledgerId),
	])
	if (before) {
		notify(db, caller, ledgerId, { tag: id }, (ledger, actor) =>
			deletedText(ledger, actor, before),
		)
	}
}

/** Everything about a settlement that decides who owes what. */
function moneyOf(settlement: SettlementInput) {
	return JSON.stringify([
		settlement.from_id,
		settlement.to_id,
		settlement.amount,
		settlement.currency,
		settlement.rate,
		settlement.records.map(r => `${r.record_id} ${r.amount}`).sort(),
	])
}

export function addToKeyring(
	db: D1Database,
	keyringId: string,
	ledgerId: string,
	accessKey: string,
) {
	return db
		.prepare(
			`INSERT INTO keyring_ledgers (keyring_id, ledger_id, access_key, created_at) VALUES (?, ?, ?, ?)
			ON CONFLICT (keyring_id, ledger_id) DO UPDATE SET access_key = excluded.access_key`,
		)
		.bind(keyringId, ledgerId, accessKey, Date.now())
}

/** Column names come from the schemas in `shared`, never from the request. */
export function upsert(db: D1Database, table: string, row: Record<string, string | number | null>) {
	const columns = Object.keys(row)
	const updates = columns.filter(c => !["id", "ledger_id", "created_at"].includes(c))

	return db
		.prepare(
			`INSERT INTO ${table} (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})
			ON CONFLICT (id) DO UPDATE SET ${updates.map(c => `${c} = excluded.${c}`).join(", ")}
			WHERE ${table}.ledger_id = excluded.ledger_id`,
		)
		.bind(...Object.values(row))
}

function bumpVersion(db: D1Database, ledgerId: string) {
	return db.prepare("UPDATE ledgers SET version = version + 1 WHERE id = ?").bind(ledgerId)
}

async function findRecord(db: D1Database, ledgerId: string, id: string) {
	const [records, splits] = await db.batch<Record<string, unknown>>([
		db.prepare("SELECT * FROM records WHERE id = ? AND ledger_id = ?").bind(id, ledgerId),
		db.prepare("SELECT person_id, value FROM record_splits WHERE record_id = ?").bind(id),
	])
	const record = records!.results[0]
	return record ? ({ ...record, splits: splits!.results } as LedgerRecord) : null
}

async function findSettlement(db: D1Database, ledgerId: string, id: string) {
	const [settlements, records] = await db.batch<Record<string, unknown>>([
		db.prepare("SELECT * FROM settlements WHERE id = ? AND ledger_id = ?").bind(id, ledgerId),
		db
			.prepare("SELECT record_id, amount FROM settlement_records WHERE settlement_id = ?")
			.bind(id),
	])
	const settlement = settlements!.results[0]
	return settlement ? ({ ...settlement, records: records!.results } as Settlement) : null
}

/** Deletes an entry's current image, unless it's the one being kept. */
function deleteImage(
	db: D1Database,
	table: "records" | "settlements",
	ledgerId: string,
	id: string,
	keepId: string | null,
) {
	return db
		.prepare(
			`DELETE FROM images WHERE id IS NOT ?
			AND id = (SELECT image_id FROM ${table} WHERE id = ? AND ledger_id = ?)`,
		)
		.bind(keepId, id, ledgerId)
}

/** Ids come from the client, so one could name an entry in another ledger. */
async function checkNotElsewhere(
	db: D1Database,
	ledgerId: string,
	table: "records" | "settlements",
	id: string,
) {
	const owner = await db
		.prepare(`SELECT ledger_id FROM ${table} WHERE id = ?`)
		.bind(id)
		.first<string>("ledger_id")
	if (owner && owner !== ledgerId) {
		throw new HTTPException(409, { message: "This belongs to another ledger" })
	}
}

export async function checkBelongs(
	db: D1Database,
	ledgerId: string,
	table: "people" | "records" | "images",
	ids: (string | null)[],
) {
	const unique = [...new Set(ids.filter(id => id !== null))]
	if (!unique.length) return

	const count = await db
		.prepare(
			`SELECT count(*) AS count FROM ${table}
			WHERE ledger_id = ? AND id IN (SELECT value FROM json_each(?))`,
		)
		.bind(ledgerId, JSON.stringify(unique))
		.first<number>("count")
	if (count !== unique.length) {
		throw new HTTPException(409, {
			message: "Someone changed this ledger, reload and try again",
		})
	}
}
