import { ChevronRight } from "lucide-react"
import { Link, Navigate, useParams } from "react-router"
import { DeleteButton } from "@/components/delete-button"
import { EntryPage } from "@/components/entry-page"
import { Section } from "@/components/page"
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
			{(
				[
					["From", transfer.from_id],
					["To", transfer.to_id],
				] as const
			).map(([label, id]) => (
				<Section key={label} title={label}>
					<div className="flex items-center gap-3 rounded-lg bg-muted/50 px-3 py-2.5">
						<PersonAvatar people={ledger.people} id={id} />
						<div className="truncate">
							{id === me ? "You" : ledger.people.find(p => p.id === id)!.name}
						</div>
					</div>
				</Section>
			))}

			{record && (
				<Section title="For">
					<Link
						to={`/ledgers/${ledger.id}/records/${record.id}`}
						className="flex items-center gap-3 rounded-lg bg-muted/50 px-3 py-2.5 hover:bg-muted"
					>
						<span className="text-2xl">{record.icon}</span>
						<span className="flex-1 truncate">{record.title}</span>
						<ChevronRight className="size-4 text-muted-foreground" />
					</Link>
				</Section>
			)}

			<DeleteButton
				ledgerId={ledger.id}
				table="transfers"
				id={transfer.id}
				description="This can't be undone."
			/>
		</EntryPage>
	)
}
