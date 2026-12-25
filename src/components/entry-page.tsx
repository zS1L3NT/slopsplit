import { Pencil } from "lucide-react"
import type { ReactNode } from "react"
import { Link } from "react-router"
import { HeroMoney } from "@/components/money"
import { IconDisc, Page } from "@/components/page"
import { Button } from "@/components/ui/button"
import { imageUrl } from "@/lib/api"
import { formatDate, formatTime } from "@/lib/dates"
import { inLedgerCurrency } from "~/ledger"
import { formatMoney } from "~/money"
import type { Ledger, LedgerRecord, Settlement } from "~/schemas"

/** The parts of a details page that records and settlements share. */
export function EntryPage({
	ledger,
	entry,
	subtitle,
	children,
}: {
	ledger: Ledger
	entry: LedgerRecord | Settlement
	subtitle?: ReactNode
	children: ReactNode
}) {
	return (
		<Page
			back={`/ledgers/${ledger.id}`}
			action={
				<Button variant="ghost" size="icon" aria-label="Edit" asChild>
					<Link to="edit">
						<Pencil className="size-5" />
					</Link>
				</Button>
			}
		>
			<div className="flex flex-col items-center gap-1 text-center">
				<IconDisc className="mb-2 size-14 text-3xl">{entry.icon}</IconDisc>
				<HeroMoney amount={entry.amount} currency={entry.currency} />
				<h1 className="font-section max-w-full text-lg text-balance break-words">
					{entry.title}
				</h1>
				{entry.currency !== ledger.currency && (
					<div className="font-detail tnum text-sm text-muted-foreground">
						{formatMoney(inLedgerCurrency(ledger, entry), ledger.currency)} at 1{" "}
						{entry.currency} = {entry.rate} {ledger.currency}
					</div>
				)}
				<div className="font-detail text-sm text-muted-foreground">
					{formatDate(entry.date)}
					{entry.time && `, ${formatTime(entry.time)}`}
				</div>
				{subtitle && <div className="font-row tnum text-[0.9375rem]">{subtitle}</div>}
			</div>

			{children}

			{entry.image_id && (
				<a
					href={imageUrl(ledger.id, entry.image_id)}
					target="_blank"
					rel="noreferrer"
					className="overflow-hidden rounded-[20px] bg-card"
				>
					<img
						src={imageUrl(ledger.id, entry.image_id)}
						alt={`Attached to ${entry.title}`}
						className="w-full"
					/>
				</a>
			)}
		</Page>
	)
}
