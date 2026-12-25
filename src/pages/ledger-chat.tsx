import { ArrowLeftRight, ArrowRight, Check, Plus, Settings } from "lucide-react"
import { Fragment, useLayoutEffect, useRef } from "react"
import { Link } from "react-router"
import { CopyLinkButton } from "@/components/copy-link-button"
import { Page } from "@/components/page"
import { PeopleStack, PersonAvatar } from "@/components/people"
import { Button } from "@/components/ui/button"
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty"
import { byDate, formatDate, formatTime } from "@/lib/dates"
import { cn } from "@/lib/utils"
import { useLedger } from "@/pages/ledger-layout"
import { balancesOf, inLedgerCurrency, sharesOf } from "~/ledger"
import { formatMoney } from "~/money"
import type { Ledger, LedgerRecord, Transfer } from "~/schemas"

/** The payer's icon shows once, on the last of their back-to-back records. */
const isSameRun = (record: LedgerRecord, next: LedgerRecord | Transfer | undefined) =>
	!!next && "payer_id" in next && next.payer_id === record.payer_id && next.date === record.date

// Where the list was when an entry was opened, to return to the same spot
let opened: { ledgerId: string; count: number; y: number } | null = null

export function LedgerChat() {
	const { ledger, me } = useLedger()
	const balance = balancesOf(ledger)[me]!

	// Linked transfers only show inside their record
	const entries = [...ledger.records, ...ledger.transfers.filter(t => !t.record_id)].sort(byDate)

	// Opens at the newest entry, or back where an entry was opened from
	const count = useRef(entries.length)
	useLayoutEffect(() => {
		const isBack = opened?.ledgerId === ledger.id && opened.count === count.current
		window.scrollTo(0, isBack ? opened!.y : document.documentElement.scrollHeight)
	}, [ledger.id])

	// Follows new entries, unless you've scrolled up to read older ones
	useLayoutEffect(() => {
		if (count.current === entries.length) return
		count.current = entries.length

		const { scrollHeight } = document.documentElement
		if (scrollHeight - window.innerHeight - window.scrollY < 400)
			window.scrollTo(0, scrollHeight)
	}, [entries.length])

	return (
		<Page
			title={
				<Link to="balances" className="block truncate">
					<div className="truncate leading-tight">{ledger.title}</div>
					<div className="text-sm font-normal text-muted-foreground">
						{balance === 0 ? (
							"You're settled up"
						) : (
							<>
								{balance > 0 ? "You're owed " : "You owe "}
								<span className={balance > 0 ? "text-positive" : "text-negative"}>
									{formatMoney(Math.abs(balance), ledger.currency)}
								</span>
							</>
						)}
					</div>
				</Link>
			}
			back="/"
			action={
				<Button variant="ghost" size="icon" aria-label="Ledger settings" asChild>
					<Link to="edit">
						<Settings className="size-5" />
					</Link>
				</Button>
			}
			className="gap-3 px-3 pb-0"
		>
			{entries.length ? (
				<div
					className="mt-auto flex flex-col gap-1.5"
					onClickCapture={() => {
						opened = { ledgerId: ledger.id, count: entries.length, y: window.scrollY }
					}}
				>
					{entries.map((entry, index) => (
						<Fragment key={entry.id}>
							{entry.date !== entries[index - 1]?.date && (
								<div className="pt-3 pb-1 text-center text-xs text-muted-foreground">
									{formatDate(entry.date)}
								</div>
							)}
							{"payer_id" in entry ? (
								<RecordBubble
									ledger={ledger}
									me={me}
									record={entry}
									isGrouped={isSameRun(entry, entries[index + 1])}
								/>
							) : (
								<TransferLine ledger={ledger} me={me} transfer={entry} />
							)}
						</Fragment>
					))}
				</div>
			) : (
				<Empty>
					<EmptyHeader>
						<EmptyTitle>Nothing here yet</EmptyTitle>
						<EmptyDescription>
							Add the first thing someone paid for, or send friends the link and the
							password.
						</EmptyDescription>
					</EmptyHeader>
					<CopyLinkButton ledgerId={ledger.id} />
				</Empty>
			)}

			<nav className="sticky bottom-0 -mx-3 mt-auto grid grid-cols-3 gap-2 bg-background px-3 pt-2 pb-4">
				<Button variant="secondary" size="lg" asChild>
					<Link to="records/new">
						<Plus /> Record
					</Link>
				</Button>
				<Button variant="secondary" size="lg" asChild>
					<Link to="transfers/new">
						<ArrowLeftRight /> Transfer
					</Link>
				</Button>
				<Button size="lg" asChild>
					<Link to="balances">
						<Check /> Settle up
					</Link>
				</Button>
			</nav>
		</Page>
	)
}

