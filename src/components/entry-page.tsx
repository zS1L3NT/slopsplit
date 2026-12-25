import { Pencil } from "lucide-react"
import type { ReactNode } from "react"
import { Link } from "react-router"
import { Page } from "@/components/page"
import { Button } from "@/components/ui/button"
import { imageUrl } from "@/lib/api"
import { formatDate, formatTime } from "@/lib/dates"
import { inLedgerCurrency } from "~/ledger"
import { formatMoney } from "~/money"
import type { Ledger, LedgerRecord, Transfer } from "~/schemas"

/** The parts of a details page that records and transfers share. */
export function EntryPage({
	ledger,
	entry,
	children,
}: {
	ledger: Ledger
	entry: LedgerRecord | Transfer
	children: ReactNode
}) {
	return (
		<Page
			title=""
			back={`/ledgers/${ledger.id}`}
			action={
				<Button variant="ghost" size="icon" aria-label="Edit" asChild>
					<Link to="edit">
						<Pencil />
					</Link>
				</Button>
			}
		>
			<div className="flex flex-col items-center gap-1 text-center">
				<div className="text-5xl">{entry.icon}</div>
				<h1 className="text-xl font-semibold text-balance">{entry.title}</h1>
				<div className="text-3xl font-semibold">
					{formatMoney(entry.amount, entry.currency)}
				</div>
				{entry.currency !== ledger.currency && (
					<div className="text-sm text-muted-foreground">
						{formatMoney(inLedgerCurrency(ledger, entry), ledger.currency)} at 1{" "}
						{entry.currency} = {entry.rate} {ledger.currency}
					</div>
				)}
				<div className="text-sm text-muted-foreground">
					{formatDate(entry.date)}
					{entry.time && `, ${formatTime(entry.time)}`}
				</div>
			</div>

			{children}

			{entry.image_id && (
				<a href={imageUrl(ledger.id, entry.image_id)} target="_blank" rel="noreferrer">
					<img
						src={imageUrl(ledger.id, entry.image_id)}
						alt={`Attached to ${entry.title}`}
						className="w-full rounded-lg bg-muted"
					/>
				</a>
			)}
		</Page>
	)
}
