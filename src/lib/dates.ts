import type { LedgerRecord, Settlement } from "~/schemas"

// Swedish formats dates as 2026-12-26 and times as 19:40
export const toDate = (date: Date) => date.toLocaleDateString("sv")
export const toTime = (date: Date) =>
	date.toLocaleTimeString("sv", { hour: "2-digit", minute: "2-digit" })

export function formatDate(date: string) {
	const now = new Date()
	if (date === toDate(now)) return "Today"

	const yesterday = new Date(now)
	yesterday.setDate(now.getDate() - 1)
	if (date === toDate(yesterday)) return "Yesterday"

	return new Date(`${date}T00:00`).toLocaleDateString("en", {
		weekday: "short",
		day: "numeric",
		month: "short",
		year: date.startsWith(`${now.getFullYear()}`) ? undefined : "numeric",
	})
}

export function formatTime(time: string) {
	return new Date(`2000-01-01T${time}`).toLocaleTimeString("en", {
		hour: "numeric",
		minute: "2-digit",
	})
}

/** Oldest first. Without a time, an entry sits where it was added, or last on an earlier day. */
export function byDate(a: LedgerRecord | Settlement, b: LedgerRecord | Settlement) {
	const [x, y] = [a, b].map(entry => {
		const added = new Date(entry.created_at)
		const time = entry.time ?? (toDate(added) === entry.date ? toTime(added) : "24:00")
		return `${entry.date} ${time}`
	}) as [string, string]

	return x.localeCompare(y) || a.created_at - b.created_at
}
