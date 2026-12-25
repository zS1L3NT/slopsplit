import { HTTPException } from "hono/http-exception"
import { deletedText, savedRecordText, savedTransferText } from "~/notifications"
import { sameRecord } from "~/record-edits"
import type { Ledger, LedgerRecord, RecordInput, Transfer, TransferInput } from "~/schemas"
import { type Caller, notify } from "./notifications"

/** The whole ledger, as the app and the MCP server both read it. */
export async function loadLedger(
	db: D1Database,
	ledger: Pick<Ledger, "id" | "title" | "icon" | "currency">,
): Promise<Ledger> {
	const [people, records, splits, transfers] = await db.batch<Record<string, unknown>>(
		[
			"SELECT id, name FROM people WHERE ledger_id = ? ORDER BY position",
			"SELECT * FROM records WHERE ledger_id = ?",
			`SELECT record_splits.* FROM record_splits
			JOIN records ON records.id = record_splits.record_id
			WHERE records.ledger_id = ?`,
			"SELECT * FROM transfers WHERE ledger_id = ?",
		].map(sql => db.prepare(sql).bind(ledger.id)),
	)

	const splitsByRecord = Map.groupBy(splits!.results, s => s.record_id)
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
		transfers: transfers!.results.map(
			({ ledger_id, ...transfer }) => transfer,
		) as Ledger["transfers"],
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

export async function saveTransfer(
	db: D1Database,
	caller: Caller,
	ledgerId: string,
	id: string,
	transfer: TransferInput,
) {
	await checkNotElsewhere(db, ledgerId, "transfers", id)
	await checkBelongs(db, ledgerId, "people", [transfer.from_id, transfer.to_id])
	await checkBelongs(db, ledgerId, "records", [transfer.record_id])
	await checkBelongs(db, ledgerId, "images", [transfer.image_id])
	const before = await findTransfer(db, ledgerId, id)

	await db.batch([
		deleteImage(db, "transfers", ledgerId, id, transfer.image_id),
		upsert(db, "transfers", { id, ledger_id: ledgerId, ...transfer, created_at: Date.now() }),
		bumpVersion(db, ledgerId),
	])
	notify(db, caller, ledgerId, { path: `/transfers/${id}`, tag: id }, (ledger, actor) =>
		savedTransferText(ledger, actor, before, { ...transfer, id, created_at: 0 }),
	)
}

/** Deleting a record keeps its transfers, which stop being linked to it. */
export async function deleteEntry(
	db: D1Database,
	caller: Caller,
	table: "records" | "transfers",
	ledgerId: string,
	id: string,
) {
	const before = await (table === "records" ? findRecord : findTransfer)(db, ledgerId, id)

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

function findTransfer(db: D1Database, ledgerId: string, id: string) {
	return db
		.prepare("SELECT * FROM transfers WHERE id = ? AND ledger_id = ?")
		.bind(id, ledgerId)
		.first<Transfer>()
}

/** Deletes an entry's current image, unless it's the one being kept. */
function deleteImage(
	db: D1Database,
	table: "records" | "transfers",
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
	table: "records" | "transfers",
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
