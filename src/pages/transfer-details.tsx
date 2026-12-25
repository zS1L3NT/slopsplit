import { ChevronRight } from "lucide-react"
import { Link, Navigate, useParams } from "react-router"
import { DeleteButton } from "@/components/delete-button"
import { EntryPage } from "@/components/entry-page"
import { Group, IconDisc, Section } from "@/components/page"
import { PersonAvatar } from "@/components/people"
import { useLedger } from "@/pages/ledger-layout"

export function TransferDetails() {
	const { ledger, me } = useLedger()
	const { transferId } = useParams()
	const transfer = ledger.transfers.find(t => t.id === transferId)
	const record = ledger.records.find(r => r.id === transfer?.record_id)

	if (!transfer) return <Navigate to={`/ledgers/${ledger.id}`} replace />

	return (
		<EntryPage ledger={ledger} entry={transfer}>
			<Group>
				{(
					[
						["From", transfer.from_id],
						["To", transfer.to_id],
					] as const
				).map(([label, id]) => (
					<div key={label} className="flex min-h-16 items-center gap-3 px-4 py-2.5">
						<PersonAvatar people={ledger.people} id={id} />
						<div className="min-w-0 flex-1">
							<div className="font-detail text-[0.8125rem] text-muted-foreground">
								{label}
							</div>
							<div className="font-row truncate text-[0.9375rem] leading-snug">
								{id === me ? "You" : ledger.people.find(p => p.id === id)!.name}
							</div>
						</div>
					</div>
				))}
			</Group>

			{record && (
				<Section title="For">
					<Group>
						<Link
							to={`/ledgers/${ledger.id}/records/${record.id}`}
							className="flex min-h-16 items-center gap-3 px-4 py-3 transition-colors duration-100 hover:bg-secondary/60 active:bg-secondary"
						>
							<IconDisc>{record.icon}</IconDisc>
							<span className="font-row min-w-0 flex-1 truncate text-[0.9375rem]">
								{record.title}
							</span>
							<ChevronRight className="size-4 shrink-0 text-muted-foreground" />
						</Link>
					</Group>
				</Section>
			)}

			<DeleteButton
				ledgerId={ledger.id}
				table="transfers"
				id={transfer.id}
				label="Delete transfer"
				description="This can't be undone."
			/>
		</EntryPage>
	)
}
