import { useMutation } from "@tanstack/react-query"
import { Copy, Plus } from "lucide-react"
import { useState } from "react"
import { Link, Navigate, useParams } from "react-router"
import { toast } from "sonner"
import { DeleteButton } from "@/components/delete-button"
import { EntryPage } from "@/components/entry-page"
import { Group, Section } from "@/components/page"
import { PersonAvatar } from "@/components/people"
import { Button } from "@/components/ui/button"
import { deleteEntry, saveTransfer } from "@/lib/api"
import { byDate, formatDate, toDate, toTime } from "@/lib/dates"
import { cn } from "@/lib/utils"
import { useLedger } from "@/pages/ledger-layout"
import {
	balancesOf,
	inLedgerCurrency,
	outstandingOf,
	settledAt,
	shareSettlement,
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
	const transfers = ledger.transfers.filter(t => t.record_id === record.id).sort(byDate)

	const settled = settledAt(ledger)
	const allSettled = Object.values(balancesOf(ledger)).every(b => b === 0)
	const settlementOf = (id: string) => shareSettlement(record, id, settled, allSettled)
	const isOpen = (id: string) => outstanding[id]! > 0 && settlementOf(id) === null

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
			id => outstanding[id]! > 0 && settlementOf(id) === "via-balances",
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
						const settlement =
							left !== undefined && left > 0 ? settlementOf(personId) : null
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
								{left !== undefined && isOpen(personId) && (
									<MarkPaid
										ledger={ledger}
										record={record}
										personId={personId}
										left={left}
									/>
								)}
							</div>
						)
					})}
				</Group>
			</Section>

			<Section title="Transfers for this">
				{transfers.length > 0 && (
					<Group>
						{transfers.map(transfer => (
							<Link
								key={transfer.id}
								to={`/ledgers/${ledger.id}/transfers/${transfer.id}`}
								className="flex min-h-16 items-center gap-3 px-4 py-2.5 transition-colors duration-100 hover:bg-secondary/60 active:bg-secondary"
							>
								<PersonAvatar people={ledger.people} id={transfer.from_id} />
								<div className="min-w-0 flex-1">
									<div className="font-row break-words text-[0.9375rem] leading-snug">
										{name(transfer.from_id)} paid{" "}
										{transfer.to_id === me ? "you" : name(transfer.to_id)}
									</div>
									<div className="font-detail truncate text-[0.8125rem] text-muted-foreground">
										{formatDate(transfer.date)}
										{transfer.title !== record.title && ` · ${transfer.title}`}
									</div>
								</div>
								<div className="font-row tnum shrink-0 text-[0.9375rem]">
									{formatMoney(transfer.amount, transfer.currency)}
								</div>
							</Link>
						))}
					</Group>
				)}
				<Button variant="tint" asChild>
					<Link
						to={`/ledgers/${ledger.id}/transfers/new?${new URLSearchParams({
							title: record.title,
							record: record.id,
							...(isExpense
								? { to: record.payer_id, ...(!isPayer && { from: me }) }
								: { from: record.payer_id, ...(!isPayer && { to: me }) }),
						})}`}
					>
						<Plus /> Add transfer
					</Link>
				</Button>
			</Section>

			<DeleteButton
				ledgerId={ledger.id}
				table="records"
				id={record.id}
				label={isExpense ? "Delete expense" : "Delete income"}
				description={
					transfers.length
						? `This can't be undone. Its transfers (${transfers.length}) are kept and move to the main list.`
						: "This can't be undone."
				}
			/>
		</EntryPage>
	)
}

/** Has its own mutation and stable transfer ID, so retries are idempotent and only this row disables. */
function MarkPaid({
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
	const [transferId, setTransferId] = useState(() => crypto.randomUUID())

	const markPaid = useMutation({
		mutationFn: async () => {
			await saveTransfer(ledger.id, transferId, {
				title: record.title,
				icon: "💸",
				amount: left,
				currency: ledger.currency,
				rate: 1,
				date: toDate(new Date()),
				time: toTime(new Date()),
				from_id: isExpense ? personId : record.payer_id,
				to_id: isExpense ? record.payer_id : personId,
				record_id: record.id,
				image_id: null,
			})
			return { id: transferId, amount: left }
		},
		onSuccess: ({ id, amount }) => {
			setTransferId(crypto.randomUUID())
			toast.success(`Marked ${formatMoney(amount, ledger.currency)} as paid`, {
				action: {
					label: "Undo",
					onClick: () => {
						void deleteEntry(ledger.id, "transfers", id).catch((error: Error) =>
							toast.error(error.message),
						)
					},
				},
			})
		},
		onError: error => toast.error(error.message),
	})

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
			<Button
				variant="tint"
				size="sm"
				disabled={markPaid.isPending}
				onClick={() => markPaid.mutate()}
			>
				Mark paid
			</Button>
		</div>
	)
}
