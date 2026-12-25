import { useMutation } from "@tanstack/react-query"
import { Minus, Plus } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import { Navigate, useLocation, useParams } from "react-router"
import { toast } from "sonner"
import { EntryFields, useEntry } from "@/components/entry-fields"
import { Group, Page } from "@/components/page"
import { PersonAvatar, PersonSelect } from "@/components/people"
import { SegmentedControl } from "@/components/segmented-control"
import { SubmitButton } from "@/components/submit-button"
import {
	AlertDialog,
	AlertDialogAction,
	AlertDialogCancel,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { latestLedger, saveRecord } from "@/lib/api"
import { useEdits } from "@/lib/use-edits"
import { useGoBack } from "@/lib/use-go-back"
import { cn } from "@/lib/utils"
import { useLedger } from "@/pages/ledger-layout"
import { resolveSplits } from "~/ledger"
import { allocate, CURRENCIES, formatMoney, toDecimalText } from "~/money"
import { mergeRecord, moneyKey, needsReview, sameRecord, shareChanges } from "~/record-edits"
import {
	type Ledger,
	type LedgerRecord,
	PERCENT_DECIMALS,
	type RecordInput,
	recordInput,
} from "~/schemas"

type Review = { key: string; changes: ReturnType<typeof shareChanges>; isBehind: boolean }

/** What each person's box says for a saved record, by split mode and person. */
function savedDrafts(ledger: Ledger, record: LedgerRecord | undefined): Record<string, string> {
	if (!record) return {}

	// Keep equal exact splits dynamic on edit so adding people or changing total still auto-splits
	if (record.split_mode === "amount") {
		const ordered = ledger.people.flatMap(p => record.splits.filter(s => s.person_id === p.id))
		const equal = allocate(record.amount, Array(ordered.length).fill(1))
		if (ordered.length > 0 && ordered.every((s, i) => s.value === equal[i])) return {}
	}

	const decimals = {
		amount: CURRENCIES[record.currency],
		percent: PERCENT_DECIMALS,
		shares: 0,
	}[record.split_mode]
	return Object.fromEntries(
		record.splits.map(s => [
			`${record.split_mode} ${s.person_id}`,
			toDecimalText(s.value, decimals),
		]),
	)
}

/** Keyed, because going from one record's form to another's would otherwise keep the first one's state. */
export function RecordForm() {
	const { recordId } = useParams()
	return <Form key={recordId} />
}

function Form() {
	const { ledger, me } = useLedger()
	const { recordId } = useParams()
	const { key: locationKey } = useLocation()
	const goBack = useGoBack(`/ledgers/${ledger.id}`)

	const [id] = useState(() => recordId ?? crypto.randomUUID())
	// Also finds a new record that was saved without its reply getting here
	const record = ledger.records.find(r => r.id === id)
	const entry = useEntry(ledger, record, { title: "", icon: "🧾" })
	const { currency } = entry.draft
	const amount = entry.amount ?? 0

	const [{ type, payerId, mode }, update] = useEdits({
		type: record?.type ?? "expense",
		payerId: record?.payer_id ?? me,
		mode: record?.split_mode ?? "amount",
	})
	const [included, setIncluded] = useEdits<Record<string, boolean>>(
		Object.fromEntries(
			ledger.people.map(p => [p.id, record?.splits.some(s => s.person_id === p.id) ?? true]),
		),
	)
	const [drafts, setDrafts] = useEdits(savedDrafts(ledger, record))

	const draftKey = (personId: string) => `${mode} ${personId}`
	const typed = Object.fromEntries(ledger.people.map(p => [p.id, drafts[draftKey(p.id)] ?? ""]))
	const setTyped = (personId: string, value: string) => setDrafts({ [draftKey(personId)]: value })

	const people = ledger.people.filter(p => included[p.id])
	const removed = ledger.people.filter(
		p => !included[p.id] && record?.splits.some(s => s.person_id === p.id),
	)
	const split = resolveSplits(people, mode, typed, amount, currency)
	const parts = allocate(amount, split?.splits.map(s => s.value) ?? [])
	const hasZeroShare = amount > 0 && !!split && split.splits.length < people.length
	const allSelected = people.length === ledger.people.length
	const hasTyped = Object.values(typed).some(v => v.trim() !== "")

	const [openedWith] = useState(() => record && moneyKey(record))
	// What was typed would mean something else in another currency
	const [openedCurrency] = useState(ledger.currency)
	// The last try, which may have been saved even if it looked like it failed
	const sent = useRef<RecordInput | null>(null)
	const [review, setReview] = useState<Review | null>(null)
	const save = useMutation({
		// Says so when there's no connection, instead of waiting for one
		networkMode: "always",
		/** Takes the review that was agreed to, if any. Returns whether it was saved. */
		mutationFn: async (agreed: Review | null) => {
			const base = entry.validate(await entry.loadRate())
			if (!split) throw new Error("Check the numbers in the split")
			if (split.splits.length < people.length) {
				throw new Error("Every selected person needs a share")
			}

			const { data, error } = recordInput.safeParse({
				type,
				...base,
				payer_id: payerId,
				split_mode: mode,
				splits: split.splits,
			})
			if (error) {
				throw new Error(
					split.splits.length ? error.issues[0]!.message : "Pick who it's for",
				)
			}

			// This page can be behind, so the edit goes on top of what's stored right now
			const latest = await latestLedger(ledger.id)
			const stored = latest.records.find(r => r.id === id) ?? null
			if (latest.currency !== openedCurrency || ledger.currency !== openedCurrency) {
				throw new Error("The ledger's currency changed, so go back and start again")
			}
			if (!stored && record) throw new Error("Someone deleted this while you were editing")
			// Edits keep the stored split, but a new record is for everyone this page knew about
			if (!stored && latest.people.some(p => !(p.id in included))) {
				throw new Error("Someone just joined. Check the split, then save again")
			}
			const isOwnTry = !!stored && sameRecord(stored, sent.current)
			const merged = mergeRecord(isOwnTry ? sent.current : (record ?? null), data, stored)
			if (!merged) {
				throw new Error(
					"Someone changed this while you were editing. Check the split, then save again",
				)
			}

			const changes = stored ? shareChanges(latest, stored, merged) : []
			const key = JSON.stringify([stored && moneyKey(stored), moneyKey(merged)])
			// What was typed may not mean the same on top of someone else's change
			const isBehind =
				!!stored && !!openedWith && !isOwnTry && moneyKey(stored) !== openedWith
			const isRisky = needsReview(changes) || (isBehind && changes.length > 0)
			if (isRisky && agreed?.key !== key) {
				setReview({ key, changes, isBehind })
				return false
			}

			// Upload attached photo only after every field and split validates cleanly
			await entry.submit()
			sent.current = merged
			await saveRecord(ledger.id, id, merged, stored, openedCurrency)
			return true
		},
		onError: error => toast.error(error.message),
	})

	// Runs again if that lands on this same form, which a double tap on Edit opens twice.
	// Not in `onSuccess`, because that also goes back after someone already left this page.
	const isSaved = save.data === true
	useEffect(() => {
		if (isSaved) void goBack()
	}, [isSaved, locationKey])

	if (recordId && !record) return <Navigate to={`/ledgers/${ledger.id}`} replace />

	let splitStatus = ""
	let splitStatusError = false
	if (!people.length) {
		splitStatus = "Pick at least one person"
		splitStatusError = true
	} else if (!split) {
		splitStatus = "Check the numbers in the split"
		splitStatusError = true
	} else if (hasZeroShare) {
		splitStatus = "Every selected person needs a share"
		splitStatusError = true
	} else if (split.left && amount > 0) {
		const diff =
			mode === "amount"
				? formatMoney(Math.abs(split.left), currency)
				: `${toDecimalText(Math.abs(split.left), PERCENT_DECIMALS)}%`
		splitStatus = `${diff} ${split.left > 0 ? "left to split" : "too much"}`
		splitStatusError = true
	} else if (!hasTyped) {
		splitStatus =
			people.length === 1
				? `Only ${people[0]!.name}`
				: `Split equally between ${people.length}`
	} else {
		splitStatus = `Custom split across ${people.length}`
	}
	if (removed.length && !splitStatusError) {
		splitStatus += `, without ${removed.map(p => p.name).join(", ")}`
		splitStatusError = true
	}

	return (
		<Page title={`${record ? "Edit" : "New"} ${type}`} back={`/ledgers/${ledger.id}`}>
			<form
				className="flex flex-1 flex-col gap-5"
				// Anything typed while it saves would be lost
				inert={save.isPending || isSaved}
				onSubmit={event => {
					event.preventDefault()
					save.mutate(null)
				}}
			>
				<SegmentedControl
					value={type}
					onChange={value => update({ type: value })}
					options={[
						{ value: "expense", label: "Expense" },
						{ value: "income", label: "Income" },
					]}
					label="Type"
				/>

				<EntryFields
					entry={entry}
					details={
						<PersonSelect
							people={ledger.people}
							value={payerId}
							onChange={value => update({ payerId: value })}
							label={type === "expense" ? "Paid by" : "Received by"}
							me={me}
							required
						/>
					}
				>
					<section className="flex flex-col gap-2.5">
						<div className="flex items-baseline justify-between gap-2 px-0.5">
							<h2 className="font-section text-[1.0625rem] leading-6 text-foreground">
								Split
							</h2>
							<button
								type="button"
								className="font-pill text-sm text-accent-blue hover:underline"
								onClick={() =>
									setIncluded(
										Object.fromEntries(
											ledger.people.map(p => [p.id, !allSelected]),
										),
									)
								}
							>
								{allSelected ? "Clear" : "Everyone"}
							</button>
						</div>

						<SegmentedControl
							value={mode}
							onChange={value => update({ mode: value })}
							options={[
								{ value: "amount", label: "Exact" },
								{ value: "percent", label: "Percent" },
								{ value: "shares", label: "Shares" },
							]}
							label="Split by"
						/>

						<div className="flex min-h-5 items-center justify-between gap-2 px-0.5">
							<p
								aria-live="polite"
								className={cn(
									"font-detail tnum text-sm",
									splitStatusError ? "text-destructive" : "text-muted-foreground",
								)}
							>
								{splitStatus}
							</p>
							{hasTyped && (
								<button
									type="button"
									className="font-pill shrink-0 text-xs text-accent-blue hover:underline"
									onClick={() =>
										setDrafts(
											Object.fromEntries(
												ledger.people.map(p => [draftKey(p.id), ""]),
											),
										)
									}
								>
									Reset
								</button>
							)}
						</div>

						<Group inset="flush">
							{ledger.people.map(person => {
								const index =
									split?.splits.findIndex(s => s.person_id === person.id) ?? -1
								const value = split?.splits[index]?.value ?? 0

								return (
									<div
										key={person.id}
										className="flex min-h-15 items-center gap-2.5 px-3.5 py-2"
									>
										<label className="flex min-h-11 min-w-0 flex-1 items-center gap-2.5">
											<Checkbox
												checked={included[person.id]!}
												onCheckedChange={checked =>
													setIncluded({ [person.id]: checked === true })
												}
											/>
											{mode !== "shares" && (
												<PersonAvatar
													people={ledger.people}
													id={person.id}
													size="sm"
													className="hidden min-[360px]:inline-flex"
												/>
											)}
											<span className="min-w-0">
												<span className="font-row block break-words text-[0.9375rem] leading-snug">
													{person.name}
												</span>
												{included[person.id] && mode !== "amount" && (
													<span className="font-detail tnum block whitespace-nowrap text-[0.8125rem] text-muted-foreground">
														{formatMoney(parts[index] ?? 0, currency)}
													</span>
												)}
											</span>
										</label>
										{included[person.id] &&
											(mode === "shares" ? (
												<div className="flex shrink-0 items-center gap-1">
													<Button
														type="button"
														variant="secondary"
														size="icon"
														aria-label={`Decrease ${person.name}'s shares`}
														disabled={(value || 1) <= 1}
														onClick={() =>
															setTyped(
																person.id,
																`${Math.max(1, (value || 1) - 1)}`,
															)
														}
													>
														<Minus className="size-4" />
													</Button>
													<span className="font-row tnum min-w-8 text-center text-sm">
														{value || 1}×
													</span>
													<Button
														type="button"
														variant="secondary"
														size="icon"
														aria-label={`Increase ${person.name}'s shares`}
														onClick={() =>
															setTyped(
																person.id,
																`${(value || 1) + 1}`,
															)
														}
													>
														<Plus className="size-4" />
													</Button>
												</div>
											) : (
												<>
													<Input
														aria-label={`${person.name}'s ${mode}`}
														inputMode={
															mode === "amount" &&
															!CURRENCIES[currency]
																? "numeric"
																: "decimal"
														}
														autoComplete="off"
														className={cn(
															"tnum h-10 px-3 text-right",
															mode === "amount" ? "w-28" : "w-20",
														)}
														placeholder={toDecimalText(
															value,
															mode === "amount"
																? CURRENCIES[currency]
																: PERCENT_DECIMALS,
														)}
														value={typed[person.id] ?? ""}
														onChange={event =>
															setTyped(person.id, event.target.value)
														}
													/>
													{mode === "percent" && (
														<span className="font-detail -ml-1 text-sm text-muted-foreground">
															%
														</span>
													)}
												</>
											))}
									</div>
								)
							})}
						</Group>
					</section>
				</EntryFields>

				<div className="flex-1" />
				<SubmitButton pending={save.isPending || isSaved}>Save</SubmitButton>
			</form>

			<ReviewDialog
				ledger={ledger}
				review={review}
				onClose={() => setReview(null)}
				onAgree={() => save.mutate(review)}
			/>
		</Page>
	)
}

/** Lists every share that would change, before someone is taken out or a settled share moves. */
function ReviewDialog({
	ledger,
	review,
	onClose,
	onAgree,
}: {
	ledger: Ledger
	review: Review | null
	onClose: () => void
	onAgree: () => void
}) {
	const changes = review?.changes ?? []
	const money = (amount: number) => formatMoney(amount, ledger.currency)
	const name = (id: string) => ledger.people.find(p => p.id === id)!.name
	const removed = changes.filter(c => c.before !== null && c.after === null)
	const hasSettled = changes.some(c => c.paid !== 0 || c.isClosed)

	return (
		<AlertDialog open={!!review} onOpenChange={open => !open && onClose()}>
			<AlertDialogContent className="rounded-[20px]">
				<AlertDialogHeader>
					<AlertDialogTitle>
						{removed.length
							? `Take ${removed.map(c => name(c.person_id)).join(", ")} out of the split?`
							: hasSettled
								? "Change a settled share?"
								: "Someone else changed this too"}
					</AlertDialogTitle>
					<AlertDialogDescription>
						{hasSettled
							? "Someone here has already settled their share. What they paid stays as it is."
							: review?.isBehind
								? "They changed it while you were editing. This is what saving yours does to it."
								: "This changes the shares below."}
					</AlertDialogDescription>
				</AlertDialogHeader>
				<ul className="flex max-h-60 flex-col gap-2.5 overflow-y-auto text-sm">
					{changes.map(c => (
						<li key={c.person_id}>
							<div className="flex justify-between gap-3">
								<span className="font-row min-w-0 break-words">
									{name(c.person_id)}
								</span>
								<span
									className={cn(
										"font-row tnum shrink-0",
										c.after === null && "text-destructive",
									)}
								>
									{c.before === null ? "Not in it" : money(c.before)} →{" "}
									{c.after === null ? "Not in it" : money(c.after)}
								</span>
							</div>
							{(c.paid !== 0 || c.isClosed) && (
								<div className="font-detail tnum text-destructive">
									{c.paid
										? `Already settled ${money(c.paid)}`
										: "Already settled in Balances"}
								</div>
							)}
						</li>
					))}
				</ul>
				<AlertDialogFooter>
					<AlertDialogCancel variant="secondary">Go back</AlertDialogCancel>
					<AlertDialogAction variant="destructive-solid" onClick={onAgree}>
						Save anyway
					</AlertDialogAction>
				</AlertDialogFooter>
			</AlertDialogContent>
		</AlertDialog>
	)
}
