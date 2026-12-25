import { useMutation } from "@tanstack/react-query"
import { useState } from "react"
import { Navigate, useParams } from "react-router"
import { toast } from "sonner"
import { EntryFields, ImageField, useEntry } from "@/components/entry-fields"
import { Page } from "@/components/page"
import { PersonAvatar, PersonPicker } from "@/components/people"
import { SubmitButton } from "@/components/submit-button"
import { Checkbox } from "@/components/ui/checkbox"
import { Field, FieldError, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { saveRecord } from "@/lib/api"
import { useGoBack } from "@/lib/use-go-back"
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

	const [mode, setMode] = useState<SplitMode>(record?.split_mode ?? "shares")
	const [included, setIncluded] = useState(
		() => new Set(record?.splits.map(s => s.person_id) ?? ledger.people.map(p => p.id)),
	)
	const [typed, setTyped] = useState<Record<string, string>>(() => {
		if (!record) return {}

		const decimals = {
			amount: CURRENCIES[record.currency],
			percent: PERCENT_DECIMALS,
			shares: 0,
		}[record.split_mode]
		return Object.fromEntries(
			record.splits.map(s => [s.person_id, toDecimalText(s.value, decimals)]),
		)
	})

	const people = ledger.people.filter(p => included.has(p.id))
	const split = resolveSplits(people, mode, typed, amount, currency)
	const parts = allocate(amount, split?.splits.map(s => s.value) ?? [])

	const save = useMutation({
		mutationFn: async () => {
			const values = await entry.submit()
			if (!split) throw new Error("Check the numbers in the split")

			const { data, error } = recordInput.safeParse({
				type,
				...values,
				payer_id: payerId,
				split_mode: mode,
				splits: split.splits,
			})
			if (error) {
				throw new Error(
					split.splits.length ? error.issues[0]!.message : "Pick who it's for",
				)
			}
			await saveRecord(ledger.id, id, data)
		},
		onSuccess: goBack,
		onError: error => toast.error(error.message),
	})

	if (recordId && !record) return <Navigate to={`/ledgers/${ledger.id}`} replace />

	return (
		<Page title={record ? "Edit record" : "New record"} back={`/ledgers/${ledger.id}`}>
			<form
				className="flex flex-1 flex-col gap-6"
				onSubmit={event => {
					event.preventDefault()
					save.mutate()
				}}
			>
				<ToggleGroup
					type="single"
					variant="outline"
					spacing={0}
					className="w-full"
					aria-label="Type"
					value={type}
					onValueChange={value => value && setType(value as typeof type)}
				>
					<ToggleGroupItem value="expense" className="flex-1">
						Expense
					</ToggleGroupItem>
					<ToggleGroupItem value="income" className="flex-1">
						Income
					</ToggleGroupItem>
				</ToggleGroup>

				<EntryFields entry={entry}>
					<Field>
						<FieldLabel>{type === "expense" ? "Paid by" : "Received by"}</FieldLabel>
						<PersonPicker
							people={ledger.people}
							value={payerId}
							onChange={setPayerId}
							label={type === "expense" ? "Paid by" : "Received by"}
						/>
					</Field>

					<Field>
						<FieldLabel>Split</FieldLabel>
						<ToggleGroup
							type="single"
							variant="outline"
							spacing={0}
							className="w-full"
							aria-label="Split by"
							value={mode}
							onValueChange={value => {
								if (!value) return
								setMode(value as SplitMode)
								setTyped({})
							}}
						>
							<ToggleGroupItem value="shares" className="flex-1">
								Shares
							</ToggleGroupItem>
							<ToggleGroupItem value="amount" className="flex-1">
								Amount
							</ToggleGroupItem>
							<ToggleGroupItem value="percent" className="flex-1">
								Percent
							</ToggleGroupItem>
						</ToggleGroup>
						<div className="flex flex-col divide-y rounded-lg border px-3">
							{ledger.people.map(person => {
								const index =
									split?.splits.findIndex(s => s.person_id === person.id) ?? -1
								const value = split?.splits[index]?.value ?? 0

								return (
									<div key={person.id} className="flex h-14 items-center gap-3">
										<label className="flex h-full min-w-0 flex-1 items-center gap-3">
											<Checkbox
												checked={included.has(person.id)}
												onCheckedChange={checked => {
													const next = new Set(included)
													if (checked) next.add(person.id)
													else next.delete(person.id)
													setIncluded(next)
												}}
											/>
											<PersonAvatar
												people={ledger.people}
												id={person.id}
												size="sm"
											/>
											<span className="truncate">{person.name}</span>
										</label>
										{included.has(person.id) && (
											<>
												{mode !== "amount" && (
													<span className="shrink-0 text-sm text-muted-foreground">
														{formatMoney(parts[index] ?? 0, currency)}
													</span>
												)}
												<Input
													aria-label={`${person.name}'s ${mode}`}
													inputMode={
														mode === "shares" ||
														(mode === "amount" && !CURRENCIES[currency])
															? "numeric"
															: "decimal"
													}
													autoComplete="off"
													className={
														mode === "amount"
															? "w-28 text-right"
															: "w-16 text-right"
													}
													placeholder={
														mode === "shares"
															? "1"
															: toDecimalText(
																	value,
																	mode === "amount"
																		? CURRENCIES[currency]
																		: PERCENT_DECIMALS,
																)
													}
													value={typed[person.id] ?? ""}
													onChange={event =>
														setTyped(prev => ({
															...prev,
															[person.id]: event.target.value,
														}))
													}
												/>
												{mode === "percent" && (
													<span className="-ml-2 text-sm">%</span>
												)}
											</>
										)}
									</div>
								)
							})}
						</div>
						{!split && <FieldError>Check the numbers in the split</FieldError>}
						{!!split?.left && amount > 0 && people.length > 0 && (
							<FieldError>
								{mode === "amount"
									? formatMoney(Math.abs(split.left), currency)
									: `${toDecimalText(Math.abs(split.left), PERCENT_DECIMALS)}%`}{" "}
								{split.left > 0 ? "left to split" : "too much"}
							</FieldError>
						)}
					</Field>
				</EntryFields>
				<ImageField entry={entry} />

				<div className="flex-1" />
				<SubmitButton pending={save.isPending}>Save</SubmitButton>
			</form>
		</Page>
	)
}
