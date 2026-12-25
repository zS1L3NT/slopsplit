import { z } from "zod"
import { CURRENCY_CODES } from "./money"

const id = z.uuid()
const title = z.string().trim().min(1, "Add a title").max(80)
const icon = z.string().min(1).max(32)
const currency = z.enum(CURRENCY_CODES)
// Phones add spaces and spell accents or Hangul differently, so both are evened out
const password = z.string().normalize().trim().max(200)
const newPassword = password.min(4, "Use at least 4 characters for the password")

const entry = {
	title,
	icon,
	amount: z.int().positive().max(1e12),
	currency,
	rate: z.number().positive(),
	date: z.iso.date(),
	time: z
		.string()
		.regex(/^([01]\d|2[0-3]):[0-5]\d$/)
		.nullable(),
}

export const SPLIT_MODES = ["amount", "percent", "shares"] as const

export const PERCENT_DECIMALS = 2
export const FULL_PERCENT = 100 * 10 ** PERCENT_DECIMALS

export const ledgerInput = z.object({
	title,
	icon,
	currency,
	people: z
		.array(z.object({ id, name: z.string().trim().min(1).max(40) }))
		.min(2, "Add at least 2 people")
		.max(50),
	// Left out to keep the current one
	password: newPassword.optional(),
})

export const newLedgerInput = ledgerInput.extend({ password: newPassword, id })

export const unlockInput = z.object({ password })

export const recordInput = z
	.object({
		type: z.enum(["expense", "income"]),
		...entry,
		payer_id: id,
		split_mode: z.enum(SPLIT_MODES),
		splits: z.array(z.object({ person_id: id, value: z.int().positive().max(1e12) })).min(1),
		image_id: id.nullable(),
	})
	.refine(r => new Set(r.splits.map(s => s.person_id)).size === r.splits.length, {
		error: "Someone is in the split twice",
	})
	.refine(
		r => {
			const sum = r.splits.reduce((acc, s) => acc + s.value, 0)
			if (r.split_mode === "amount") return sum === r.amount
			if (r.split_mode === "percent") return sum === FULL_PERCENT
			return true
		},
		{ error: "The split doesn't add up to the total" },
	)

export const settlementInput = z
	.object({
		...entry,
		from_id: id,
		to_id: id,
		// What goes to each record, in the ledger's currency. Negative when it's owed the other way
		records: z
			.array(
				z.object({
					record_id: id,
					amount: z
						.int()
						.min(-1e12)
						.max(1e12)
						.refine(a => a !== 0),
				}),
			)
			.max(1000),
		image_id: id.nullable(),
	})
	.refine(s => s.from_id !== s.to_id, { error: "Pick two different people" })
	.refine(s => new Set(s.records.map(r => r.record_id)).size === s.records.length, {
		error: "A record is in the settlement twice",
	})

export const RECEIPTS = ["unconfirmed", "confirmed", "disputed"] as const

/** What the person who received a settlement can say about it. */
export const receiptInput = z.object({ receipt: z.enum(RECEIPTS).exclude(["unconfirmed"]) })

// The Worker posts to this address, so only real push services are allowed
const PUSH_HOSTS = [
	"googleapis.com",
	"google.com",
	"push.apple.com",
	"push.services.mozilla.com",
	"notify.windows.com",
]

export const pushSubscriptionInput = z.object({
	endpoint: z
		.url({ protocol: /^https$/ })
		.max(1000)
		.refine(url => PUSH_HOSTS.some(host => new URL(url).hostname.endsWith(`.${host}`)), {
			error: "This browser's notifications aren't supported",
		}),
	keys: z.object({
		p256dh: z.string().regex(/^[\w-]{87}=?$/),
		auth: z.string().regex(/^[\w-]{22}(==)?$/),
	}),
	person_id: id,
})

export type LedgerInput = z.infer<typeof ledgerInput>
export type NewLedgerInput = z.infer<typeof newLedgerInput>
export type RecordInput = z.infer<typeof recordInput>
export type SettlementInput = z.infer<typeof settlementInput>
export type ReceiptInput = z.infer<typeof receiptInput>
export type PushSubscriptionInput = z.infer<typeof pushSubscriptionInput>

export type SplitMode = (typeof SPLIT_MODES)[number]
export type Person = LedgerInput["people"][number]
export type LedgerSummary = Omit<LedgerInput, "password"> & { id: string }
export type LedgerRecord = RecordInput & { id: string; created_at: number }
export type Settlement = SettlementInput & {
	id: string
	created_at: number
	/** Whether the person who received it says it arrived. It counts unless they say it didn't. */
	receipt: (typeof RECEIPTS)[number]
	/** Set while someone other than the person who paid wants it removed. */
	removal_requested_at: number | null
	/** Null when it isn't known who asked. */
	removal_requested_by: string | null
}
export type Ledger = LedgerSummary & { records: LedgerRecord[]; settlements: Settlement[] }
