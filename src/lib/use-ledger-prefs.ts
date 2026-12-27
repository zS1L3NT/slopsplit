import { useState } from "react"

export type SettleMode = "pairs" | "all"

/** Boolean preference persisted per ledger in localStorage. */
export function useLedgerFlag(key: string) {
	const read = (k: string) => localStorage.getItem(k) === "1"
	const [state, setState] = useState(() => ({ key, value: read(key) }))
	const value = state.key === key ? state.value : read(key)

	const set = (next: boolean) => {
		localStorage.setItem(key, next ? "1" : "0")
		setState({ key, value: next })
	}

	return [value, set] as const
}

/** Whether Balances shows direct pairs ("Settle up") or fewer settlements ("Settle everyone"). */
export function useSettleMode(ledgerId: string) {
	const key = `settle-mode:${ledgerId}`
	const read = (k: string): SettleMode => (localStorage.getItem(k) === "all" ? "all" : "pairs")
	const [state, setState] = useState(() => ({ key, value: read(key) }))
	const value = state.key === key ? state.value : read(key)

	const set = (next: SettleMode) => {
		localStorage.setItem(key, next)
		setState({ key, value: next })
	}

	return [value, set] as const
}
