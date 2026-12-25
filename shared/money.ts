// Decimals are fixed here because Intl disagrees between browsers for some currencies,
// and stored amounts depend on them.
export const CURRENCIES = {
	KRW: 0,
	SGD: 2,
	USD: 2,
	EUR: 2,
	GBP: 2,
	JPY: 0,
	AUD: 2,
	CAD: 2,
	CHF: 2,
	CNY: 2,
	HKD: 2,
	IDR: 0,
	INR: 2,
	MYR: 2,
	NZD: 2,
	PHP: 2,
	THB: 2,
	TWD: 0,
	VND: 0,
} as const

export type Currency = keyof typeof CURRENCIES

export const CURRENCY_CODES = Object.keys(CURRENCIES) as [Currency, ...Currency[]]

export function formatMoney(amount: number, currency: Currency) {
	const decimals = CURRENCIES[currency]

	return new Intl.NumberFormat("en", {
		style: "currency",
		currency,
		minimumFractionDigits: decimals,
		maximumFractionDigits: decimals,
	}).format(amount / 10 ** decimals)
}

/** Reads typed text like "1,234.5" or "12,50" into an integer with the given decimals, or null. */
export function parseDecimal(text: string, decimals: number) {
	let normalized = text.trim().replaceAll(/\s+/g, "")
	if (!normalized) return null

	// Treat a single comma with 1..decimals trailing digits (and no dot) as a decimal separator
	if (decimals > 0 && !normalized.includes(".")) {
		const commas = normalized.match(/,/g)?.length ?? 0
		if (commas === 1) {
			const [left = "", right = ""] = normalized.split(",")
			if (right.length > 0 && right.length <= decimals && /^\d*$/.test(left)) {
				normalized = `${left}.${right}`
			}
		}
	}

	// Commas anywhere else could mean a different amount, so they aren't just dropped
	if (normalized.includes(",") && !/^[1-9]\d{0,2}(,\d{3})+(\.\d*)?$/.test(normalized)) return null

	const match = normalized.replaceAll(",", "").match(/^(\d*)(?:\.(\d*))?$/)
	const [, whole = "", fraction = ""] = match ?? []
	if ((!whole && !fraction) || fraction.length > decimals) return null

	const value = Number(whole + fraction.padEnd(decimals, "0"))
	return Number.isSafeInteger(value) ? value : null
}

/**
 * Reads a typed exchange rate. "1,400" is a thousand, as it is in amounts, and "1,4" is a decimal.
 * Anything that could be read in two ways is null, because a wrong rate is a wrong amount.
 */
export function parseRate(text: string) {
	const cleaned = text.trim().replaceAll(/\s+/g, "")
	const isGrouped = /^[1-9]\d{0,2}(,\d{3})+(\.\d*)?$/.test(cleaned)
	if (!isGrouped && !/^\d*[.,]?\d*(e-?\d+)?$/.test(cleaned)) return null

	const rate = Number(isGrouped ? cleaned.replaceAll(",", "") : cleaned.replace(",", "."))
	return Number.isFinite(rate) && rate > 0 ? rate : null
}

export function toDecimalText(value: number, decimals: number) {
	return decimals ? (value / 10 ** decimals).toFixed(decimals).replace(/\.?0+$/, "") : `${value}`
}

/** `rate` is how much one unit of `from` is worth in `to`. */
export function convert(amount: number, from: Currency, to: Currency, rate: number) {
	return Math.round(amount * rate * 10 ** (CURRENCIES[to] - CURRENCIES[from]))
}

/** Divides a whole total by weight so that the parts always add back up to it. */
export function allocate(total: number, weights: number[]) {
	const sum = weights.reduce((acc, w) => acc + BigInt(w), 0n)
	if (sum === 0n) return weights.map(() => 0)

	const parts = weights.map((weight, index) => {
		const scaled = BigInt(total) * BigInt(weight)
		return { index, value: Number(scaled / sum), remainder: scaled % sum }
	})

	const left = total - parts.reduce((acc, p) => acc + p.value, 0)
	for (const part of parts
		.toSorted((a, b) => Number(b.remainder - a.remainder) || a.index - b.index)
		.slice(0, left)) {
		part.value += 1
	}

	return parts.map(p => p.value)
}
