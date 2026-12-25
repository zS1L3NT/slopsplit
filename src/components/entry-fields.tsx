import { queryOptions, useQuery } from "@tanstack/react-query"
import { ImagePlus, X } from "lucide-react"
import { type ReactNode, useState } from "react"
import { toast } from "sonner"
import { CurrencySelect } from "@/components/currency-select"
import { EmojiPicker } from "@/components/emoji-picker"
import { HeroMoney } from "@/components/money"
import { Group } from "@/components/page"
import { Button } from "@/components/ui/button"
import { imageUrl, queryClient, uploadImage } from "@/lib/api"
import { toDate, toTime } from "@/lib/dates"
import { compressImage } from "@/lib/images"
import { useEdits } from "@/lib/use-edits"
import { cn } from "@/lib/utils"
import { CURRENCIES, type Currency, convert, formatMoney, parseDecimal, parseRate } from "~/money"
import { fetchRate } from "~/rates"
import type { Ledger, LedgerRecord, Settlement } from "~/schemas"

function formatInputAmount(amount: number, currency: Currency) {
	const decimals = CURRENCIES[currency]
	return new Intl.NumberFormat("en", {
		minimumFractionDigits: 0,
		maximumFractionDigits: decimals,
	}).format(amount / 10 ** decimals)
}

/** The state that records and settlements share. Whatever isn't edited follows the saved entry. */
export function useEntry(
	ledger: Ledger,
	entry: LedgerRecord | Settlement | undefined,
	defaults: { title: string; icon: string; amount?: string; fallbackTitle?: string },
	/** An amount nobody types, like what a settlement's records add up to. */
	fixed?: { amount: number; currency: Currency },
) {
	const [now] = useState(() => new Date())
	const saved = {
		title: entry?.title ?? defaults.title,
		icon: entry?.icon ?? defaults.icon,
		amount: entry ? formatInputAmount(entry.amount, entry.currency) : (defaults.amount ?? ""),
		currency: entry?.currency ?? ledger.currency,
		// Blank means today's looked up rate
		rate: entry && entry.currency !== ledger.currency ? `${entry.rate}` : "",
		date: entry?.date ?? toDate(now),
		time: entry ? (entry.time ?? "") : toTime(now),
		timeEdited: !!entry,
		image: (entry?.image_id ? { id: entry.image_id } : null) as {
			id: string
			data?: string
		} | null,
	}
	const [draft, update] = useEdits(saved)

	const currency = fixed?.currency ?? draft.currency
	const isForeign = currency !== ledger.currency
	const rateQuery = queryOptions({
		queryKey: ["rate", currency, ledger.currency, draft.date],
		queryFn: () => fetchRate(currency, ledger.currency, draft.date),
		staleTime: Number.POSITIVE_INFINITY,
	})
	const lookup = useQuery({ ...rateQuery, enabled: isForeign && !!draft.date })

	const amount = fixed ? fixed.amount : parseDecimal(draft.amount, CURRENCIES[currency])
	const hasManualRate = draft.rate.trim().length > 0
	const manualRate = hasManualRate ? parseRate(draft.rate) : null
	const shownRate = isForeign ? (hasManualRate ? manualRate : (lookup.data ?? null)) : 1

	return {
		ledger,
		fixed,
		draft,
		lookup,
		amount,
		rate: shownRate,
		hasManualRate,
		invalidRate: isForeign && hasManualRate && !manualRate,
		isForeign,
		update,
		/** Going back to the saved currency brings its saved rate back too. */
		changeCurrency: (next: Currency) =>
			update({ currency: next, rate: next === saved.currency ? saved.rate : "" }),
		/** The rate, once a lookup that's still running is done. */
		loadRate: async () =>
			isForeign && !hasManualRate && draft.date
				? queryClient.ensureQueryData(rateQuery)
				: shownRate,
		/** Validates values before optional photo upload. Throws a message to show. */
		validate: (rate: number | null = shownRate) => {
			if (!amount)
				throw new Error(draft.amount.trim() ? "Check the amount" : "Enter an amount")
			if (isForeign && hasManualRate && !manualRate) {
				throw new Error("Enter a valid exchange rate")
			}
			if (!rate) throw new Error("Enter an exchange rate")
			if (!draft.date) throw new Error("Pick a date")
			const resolvedTitle = draft.title.trim() || defaults.fallbackTitle || ""
			return {
				title: resolvedTitle,
				icon: draft.icon,
				amount,
				currency,
				rate,
				date: draft.date,
				time: draft.time || null,
				image_id: draft.image?.id ?? null,
			}
		},
		/** Uploads a newly attached photo if present. */
		submit: async () => {
			if (draft.image?.data) await uploadImage(ledger.id, draft.image.id, draft.image.data)
		},
	}
}

