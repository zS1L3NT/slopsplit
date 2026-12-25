import { useMutation } from "@tanstack/react-query"
import { Copy } from "lucide-react"
import { Link, Navigate, useParams } from "react-router"
import { toast } from "sonner"
import { DeleteButton } from "@/components/delete-button"
import { EntryPage } from "@/components/entry-page"
import { Group, Section } from "@/components/page"
import { PersonAvatar } from "@/components/people"
import { Button } from "@/components/ui/button"
import { latestLedger } from "@/lib/api"
import { byDate, formatDate } from "@/lib/dates"
import { cn } from "@/lib/utils"
import { useLedger } from "@/pages/ledger-layout"
import { inLedgerCurrency, openBetween, openDebts, outstandingOf, paidOf, sharesOf } from "~/ledger"
import { CURRENCIES, formatMoney, toDecimalText } from "~/money"
import type { Ledger, LedgerRecord } from "~/schemas"

export function RecordDetails() {
	const { ledger, me } = useLedger()
	const { recordId } = useParams()
	const record = ledger.records.find(r => r.id === recordId)

	if (!record) return <Navigate to={`/ledgers/${ledger.id}`} replace />

	const isExpense = record.type === "expense"
	const isPayer = record.payer_id === me
	const money = (amount: number) => formatMoney(amount, ledger.currency)
	const name = (id: string) => (id === me ? "You" : ledger.people.find(p => p.id === id)!.name)

	const total = inLedgerCurrency(ledger, record)
	const shares = sharesOf(ledger, record, total)
	const outstanding = outstandingOf(ledger, record)
	const paid = paidOf(ledger, record)
	const settlements = ledger.settlements
		.flatMap(settlement => {
			const part = settlement.records.find(r => r.record_id === record.id)
			return part ? [{ ...settlement, part: part.amount }] : []
		})
		.sort(byDate)

	const openNow = openDebts(ledger)
	// Less than what's owed while a disputed settlement covers some of it
	const leftToSettle = (id: string) => {
		const [from, to] = isExpense ? [id, record.payer_id] : [record.payer_id, id]
		return (
			openBetween(ledger, from, to, openNow).find(o => o.record.id === record.id)?.amount ?? 0
		)
	}

	// The payer is concerned with everyone's share, and everyone else only with their own
	const mine = Object.keys(outstanding).filter(id => isPayer || id === me)
	const open = mine.reduce((acc, id) => acc + Math.max(outstanding[id] ?? 0, 0), 0)
	const overpaid = mine.reduce((acc, id) => acc + Math.max(-(outstanding[id] ?? 0), 0), 0)
	const isOwed = isPayer === isExpense

	let subtitle = null
	if (open > 0 || overpaid > 0) {
		const parts = [
			{ amount: open, isOwed, end: "" },
			{ amount: overpaid, isOwed: !isOwed, end: " back" },
		].filter(p => p.amount > 0)
		subtitle = parts.map(p => (
			<div key={p.end} className={p.isOwed ? "text-positive" : "text-negative"}>
				{p.isOwed ? "You're owed" : "You owe"} {money(p.amount)}
				{p.end}
			</div>
		))
	} else if (mine.length > 0) {
		subtitle = (
			<span className="text-muted-foreground">
				{mine.some(id => paid[id]) ? "Paid back" : "Settled"}
			</span>
		)
	}

	return (
		<EntryPage ledger={ledger} entry={record} subtitle={subtitle}>
			<Section title={isExpense ? "Paid by" : "Received by"}>
				<Group>
					<div className="flex min-h-14 items-center gap-3 px-4 py-2.5">
						<PersonAvatar people={ledger.people} id={record.payer_id} />
						<div className="font-row min-w-0 flex-1 truncate text-[0.9375rem]">
							{name(record.payer_id)}
						</div>
						<div className="font-row tnum shrink-0 text-[0.9375rem]">
							{money(total)}
						</div>
					</div>
				</Group>
			</Section>

			<Section title={`Split between ${Object.keys(shares).length}`}>
				<Group>
					{/* Also anyone who settled this and was then taken out of the split */}
					{Object.keys({ ...shares, ...outstanding }).map(personId => {
						const share = shares[personId] ?? 0
						const left = outstanding[personId]
						const toSettle = left !== undefined && left > 0 ? leftToSettle(personId) : 0

						let state = ""
						if (left !== undefined && left < 0) state = `, overpaid by ${money(-left)}`
						else if (left === 0) {
							state =
								paid[personId] === share ? ", paid back" : ", settled in Balances"
						} else if (left !== undefined && left !== share) {
							state = `, ${money(left)} left`
						}

						return (
							<div
								key={personId}
								className="flex min-h-16 items-center gap-3 px-4 py-2.5"
							>
								<PersonAvatar people={ledger.people} id={personId} />
								<div className="min-w-0 flex-1">
									<div className="font-row truncate text-[0.9375rem] leading-snug">
										{name(personId)}
									</div>
									<div
										className={cn(
											"font-detail tnum text-[0.8125rem]",
											left !== undefined && left < 0
												? "text-negative"
												: "text-muted-foreground",
										)}
									>
										{money(share)}
										{state}
									</div>
								</div>
								{toSettle > 0 && (
									<Settle ledger={ledger} record={record} personId={personId} />
								)}
							</div>
						)
					})}
				</Group>
			</Section>

			{settlements.length > 0 && (
				<Section title="Settlements">
					<Group>
						{settlements.map(settlement => (
							<Link
								key={settlement.id}
								to={`/ledgers/${ledger.id}/settlements/${settlement.id}`}
								className="flex min-h-16 items-center gap-3 px-4 py-2.5 transition-colors duration-100 hover:bg-secondary/60 active:bg-secondary"
							>
								<PersonAvatar people={ledger.people} id={settlement.from_id} />
								<div className="min-w-0 flex-1">
									<div className="font-row break-words text-[0.9375rem] leading-snug">
										{name(settlement.from_id)} paid{" "}
										{settlement.to_id === me ? "you" : name(settlement.to_id)}
									</div>
									<div className="font-detail truncate text-[0.8125rem] text-muted-foreground">
										{formatDate(settlement.date)}
										{settlement.receipt === "disputed"
											? " · didn't arrive"
											: settlement.records.length > 1 &&
												` · part of ${formatMoney(settlement.amount, settlement.currency)}`}
									</div>
								</div>
								<div className="font-row tnum shrink-0 text-[0.9375rem]">
									{settlement.part < 0 && "−"}
									{money(Math.abs(settlement.part))}
								</div>
							</Link>
						))}
					</Group>
				</Section>
			)}

			<DeleteButton
				ledgerId={ledger.id}
				table="records"
				id={record.id}
				label={isExpense ? "Delete expense" : "Delete income"}
				description={
					settlements.length
						? `This can't be undone. Its settlements (${settlements.length}) are kept, because that money still moved.`
						: "This can't be undone."
				}
			/>
		</EntryPage>
	)
}

