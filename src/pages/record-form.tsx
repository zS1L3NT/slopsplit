import { useMutation } from "@tanstack/react-query"
import { Minus, Plus } from "lucide-react"
import { useState } from "react"
import { Navigate, useParams } from "react-router"
import { toast } from "sonner"
import { EntryFields, useEntry } from "@/components/entry-fields"
import { Group, Page } from "@/components/page"
import { PersonAvatar, PersonSelect } from "@/components/people"
import { SegmentedControl } from "@/components/segmented-control"
import { SubmitButton } from "@/components/submit-button"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { saveRecord } from "@/lib/api"
import { useGoBack } from "@/lib/use-go-back"
import { cn } from "@/lib/utils"
import { useLedger } from "@/pages/ledger-layout"
import { resolveSplits } from "~/ledger"
import { allocate, CURRENCIES, formatMoney, toDecimalText } from "~/money"
import { PERCENT_DECIMALS, recordInput, type SplitMode } from "~/schemas"

export function RecordForm() {
	const { ledger, me } = useLedger()
	const { recordId } = useParams()
	const record = ledger.records.find(r => r.id === recordId)
	const goBack = useGoBack(`/ledgers/${ledger.id}`)

	const [id] = useState(() => recordId ?? crypto.randomUUID())
	const entry = useEntry(ledger, record, { title: "", icon: "🧾" })
	const { currency } = entry.draft
	const amount = entry.amount ?? 0

	const [type, setType] = useState(record?.type ?? "expense")
	const [payerId, setPayerId] = useState(record?.payer_id ?? me)

	const [mode, setMode] = useState<SplitMode>(record?.split_mode ?? "amount")
	const [included, setIncluded] = useState(
		() => new Set(record?.splits.map(s => s.person_id) ?? ledger.people.map(p => p.id)),
	)
	const [drafts, setDrafts] = useState<Record<SplitMode, Record<string, string>>>(() => {
		const empty: Record<SplitMode, Record<string, string>> = {
			amount: {},
			percent: {},
			shares: {},
		}
		if (!record) return empty

		// Keep equal exact splits dynamic on edit so adding people or changing total still auto-splits
		if (record.split_mode === "amount") {
			const ordered = ledger.people.flatMap(p =>
				record.splits.filter(s => s.person_id === p.id),
			)
			const equal = allocate(record.amount, Array(ordered.length).fill(1))
			if (ordered.length > 0 && ordered.every((s, i) => s.value === equal[i])) return empty
		}

		const decimals = {
			amount: CURRENCIES[record.currency],
			percent: PERCENT_DECIMALS,
			shares: 0,
		}[record.split_mode]
		empty[record.split_mode] = Object.fromEntries(
			record.splits.map(s => [s.person_id, toDecimalText(s.value, decimals)]),
		)
		return empty
	})

	const typed = drafts[mode]
	const setTyped = (personId: string, value: string) =>
		setDrafts(prev => ({
			...prev,
			[mode]: { ...prev[mode], [personId]: value },
		}))

	const people = ledger.people.filter(p => included.has(p.id))
	const split = resolveSplits(people, mode, typed, amount, currency)
	const parts = allocate(amount, split?.splits.map(s => s.value) ?? [])
	const hasZeroShare = amount > 0 && !!split && split.splits.length < people.length
	const allSelected = included.size === ledger.people.length
	const hasTyped = Object.values(typed).some(v => v.trim() !== "")

	const save = useMutation({
		mutationFn: async () => {
			const base = entry.validate()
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
			// Upload attached photo only after every field and split validates cleanly
			await entry.submit()
			await saveRecord(ledger.id, id, data)
		},
		onSuccess: goBack,
		onError: error => toast.error(error.message),
	})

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

	return (
		<Page title={`${record ? "Edit" : "New"} ${type}`} back={`/ledgers/${ledger.id}`}>
			<form
				className="flex flex-1 flex-col gap-5"
				onSubmit={event => {
					event.preventDefault()
					save.mutate()
				}}
			>
				<SegmentedControl
					value={type}
					onChange={setType}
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
							onChange={setPayerId}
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
										allSelected
											? new Set()
											: new Set(ledger.people.map(p => p.id)),
									)
								}
							>
								{allSelected ? "Clear" : "Everyone"}
							</button>
						</div>

						<SegmentedControl
							value={mode}
							onChange={setMode}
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
									onClick={() => setDrafts(prev => ({ ...prev, [mode]: {} }))}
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
												checked={included.has(person.id)}
												onCheckedChange={checked => {
													const next = new Set(included)
													if (checked) next.add(person.id)
													else next.delete(person.id)
													setIncluded(next)
												}}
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
												{included.has(person.id) && mode !== "amount" && (
													<span className="font-detail tnum block whitespace-nowrap text-[0.8125rem] text-muted-foreground">
														{formatMoney(parts[index] ?? 0, currency)}
													</span>
												)}
											</span>
										</label>
										{included.has(person.id) &&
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
				<SubmitButton pending={save.isPending}>Save</SubmitButton>
			</form>
		</Page>
	)
}
