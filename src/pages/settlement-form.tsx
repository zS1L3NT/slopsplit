import { useMutation } from "@tanstack/react-query"
import { useState } from "react"
import { Navigate, useParams, useSearchParams } from "react-router"
import { toast } from "sonner"
import { EntryFields, useEntry } from "@/components/entry-fields"
import { Group, Page } from "@/components/page"
import { PersonSelect } from "@/components/people"
import { SubmitButton } from "@/components/submit-button"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { saveSettlement } from "@/lib/api"
import { byDate, formatDate } from "@/lib/dates"
import { useGoBack } from "@/lib/use-go-back"
import { cn } from "@/lib/utils"
import { useLedger } from "@/pages/ledger-layout"
import { openBetween, openPairs } from "~/ledger"
import { CURRENCIES, formatMoney, parseDecimal, toDecimalText } from "~/money"
import { type Settlement, settlementInput } from "~/schemas"

export function SettlementForm() {
	const { ledger } = useLedger()
	const { settlementId } = useParams()
	const settlement = ledger.settlements.find(s => s.id === settlementId)

	if (!settlementId) return <NewSettlement />
	if (!settlement) return <Navigate to={`/ledgers/${ledger.id}`} replace />
	return <EditSettlement settlement={settlement} />
}

/** Starts with everything open between two people ticked, so settling up is one save. */
function NewSettlement() {
	const { ledger, me } = useLedger()
	// Balances and record pages fill these in
	const [params] = useSearchParams()
	const goBack = useGoBack(`/ledgers/${ledger.id}`)
	const money = (amount: number) => formatMoney(amount, ledger.currency)
	const decimals = CURRENCIES[ledger.currency]

	const [id] = useState(() => crypto.randomUUID())
	const [[fromId, toId], setPair] = useState<[string, string]>(() => {
		const from = params.get("from")
		const to = params.get("to")
		if (from || to) return [from ?? "", to ?? ""]

		// Whatever is biggest between this person and someone else
		const mine = openPairs(ledger)
			.filter(p => p.from_id === me || p.to_id === me)
			.sort((a, b) => b.amount - a.amount)[0]
		return mine ? [mine.from_id, mine.to_id] : [me, ""]
	})

	// Kept as it was when the pair was picked, so the total can't move after someone has paid it.
	// The server refuses the settlement if less is left by the time it's saved.
	const openFor = (from: string, to: string) =>
		openBetween(ledger, from, to).sort((a, b) => byDate(b.record, a.record))
	const [open, setOpen] = useState(() => openFor(fromId, toId))
	const [picked, setPicked] = useState(() => {
		if (params.has("amount")) return new Set<string>()
		const only = params.get("record")
		return new Set(only ? [only] : open.map(o => o.record.id))
	})
	const [typed, setTyped] = useState<Record<string, string>>({})

	const changePair = (from: string, to: string) => {
		const next = openFor(from, to)
		setPair([from, to])
		setOpen(next)
		setPicked(new Set(next.map(o => o.record.id)))
		setTyped({})
	}

	const parts = open
		.filter(o => picked.has(o.record.id))
		.map(({ record, amount }) => {
			const text = typed[record.id]?.trim()
			const part = text ? parseDecimal(text, decimals) : Math.abs(amount)
			const isValid = !!part && part <= Math.abs(amount)
			return { record_id: record.id, amount: isValid ? Math.sign(amount) * part : null }
		})
	const isValid = parts.every(p => p.amount !== null)
	const total = parts.reduce((acc, p) => acc + (p.amount ?? 0), 0)

	const entry = useEntry(
		ledger,
		undefined,
		{
			title: params.get("title") ?? "",
			fallbackTitle: "Settlement",
			icon: "💸",
			amount: params.get("amount") ?? "",
		},
		parts.length ? { amount: Math.max(total, 0), currency: ledger.currency } : undefined,
	)

	const name = (personId: string) =>
		personId === me ? "You" : (ledger.people.find(p => p.id === personId)?.name ?? "")
	let status = "Not for any record, so it only counts towards balances"
	if (!isValid) status = "Check the amounts, one is more than what's left"
	else if (total < 0) {
		status = `${name(toId)} ${toId === me ? "owe" : "owes"} ${money(-total)} here, so swap From and To`
	} else if (parts.length && !total) status = "These cancel out, so there's nothing to settle"
	else if (parts.length) {
		status = `Settles ${parts.length} ${parts.length === 1 ? "record" : "records"}`
	}
	const isWrong = !isValid || (parts.length > 0 && total <= 0)

	const save = useMutation({
		mutationFn: async () => {
			if (!fromId) throw new Error("Pick who paid")
			if (!toId) throw new Error("Pick who received it")
			if (isWrong) throw new Error(status)
			const base = entry.validate()
			if (!base.image_id) throw new Error("Attach a screenshot of the settlement")

			const { data, error } = settlementInput.safeParse({
				...base,
				from_id: fromId,
				to_id: toId,
				records: parts,
			})
			if (error) throw new Error(error.issues[0]!.message)
			await entry.submit()
			await saveSettlement(ledger.id, id, data)
		},
		onSuccess: goBack,
		onError: error => toast.error(error.message),
	})

	return (
		<Page title="New settlement" back={`/ledgers/${ledger.id}`}>
			<form
				className="flex flex-1 flex-col gap-5"
				onSubmit={event => {
					event.preventDefault()
					save.mutate()
				}}
			>
				<EntryFields
					entry={entry}
					placeholder="Note (e.g. PayNow, cash)"
					photoLabel="Add screenshot (required)"
					titleRequired={false}
					details={
						<>
							<PersonSelect
								people={ledger.people}
								value={fromId}
								onChange={next => changePair(next, next === toId ? fromId : toId)}
								label="From"
								me={me}
								required
							/>
							<PersonSelect
								people={ledger.people}
								value={toId}
								onChange={next => changePair(next === fromId ? toId : fromId, next)}
								label="To"
								me={me}
								required
							/>
						</>
					}
				>
					<section className="flex flex-col gap-2.5">
						<div className="flex items-baseline justify-between gap-2 px-0.5">
							<h2 className="font-section text-[1.0625rem] leading-6 text-foreground">
								Records
							</h2>
							{open.length > 0 && (
								<button
									type="button"
									className="font-pill text-sm text-accent-blue hover:underline"
									onClick={() =>
										setPicked(
											parts.length === open.length
												? new Set()
												: new Set(open.map(o => o.record.id)),
										)
									}
								>
									{parts.length === open.length ? "Clear" : "All"}
								</button>
							)}
						</div>
						<p
							aria-live="polite"
							className={cn(
								"font-detail tnum px-0.5 text-sm",
								isWrong ? "text-destructive" : "text-muted-foreground",
							)}
						>
							{open.length || !fromId || !toId
								? status
								: "Nothing is open between these two, so this only counts towards balances"}
						</p>

						{open.length > 0 && (
							<Group inset="flush">
								{open.map(({ record, amount }) => (
									<div
										key={record.id}
										className="flex min-h-15 items-center gap-2.5 px-3.5 py-2"
									>
										<label className="flex min-h-11 min-w-0 flex-1 items-center gap-2.5">
											<Checkbox
												checked={picked.has(record.id)}
												onCheckedChange={checked => {
													const next = new Set(picked)
													if (checked) next.add(record.id)
													else next.delete(record.id)
													setPicked(next)
												}}
											/>
											<span className="min-w-0">
												<span className="font-row block truncate text-[0.9375rem] leading-snug">
													{record.icon} {record.title}
												</span>
												<span className="font-detail tnum block truncate text-[0.8125rem] text-muted-foreground">
													{amount < 0
														? `${name(toId)} ${toId === me ? "owe" : "owes"} this`
														: `${formatDate(record.date)} · ${money(amount)} left`}
												</span>
											</span>
										</label>
										{picked.has(record.id) && (
											<>
												{amount < 0 && (
													<span className="font-row text-muted-foreground">
														−
													</span>
												)}
												<Input
													aria-label={`Amount for ${record.title}`}
													inputMode={decimals ? "decimal" : "numeric"}
													autoComplete="off"
													className="tnum h-10 w-28 shrink-0 px-3 text-right"
													placeholder={toDecimalText(
														Math.abs(amount),
														decimals,
													)}
													value={typed[record.id] ?? ""}
													onChange={event =>
														setTyped(prev => ({
															...prev,
															[record.id]: event.target.value,
														}))
													}
												/>
											</>
										)}
									</div>
								))}
							</Group>
						)}
					</section>
				</EntryFields>

				<div className="flex-1" />
				<SubmitButton pending={save.isPending}>Save</SubmitButton>
			</form>
		</Page>
	)
}

