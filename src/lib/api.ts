import { QueryClient, queryOptions } from "@tanstack/react-query"
import type {
	Ledger,
	LedgerInput,
	LedgerRecord,
	LedgerSummary,
	NewLedgerInput,
	PushSubscriptionInput,
	ReceiptInput,
	RecordInput,
	SettlementInput,
} from "~/schemas"

class ApiError extends Error {
	status: number

	constructor(status: number, message: string) {
		super(message)
		this.status = status
	}
}

export const queryClient = new QueryClient({
	defaultOptions: {
		queries: {
			retry: (count, error) =>
				!(error instanceof ApiError && error.status < 500) && count < 3,
		},
	},
})

async function request(method: string, path: string, body?: string) {
	// Lets the server leave this person out of the notification about their own change
	const ledgerId = path.match(/^\/ledgers\/([^/]+)/)?.[1]
	const me = ledgerId && localStorage.getItem(`me:${ledgerId}`)
	const headers = me ? { "x-person-id": me } : undefined

	const response = await fetch(`/api${path}`, { method, headers, body }).catch(() => {
		throw new Error("Can't reach the server, check your connection")
	})
	if (response.ok) return response

	const { error } = await response.json().catch(() => ({ error: "Something went wrong" }))
	throw new ApiError(response.status, error)
}

export const ledgersQuery = queryOptions({
	queryKey: ["ledgers"],
	queryFn: async (): Promise<LedgerSummary[]> => (await request("GET", "/ledgers")).json(),
})

/** Null when this browser hasn't given the ledger's password, or it has changed since. */
export const ledgerQuery = (id: string) =>
	queryOptions({
		queryKey: ["ledgers", id],
		queryFn: async (): Promise<Ledger | null> => {
			try {
				return await (await request("GET", `/ledgers/${id}`)).json()
			} catch (error) {
				if (error instanceof ApiError && error.status === 401) return null
				throw error
			}
		},
		// Picks up what friends add. Polling pauses while the tab is hidden.
		refetchInterval: query => (query.state.data === null ? false : 5000),
	})

export async function unlockLedger(id: string, password: string) {
	await request("POST", `/ledgers/${id}/unlock`, JSON.stringify({ password }))
	await queryClient.invalidateQueries(ledgersQuery)
}

export async function createLedger(input: NewLedgerInput) {
	await request("POST", "/ledgers", JSON.stringify(input))
	await queryClient.invalidateQueries(ledgersQuery)
}

export async function saveLedger(id: string, input: LedgerInput) {
	await request("PUT", `/ledgers/${id}`, JSON.stringify(input))
	await queryClient.invalidateQueries(ledgersQuery)
}

/** The ledger as it's stored right now, never a poll that started earlier. */
export async function latestLedger(id: string) {
	await queryClient.cancelQueries(ledgerQuery(id))
	const ledger = await queryClient.fetchQuery({
		...ledgerQuery(id),
		networkMode: "always",
		retry: false,
	})
	if (!ledger) throw new Error("This ledger needs its password")
	return ledger
}

/** `expected` is the stored record this changes. The server refuses if it's a different one by now. */
export async function saveRecord(
	ledgerId: string,
	id: string,
	input: RecordInput,
	expected: LedgerRecord | null,
	ledger_currency: string,
) {
	await request(
		"PUT",
		`/ledgers/${ledgerId}/records/${id}`,
		JSON.stringify({ ...input, expected, ledger_currency }),
	)

	// Shown right away, so that a slow or failed reload doesn't make it look like nothing was saved
	const saved = { ...input, id, created_at: expected?.created_at ?? Date.now() }
	queryClient.setQueryData(
		ledgerQuery(ledgerId).queryKey,
		ledger =>
			ledger && { ...ledger, records: [...ledger.records.filter(r => r.id !== id), saved] },
	)
	void queryClient.invalidateQueries(ledgerQuery(ledgerId))
}

/**
 * `basis` is for a new settlement: `basisOf` from when its amount was chosen. The server refuses if
 * it's different by now.
 */
export async function saveSettlement(
	ledgerId: string,
	id: string,
	input: SettlementInput,
	basis?: string,
) {
	const body = JSON.stringify({ ...input, basis })
	await request("PUT", `/ledgers/${ledgerId}/settlements/${id}`, body)
	await queryClient.invalidateQueries(ledgerQuery(ledgerId))
}

/** Says whether a settlement arrived. Only for the person who received it. */
export async function saveReceipt(ledgerId: string, id: string, input: ReceiptInput) {
	await request("PUT", `/ledgers/${ledgerId}/settlements/${id}/receipt`, JSON.stringify(input))
	await queryClient.invalidateQueries(ledgerQuery(ledgerId))
}

/** Asks the person who paid to approve removing a settlement, or drops that request. */
export async function requestRemoval(ledgerId: string, id: string, requested: boolean) {
	const method = requested ? "PUT" : "DELETE"
	await request(method, `/ledgers/${ledgerId}/settlements/${id}/removal`)
	await queryClient.invalidateQueries(ledgerQuery(ledgerId))
}

export async function deleteEntry(ledgerId: string, table: "records" | "settlements", id: string) {
	await request("DELETE", `/ledgers/${ledgerId}/${table}/${id}`)
	await queryClient.invalidateQueries(ledgerQuery(ledgerId))
}

export async function uploadImage(ledgerId: string, id: string, data: string) {
	await request("PUT", `/ledgers/${ledgerId}/images/${id}`, data)
}

export async function getPushKey(): Promise<string> {
	return (await request("GET", "/push-key")).json()
}

export async function savePushSubscription(ledgerId: string, input: PushSubscriptionInput) {
	await request("PUT", `/ledgers/${ledgerId}/push-subscription`, JSON.stringify(input))
}

export async function deletePushSubscription(ledgerId: string, endpoint: string) {
	await request("DELETE", `/ledgers/${ledgerId}/push-subscription`, JSON.stringify({ endpoint }))
}

export const imageUrl = (ledgerId: string, id: string) => `/api/ledgers/${ledgerId}/images/${id}`