/** Copies the amount to pay, and opens a settlement with this record already ticked. */
function Settle({
	ledger,
	record,
	personId,
}: {
	ledger: Ledger
	record: LedgerRecord
	personId: string
}) {
	const isExpense = record.type === "expense"
	const [from, to] = isExpense ? [personId, record.payer_id] : [record.payer_id, personId]

	const copy = useMutation({
		networkMode: "always",
		mutationFn: async () => {
			// What this page shows could have been settled a moment ago
			const amount = latestLedger(ledger.id).then(latest => {
				const open = openBetween(latest, from, to).find(o => o.record.id === record.id)
				if (!open || open.amount <= 0) throw new Error("Nothing is left to settle here now")
				return open.amount
			})
			const text = amount.then(a => toDecimalText(a, CURRENCIES[ledger.currency]))
			const type = "text/plain"
			// Safari only copies right after a tap, unless it's given something to wait for
			await navigator.clipboard
				.write([new ClipboardItem({ [type]: text.then(t => new Blob([t], { type })) })])
				.catch(async () => {
					await amount
					throw new Error("Couldn't copy the amount")
				})
			return amount
		},
		onSuccess: amount => toast.success(`${formatMoney(amount, ledger.currency)} copied`),
		onError: error => toast.error(error.message),
	})

	return (
		<div className="flex shrink-0 items-center gap-1">
			<Button
				variant="ghost"
				size="icon"
				aria-label="Copy amount"
				className="text-muted-foreground"
				onClick={() => copy.mutate()}
				disabled={copy.isPending}
			>
				<Copy />
			</Button>
			<Button variant="tint" size="sm" asChild>
				<Link
					to={`/ledgers/${ledger.id}/settlements/new?${new URLSearchParams({
						from,
						to,
						record: record.id,
					})}`}
				>
					Settle
				</Link>
			</Button>
		</div>
	)
}
