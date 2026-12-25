import { ArrowRight, Plus } from "lucide-react"
import { Link, Navigate, useParams } from "react-router"
import { DeleteButton } from "@/components/delete-button"
import { EntryPage } from "@/components/entry-page"
import { Section } from "@/components/page"
import { PersonAvatar } from "@/components/people"
import { Button } from "@/components/ui/button"
import { byDate, formatDate } from "@/lib/dates"
import { useLedger } from "@/pages/ledger-layout"
import { balancesOf, inLedgerCurrency, outstandingOf, sharesOf } from "~/ledger"
import { CURRENCIES, formatMoney, toDecimalText } from "~/money"

export function RecordDetails() {
	const { ledger, me } = useLedger()
	const { recordId } = useParams()
	const record = ledger.records.find(r => r.id === recordId)

	if (!record) return <Navigate to={`/ledgers/${ledger.id}`} replace />

	const isExpense = record.type === "expense"
	const money = (amount: number) => formatMoney(amount, ledger.currency)
	const name = (id: string) => (id === me ? "You" : ledger.people.find(p => p.id === id)!.name)

	const total = inLedgerCurrency(ledger, record)
	const shares = Object.entries(sharesOf(ledger, record, total))
	const outstanding = outstandingOf(ledger, record)
	const transfers = ledger.transfers.filter(t => t.record_id === record.id).sort(byDate)
	// Once the whole ledger is even, nothing on a single record is still owed
	const isSettled = Object.values(balancesOf(ledger)).every(b => b === 0)

	const transferLink = (personId: string, amount: number) =>
		`/ledgers/${ledger.id}/transfers/new?${new URLSearchParams({
			title: record.title,
			record: record.id,
			from: isExpense ? personId : record.payer_id,
			to: isExpense ? record.payer_id : personId,
			amount: toDecimalText(amount, CURRENCIES[ledger.currency]),
		})}`

	return (
		<EntryPage ledger={ledger} entry={record}>
			<Section title={isExpense ? "Paid by" : "Received by"}>
				<div className="flex items-center gap-3 rounded-lg bg-muted/50 px-3 py-2.5">
					<PersonAvatar people={ledger.people} id={record.payer_id} />
					<div className="flex-1 truncate">{name(record.payer_id)}</div>
					<div className="font-medium">{money(total)}</div>
				</div>
			</Section>

			<Section title={`Split between ${shares.length}`}>
				<div className="flex flex-col divide-y rounded-lg bg-muted/50 px-3">
					{shares.map(([personId, share]) => {
						const left = outstanding[personId] ?? 0

						return (
							<div key={personId} className="flex min-h-14 items-center gap-3 py-2">
								<PersonAvatar people={ledger.people} id={personId} />
								<div className="min-w-0 flex-1">
									<div className="truncate">{name(personId)}</div>
									<div className="text-sm text-muted-foreground">
										{money(share)}
										{personId !== record.payer_id &&
											left !== share &&
											(left > 0 ? `, ${money(left)} left` : ", paid back")}
									</div>
								</div>
								{left > 0 && !isSettled && (
									<Button variant="outline" asChild>
										<Link to={transferLink(personId, left)}>Mark paid</Link>
									</Button>
								)}
							</div>
						)
					})}
				</div>
			</Section>

			<Section title="Transfers for this">
				{transfers.map(transfer => (
					<Link
						key={transfer.id}
						to={`/ledgers/${ledger.id}/transfers/${transfer.id}`}
						className="flex items-center gap-3 rounded-lg bg-muted/50 px-3 py-2.5 hover:bg-muted"
					>
						<div className="flex items-center gap-1">
							<PersonAvatar people={ledger.people} id={transfer.from_id} />
							<ArrowRight className="size-4 text-muted-foreground" />
							<PersonAvatar people={ledger.people} id={transfer.to_id} />
						</div>
						<div className="min-w-0 flex-1">
							<div className="truncate">{transfer.title}</div>
							<div className="text-sm text-muted-foreground">
								{formatDate(transfer.date)}
							</div>
						</div>
						<div className="font-medium">
							{formatMoney(transfer.amount, transfer.currency)}
						</div>
					</Link>
				))}
				<Button variant="outline" asChild>
					<Link
						to={`/ledgers/${ledger.id}/transfers/new?${new URLSearchParams({
							title: record.title,
							record: record.id,
							...(me === record.payer_id ? {} : { to: record.payer_id }),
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
				description={
					transfers.length
						? `This can't be undone. Its transfers (${transfers.length}) are kept and move to the main list.`
						: "This can't be undone."
				}
			/>
		</EntryPage>
	)
}