/** Only the note, date and photo. Its money can't change without the payer approving a removal. */
function EditSettlement({ settlement }: { settlement: Settlement }) {
	const { ledger } = useLedger()
	const goBack = useGoBack(`/ledgers/${ledger.id}`)
	const entry = useEntry(
		ledger,
		settlement,
		{ title: "", fallbackTitle: "Settlement", icon: "💸" },
		{ amount: settlement.amount, currency: settlement.currency },
	)

	const save = useMutation({
		mutationFn: async () => {
			const { title, icon, date, time, image_id } = entry.validate()
			if (settlement.image_id && !image_id) {
				throw new Error("Attach a screenshot of the settlement")
			}

			const { data, error } = settlementInput.safeParse({
				...settlement,
				title,
				icon,
				date,
				time,
				image_id,
			})
			if (error) throw new Error(error.issues[0]!.message)
			await entry.submit()
			await saveSettlement(ledger.id, settlement.id, data)
		},
		onSuccess: goBack,
		onError: error => toast.error(error.message),
	})

	return (
		<Page title="Edit settlement" back={`/ledgers/${ledger.id}`}>
			<form
				className="flex flex-1 flex-col gap-5"
				onSubmit={event => {
					event.preventDefault()
					save.mutate()
				}}
			>
				<EntryFields
					entry={entry}
					placeholder="Note (e.g. PayNow, cash)"
					photoLabel="Add screenshot"
					titleRequired={false}
				>
					<p className="font-detail px-0.5 text-sm text-muted-foreground">
						The amount, people and records can't be changed. Remove this settlement and
						add it again instead.
					</p>
				</EntryFields>

				<div className="flex-1" />
				<SubmitButton pending={save.isPending}>Save</SubmitButton>
			</form>
		</Page>
	)
}
