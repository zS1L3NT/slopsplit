import type { Currency } from "./money"

/** How much one unit of `from` is worth in `to` on a date, or null if it can't be looked up. */
export async function fetchRate(from: Currency, to: Currency, date: string) {
	const [base, target] = [from.toLowerCase(), to.toLowerCase()]

	// Today's and future dates may not be published yet
	for (const version of [date, "latest"]) {
		const rate = await fetch(
			`https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@${version}/v1/currencies/${base}.json`,
		)
			.then(response => response.json() as Promise<Record<string, Record<string, number>>>)
			.then(data => data[base]?.[target])
			.catch(() => null)
		if (rate) return Number(Number(rate).toPrecision(6))
	}

	return null
}
