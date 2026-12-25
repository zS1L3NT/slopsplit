import { Copy } from "lucide-react"
import { Link, Navigate, useParams } from "react-router"
import { toast } from "sonner"
import { DeleteButton } from "@/components/delete-button"
import { EntryPage } from "@/components/entry-page"
import { Group, Section } from "@/components/page"
import { PersonAvatar } from "@/components/people"
import { Button } from "@/components/ui/button"
import { byDate, formatDate } from "@/lib/dates"
import { cn } from "@/lib/utils"
import { useLedger } from "@/pages/ledger-layout"
import {
	balancesOf,
	closedState,
	inLedgerCurrency,
	openBetween,
	outstandingOf,
	settledAt,
	sharesOf,
} from "~/ledger"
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
	const shares = Object.entries(sharesOf(ledger, record, total))
	const outstanding = outstandingOf(ledger, record)
	const settlements = ledger.settlements
		.flatMap(settlement => {
			const part = settlement.records.find(r => r.record_id === record.id)
			return part ? [{ ...settlement, part: part.amount }] : []
		})
		.sort(byDate)

	const settled = settledAt(ledger)
	const allSettled = Object.values(balancesOf(ledger)).every(b => b === 0)
	const closedOf = (id: string) => closedState(record, id, settled, allSettled)
	const isOpen = (id: string) => outstanding[id]! > 0 && closedOf(id) === null

	// Less than what's owed while a disputed settlement covers some of it
	const leftToSettle = (id: string) => {
		const [from, to] = isExpense ? [id, record.payer_id] : [record.payer_id, id]
		return openBetween(ledger, from, to).find(o => o.record.id === record.id)?.amount ?? 0
	}

	// The payer is concerned with everyone's share, and everyone else only with their own
	const mine = Object.keys(outstanding).filter(id => isPayer || id === me)
	const open = mine.filter(isOpen).reduce((acc, id) => acc + outstanding[id]!, 0)
	const overpaid = mine.reduce((acc, id) => acc + Math.max(-(outstanding[id] ?? 0), 0), 0)
	const isOwed = isPayer === isExpense

	let subtitle = null
	if (open > 0) {
		subtitle = (
			<span className={isOwed ? "text-positive" : "text-negative"}>
				{isOwed ? "You're owed" : "You owe"} {money(open)}
			</span>
		)
	} else if (overpaid > 0) {
		subtitle = isPayer ? (
			<span className={isExpense ? "text-negative" : "text-positive"}>
				{isExpense ? "You owe" : "You're owed"} {money(overpaid)} back
			</span>
		) : (
			<span className="text-negative">Overpaid by {money(overpaid)}</span>
		)
	} else if (mine.length > 0) {
		const anyViaBalances = mine.some(
			id => outstanding[id]! > 0 && closedOf(id) === "via-balances",
		)
		const anyLinkedPaid = mine.some(id => outstanding[id]! <= 0)
		subtitle = (
			<span className="text-muted-foreground">
				{anyViaBalances ? "Owed in Balances" : anyLinkedPaid ? "Paid back" : "Settled"}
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

			<Section title={`Split between ${shares.length}`}>
				<Group>
					{shares.map(([personId, share]) => {
						const left = outstanding[personId]
						const toSettle =
							left !== undefined && isOpen(personId) ? leftToSettle(personId) : 0
						const settlement =
							left !== undefined && left > 0 ? closedOf(personId) : null
						const state =
							left === undefined || (left === share && settlement === null)
								? ""
								: left < 0
									? `, overpaid by ${money(-left)}`
									: left === 0
										? ", paid back"
										: settlement === "settled"
											? ", settled in Balances"
											: settlement === "via-balances"
												? ", owed in Balances"
												: `, ${money(left)} left`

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
									<Settle
										ledger={ledger}
										record={record}
										personId={personId}
										left={toSettle}
									/>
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
	left,
}: {
	ledger: Ledger
	record: LedgerRecord
	personId: string
	left: number
}) {
	const isExpense = record.type === "expense"

	return (
		<div className="flex shrink-0 items-center gap-1">
			<Button
				variant="ghost"
				size="icon"
				aria-label="Copy amount"
				className="text-muted-foreground"
				onClick={() =>
					navigator.clipboard
						.writeText(toDecimalText(left, CURRENCIES[ledger.currency]))
						.then(
							() => toast.success("Amount copied"),
							() => toast.error("Couldn't copy the amount"),
						)
				}
			>
				<Copy />
			</Button>
			<Button variant="tint" size="sm" asChild>
				<Link
					to={`/ledgers/${ledger.id}/settlements/new?${new URLSearchParams({
						from: isExpense ? personId : record.payer_id,
						to: isExpense ? record.payer_id : personId,
						record: record.id,
					})}`}
				>
					Settle
				</Link>
			</Button>
		</div>
	)
}
