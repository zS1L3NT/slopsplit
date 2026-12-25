import { useQuery } from "@tanstack/react-query"
import { ImagePlus, X } from "lucide-react"
import { type ReactNode, useState } from "react"
import { toast } from "sonner"
import { CurrencySelect } from "@/components/currency-select"
import { EmojiPicker } from "@/components/emoji-picker"
import { Button } from "@/components/ui/button"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { imageUrl, uploadImage } from "@/lib/api"
import { toDate, toTime } from "@/lib/dates"
import { compressImage } from "@/lib/images"
import { fetchRate } from "@/lib/rates"
import {
	CURRENCIES,
	type Currency,
	convert,
	formatMoney,
	parseDecimal,
	toDecimalText,
} from "~/money"
import type { Ledger, LedgerRecord, Transfer } from "~/schemas"

/** The state that records and transfers share. */
export function useEntry(
	ledger: Ledger,
	entry: LedgerRecord | Transfer | undefined,
	defaults: { title: string; icon: string; amount?: string },
) {
	const [draft, setDraft] = useState(() => ({
		title: entry?.title ?? defaults.title,
		icon: entry?.icon ?? defaults.icon,
		amount: entry
			? toDecimalText(entry.amount, CURRENCIES[entry.currency])
			: (defaults.amount ?? ""),
		currency: entry?.currency ?? ledger.currency,
		// Blank means today's looked up rate
		rate: entry && entry.currency !== ledger.currency ? `${entry.rate}` : "",
		date: entry?.date ?? toDate(new Date()),
		time: entry ? (entry.time ?? "") : toTime(new Date()),
		image: (entry?.image_id ? { id: entry.image_id } : null) as {
			id: string
			data?: string
		} | null,
	}))

	const isForeign = draft.currency !== ledger.currency
	const lookup = useQuery({
		queryKey: ["rate", draft.currency, ledger.currency, draft.date],
		queryFn: () => fetchRate(draft.currency, ledger.currency, draft.date),
		enabled: isForeign && !!draft.date,
		staleTime: Number.POSITIVE_INFINITY,
	})

	const amount = parseDecimal(draft.amount, CURRENCIES[draft.currency])
	const rate = isForeign ? Number(draft.rate) || lookup.data || null : 1

	return {
		ledger,
		draft,
		lookup,
		amount,
		rate,
		isForeign,
		update: (changes: Partial<typeof draft>) => setDraft(prev => ({ ...prev, ...changes })),
		/** The checked values, after uploading a new photo. Throws a message to show. */
		submit: async () => {
			if (!amount) throw new Error("Enter an amount")
			if (!rate) throw new Error("Enter an exchange rate")
			if (!draft.date) throw new Error("Pick a date")
			if (draft.image?.data) await uploadImage(ledger.id, draft.image.id, draft.image.data)

			return {
				title: draft.title,
				icon: draft.icon,
				amount,
				currency: draft.currency,
				rate,
				date: draft.date,
				time: draft.time || null,
				image_id: draft.image?.id ?? null,
			}
		},
	}
}

type Entry = ReturnType<typeof useEntry>

export function EntryFields({ entry, children }: { entry: Entry; children?: ReactNode }) {
	const { ledger, draft, lookup, amount, rate, isForeign, update } = entry

	return (
		<>
			<Field>
				<FieldLabel htmlFor="title">Title</FieldLabel>
				<div className="flex gap-2">
					<EmojiPicker value={draft.icon} onChange={icon => update({ icon })} />
					<Input
						id="title"
						autoComplete="off"
						maxLength={80}
						value={draft.title}
						onChange={event => update({ title: event.target.value })}
					/>
				</div>
			</Field>

			<Field>
				<FieldLabel htmlFor="amount">Amount</FieldLabel>
				<div className="flex gap-2">
					<Input
						id="amount"
						inputMode={CURRENCIES[draft.currency] ? "decimal" : "numeric"}
						autoComplete="off"
						placeholder="0"
						aria-invalid={!!draft.amount && !amount}
						value={draft.amount}
						onChange={event => update({ amount: event.target.value })}
					/>
					<CurrencySelect
						value={draft.currency}
						onChange={(currency: Currency) => update({ currency, rate: "" })}
						first={ledger.currency}
						className="w-24 shrink-0"
					/>
				</div>
				{isForeign && (
					<>
						<div className="flex items-center gap-2 text-sm">
							<span className="shrink-0">1 {draft.currency} =</span>
							<Input
								inputMode="decimal"
								autoComplete="off"
								aria-label="Exchange rate"
								placeholder={
									lookup.isFetching ? "Looking up…" : `${lookup.data ?? ""}`
								}
								value={draft.rate}
								onChange={event => update({ rate: event.target.value })}
							/>
							<span className="shrink-0">{ledger.currency}</span>
						</div>
						<FieldDescription>
							{amount && rate
								? `About ${formatMoney(convert(amount, draft.currency, ledger.currency, rate), ledger.currency)}. Type a rate to use your own.`
								: lookup.data === null
									? "Couldn't look up the rate, type it in."
									: "Uses the rate for the date below. Type a rate to use your own."}
						</FieldDescription>
					</>
				)}
			</Field>

			{children}

			<div className="grid grid-cols-2 gap-3">
				<Field>
					<FieldLabel htmlFor="date">Date</FieldLabel>
					<Input
						id="date"
						type="date"
						className="appearance-none"
						value={draft.date}
						onChange={event => update({ date: event.target.value })}
					/>
				</Field>
				<Field>
					<FieldLabel htmlFor="time">Time (optional)</FieldLabel>
					<Input
						id="time"
						type="time"
						className="appearance-none"
						value={draft.time}
						onChange={event => update({ time: event.target.value })}
					/>
				</Field>
			</div>
		</>
	)
}

export function ImageField({ entry: { ledger, draft, update } }: { entry: Entry }) {
	const { image } = draft

	return (
		<Field>
			<FieldLabel htmlFor="image">Photo (optional)</FieldLabel>
			{image ? (
				<div className="relative">
					<img
						src={
							image.data
								? `data:image/jpeg;base64,${image.data}`
								: imageUrl(ledger.id, image.id)
						}
						alt=""
						className="max-h-72 w-full rounded-lg bg-muted object-contain"
					/>
					<Button
						type="button"
						variant="secondary"
						size="icon"
						aria-label="Remove photo"
						className="absolute top-2 right-2 rounded-full"
						onClick={() => update({ image: null })}
					>
						<X />
					</Button>
				</div>
			) : (
				<Button type="button" variant="outline" className="h-16 border-dashed" asChild>
					<label>
						<ImagePlus /> Add a photo
						<input
							id="image"
							type="file"
							accept="image/*"
							className="sr-only"
							onChange={async event => {
								const file = event.target.files?.[0]
								if (!file) return

								try {
									update({
										image: {
											id: crypto.randomUUID(),
											data: await compressImage(file),
										},
									})
								} catch (error) {
									toast.error((error as Error).message)
								}
							}}
						/>
					</label>
				</Button>
			)}
		</Field>
	)
}