type Entry = ReturnType<typeof useEntry>

export function EntryFields({
	entry,
	details,
	children,
	placeholder = "What was it for?",
	titleRequired = true,
}: {
	entry: Entry
	/** Extra rows rendered inside the main details card (e.g. Paid by, From/To). */
	details?: ReactNode
	/** Sections rendered below the main details card (e.g. Split, Pays back). */
	children?: ReactNode
	placeholder?: string
	titleRequired?: boolean
}) {
	const {
		ledger,
		fixed,
		draft,
		lookup,
		amount,
		rate,
		hasManualRate,
		invalidRate,
		isForeign,
		update,
	} = entry

	return (
		<>
			{fixed && (
				<div className="py-2 text-center">
					<HeroMoney amount={fixed.amount} currency={fixed.currency} />
				</div>
			)}
			<div className={cn("flex flex-col items-center gap-1.5", fixed && "hidden")}>
				<input
					id="amount"
					aria-label="Amount"
					required={!fixed}
					inputMode={CURRENCIES[draft.currency] ? "decimal" : "numeric"}
					autoComplete="off"
					placeholder="0"
					aria-invalid={!!draft.amount && !amount}
					className={cn(
						"font-hero tnum h-14 w-full rounded-xl border-0 bg-transparent text-center leading-[3rem] outline-none placeholder:text-muted-foreground/40 focus-visible:ring-2 focus-visible:ring-ring/40 aria-invalid:text-destructive",
						draft.amount.length > 11 ? "text-[1.75rem]" : "text-[2.75rem]",
					)}
					value={draft.amount}
					onChange={event => {
						const { target, nativeEvent } = event
						// The commas from `onBlur` are in the wrong place once a digit is added or
						// deleted, so "1,234" without its last digit would be 1.23
						const isPasted = (nativeEvent as InputEvent).inputType === "insertFromPaste"
						if (!isPasted && /^\d{1,3}(,\d{3})+(\.\d*)?$/.test(draft.amount)) {
							const end = target.selectionStart ?? target.value.length
							const caret = target.value.slice(0, end).replaceAll(",", "").length
							target.value = target.value.replaceAll(",", "")
							target.setSelectionRange(caret, caret)
						}
						update({ amount: target.value })
					}}
					onBlur={() => {
						if (amount) update({ amount: formatInputAmount(amount, draft.currency) })
					}}
				/>
				<CurrencySelect
					value={draft.currency}
					onChange={entry.changeCurrency}
					first={ledger.currency}
					size="sm"
					className="font-code"
				/>
				{isForeign && amount && rate && (
					<div className="font-detail tnum text-sm text-muted-foreground">
						≈{" "}
						{formatMoney(
							convert(amount, draft.currency, ledger.currency, rate),
							ledger.currency,
						)}
					</div>
				)}
			</div>

			{isForeign && !fixed && (
				<Group inset="flush">
					<div className="font-row tnum flex min-h-14 items-center gap-2 px-4 text-[0.9375rem] transition-colors focus-within:bg-secondary/40">
						<span className="shrink-0 text-muted-foreground">1 {draft.currency} =</span>
						<input
							inputMode="decimal"
							autoComplete="off"
							aria-label="Exchange rate"
							aria-invalid={invalidRate}
							placeholder={lookup.isFetching ? "Looking up…" : `${lookup.data ?? ""}`}
							className="tnum h-10 min-w-0 flex-1 bg-transparent text-right text-base outline-none placeholder:text-muted-foreground aria-invalid:text-destructive"
							value={draft.rate}
							onChange={event => update({ rate: event.target.value })}
						/>
						<span className="font-code shrink-0 text-xs text-muted-foreground">
							{ledger.currency}
						</span>
					</div>
					{(invalidRate || lookup.data === null || hasManualRate) && (
						<div className="flex items-center justify-between gap-2 px-4 py-2.5 text-sm">
							<span
								className={cn(
									"font-detail",
									invalidRate ? "text-destructive" : "text-muted-foreground",
								)}
							>
								{invalidRate
									? "Enter a valid exchange rate."
									: lookup.data === null
										? "Couldn't look up the rate, type it in."
										: "Using your custom rate."}
							</span>
							{hasManualRate && lookup.data && (
								<button
									type="button"
									className="font-pill shrink-0 text-xs text-accent-blue hover:underline"
									onClick={() => update({ rate: "" })}
								>
									Use auto
								</button>
							)}
						</div>
					)}
				</Group>
			)}

			<Group inset="flush">
				<div className="flex min-h-16 items-center gap-3 px-4 transition-colors focus-within:bg-secondary/40">
					<EmojiPicker value={draft.icon} onChange={icon => update({ icon })} />
					<input
						id="title"
						aria-label="Title"
						required={titleRequired}
						autoComplete="off"
						maxLength={80}
						placeholder={placeholder}
						className="h-11 min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted-foreground"
						value={draft.title}
						onChange={event => update({ title: event.target.value })}
					/>
				</div>

				{details}

				<div className="flex min-h-14 items-center justify-between gap-2 px-4 transition-colors focus-within:bg-secondary/40">
					<span className="font-detail shrink-0 text-sm text-muted-foreground">When</span>
					<div className="flex min-w-0 items-center gap-2">
						<input
							aria-label="Date"
							required
							type="date"
							className="h-10 min-w-0 appearance-none bg-transparent text-right text-base outline-none [&::-webkit-date-and-time-value]:text-right"
							value={draft.date}
							onChange={event =>
								update({
									date: event.target.value,
									...(draft.timeEdited ? {} : { time: "" }),
								})
							}
						/>
						<input
							aria-label="Time (optional)"
							type="time"
							className="h-10 min-w-20 appearance-none bg-transparent text-right text-base text-muted-foreground outline-none focus:text-foreground [&::-webkit-date-and-time-value]:text-right"
							value={draft.time}
							onChange={event =>
								update({ time: event.target.value, timeEdited: true })
							}
						/>
					</div>
				</div>

				{!draft.image && <AddPhotoRow entry={entry} />}
			</Group>

			{draft.image && (
				<div className="relative">
					<img
						src={
							draft.image.data
								? `data:image/jpeg;base64,${draft.image.data}`
								: imageUrl(ledger.id, draft.image.id)
						}
						alt=""
						className="max-h-72 w-full rounded-[20px] bg-card object-contain"
					/>
					<Button
						type="button"
						variant="secondary"
						size="icon"
						aria-label="Remove photo"
						className="absolute top-2 right-2"
						onClick={() => update({ image: null })}
					>
						<X />
					</Button>
				</div>
			)}

			{children}
		</>
	)
}

function AddPhotoRow({ entry: { update } }: { entry: Entry }) {
	const [compressing, setCompressing] = useState(false)

	return (
		<label className="font-detail relative flex min-h-13 cursor-pointer items-center gap-3 px-4 text-sm text-muted-foreground transition-colors duration-100 hover:bg-secondary/60 active:bg-secondary has-focus-visible:bg-secondary">
			<ImagePlus className="size-4 shrink-0" />
			{compressing ? "Preparing photo…" : "Add photo"}
			<input
				type="file"
				accept="image/*"
				disabled={compressing}
				className="sr-only"
				onChange={async event => {
					const file = event.target.files?.[0]
					if (!file) return
					setCompressing(true)
					try {
						update({
							image: { id: crypto.randomUUID(), data: await compressImage(file) },
						})
					} catch (error) {
						toast.error((error as Error).message)
					} finally {
						setCompressing(false)
					}
				}}
			/>
		</label>
	)
}