function RecordBubble({
	ledger,
	me,
	record,
	isGrouped,
}: {
	ledger: Ledger
	me: string
	record: LedgerRecord
	isGrouped: boolean
}) {
	const total = inLedgerCurrency(ledger, record)
	const shares = sharesOf(ledger, record, total)
	const isMine = record.payer_id === me
	const linked = ledger.transfers.filter(t => t.record_id === record.id).length

	// What this record alone does to my balance
	const sign = record.type === "expense" ? 1 : -1
	const change = sign * ((isMine ? total : 0) - (shares[me] ?? 0))

	return (
		<div className={cn("flex items-end gap-2", isMine && "flex-row-reverse")}>
			{isGrouped ? (
				<span className="w-6 shrink-0" />
			) : (
				<PersonAvatar people={ledger.people} id={record.payer_id} size="sm" />
			)}
			<Link
				to={`records/${record.id}`}
				className={cn(
					"grid w-[82%] grid-cols-[minmax(0,1fr)_auto] gap-x-3 rounded-2xl px-3 py-2 transition-colors",
					isMine ? "bg-primary/20 hover:bg-primary/25" : "bg-muted hover:bg-muted/80",
					!isGrouped && (isMine ? "rounded-br-sm" : "rounded-bl-sm"),
				)}
			>
				<div className="truncate">
					{record.icon} {record.title}
				</div>
				<div className="text-right font-medium whitespace-nowrap">
					{record.type === "income" && "+"}
					{formatMoney(record.amount, record.currency)}
				</div>
				<div className="flex items-center gap-2 overflow-hidden text-xs text-muted-foreground">
					<PeopleStack people={ledger.people} ids={Object.keys(shares)} size="xs" />
					{record.time && <time className="shrink-0">{formatTime(record.time)}</time>}
					{linked > 0 && (
						<span className="flex items-center gap-0.5" title="Linked transfers">
							<ArrowLeftRight className="size-3" /> {linked}
						</span>
					)}
				</div>
				<div
					className={cn(
						"text-right text-xs whitespace-nowrap text-muted-foreground",
						change > 0 && "text-positive",
						change < 0 && "text-negative",
					)}
				>
					{change === 0
						? isMine || shares[me]
							? "Only you"
							: "Not you"
						: `${change < 0 ? "You owe" : isMine ? "You lent" : "You're owed"} ${formatMoney(Math.abs(change), ledger.currency)}`}
				</div>
			</Link>
		</div>
	)
}

function TransferLine({
	ledger,
	me,
	transfer,
}: {
	ledger: Ledger
	me: string
	transfer: Transfer
}) {
	const name = (id: string) => (id === me ? "You" : ledger.people.find(p => p.id === id)!.name)

	return (
		<Link
			to={`transfers/${transfer.id}`}
			title={transfer.title}
			className="mx-auto flex max-w-full items-center gap-1.5 rounded-full border py-1 pr-3 pl-1 text-sm transition-colors hover:bg-muted"
		>
			<PersonAvatar people={ledger.people} id={transfer.from_id} size="sm" />
			<span className="truncate">{name(transfer.from_id)}</span>
			<ArrowRight className="size-3.5 shrink-0 text-muted-foreground" />
			<PersonAvatar people={ledger.people} id={transfer.to_id} size="sm" />
			<span className="truncate">{name(transfer.to_id)}</span>
			<span className="shrink-0 font-medium">
				{formatMoney(transfer.amount, transfer.currency)}
			</span>
		</Link>
	)
}
