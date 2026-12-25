import { ArrowLeftRight, Plus, Scale, Settings } from "lucide-react"
import { useLayoutEffect, useRef } from "react"
import { Link } from "react-router"
import { CopyLinkButton } from "@/components/copy-link-button"
import { HeroMoney } from "@/components/money"
import { Group, IconDisc, Page, Section } from "@/components/page"
import { PushNotice } from "@/components/push-controls"
import { Button } from "@/components/ui/button"
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty"
import { byDate, formatDate } from "@/lib/dates"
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
import { formatMoney } from "~/money"
import type { Ledger, LedgerRecord, Transfer } from "~/schemas"

// Where the list was when an entry was opened, so back navigation returns to the same spot
let opened: { ledgerId: string; count: number; y: number } | null = null

export function LedgerChat() {
	const { ledger, me } = useLedger()
	const balances = balancesOf(ledger)
	const balance = balances[me] ?? 0
	const allSettled = Object.values(balances).every(b => b === 0)
	const settled = settledAt(ledger)

	// Newest first; linked transfers only show inside their record
	const entries = [...ledger.records, ...ledger.transfers.filter(t => !t.record_id)]
		.sort(byDate)
		.reverse()

	const count = useRef(entries.length)
	count.current = entries.length
	useLayoutEffect(() => {
		const isBack = opened?.ledgerId === ledger.id && opened.count === count.current
		window.scrollTo(0, isBack ? opened!.y : 0)
	}, [ledger.id])

	const days: { date: string; items: (LedgerRecord | Transfer)[] }[] = []
	for (const entry of entries) {
		const last = days[days.length - 1]
		if (last?.date === entry.date) last.items.push(entry)
		else days.push({ date: entry.date, items: [entry] })
	}

	return (
		<Page
			title={ledger.title}
			back="/"
			preserveScroll
			action={
				<Button variant="ghost" size="icon" aria-label="Ledger settings" asChild>
					<Link to="edit">
						<Settings className="size-5" />
					</Link>
				</Button>
			}
		>
			<div className="flex flex-col gap-1 pt-1">
				<div
					className={cn(
						"font-row text-sm",
						balance > 0 && "text-positive",
						balance < 0 && "text-negative",
						balance === 0 && "font-detail text-muted-foreground",
					)}
				>
					{balance > 0 ? "You're owed" : balance < 0 ? "You owe" : "You're settled up"}
				</div>
				<HeroMoney amount={balance} currency={ledger.currency} />
				<div className="mt-3 flex gap-2">
					<Button variant="tint" asChild>
						<Link to="balances">
							<Scale /> Balances
						</Link>
					</Button>
					<Button variant="tint" asChild>
						<Link to="transfers/new">
							<ArrowLeftRight /> Transfer
						</Link>
					</Button>
				</div>
			</div>

			<PushNotice ledgerId={ledger.id} me={me} />

			{days.length ? (
				<div
					className="flex flex-col gap-5"
					onClickCapture={() => {
						opened = { ledgerId: ledger.id, count: entries.length, y: window.scrollY }
					}}
				>
					{days.map(({ date, items }) => (
						<Section key={date} title={formatDate(date)} subtle>
							<Group>
								{items.map(entry =>
									"payer_id" in entry ? (
										<RecordRow
											key={entry.id}
											ledger={ledger}
											me={me}
											record={entry}
											settled={settled}
											allSettled={allSettled}
										/>
									) : (
										<TransferRow
											key={entry.id}
											ledger={ledger}
											me={me}
											transfer={entry}
										/>
									),
								)}
							</Group>
						</Section>
					))}
				</div>
			) : (
				<Empty>
					<EmptyHeader>
						<EmptyTitle className="font-section text-base">No expenses yet</EmptyTitle>
						<EmptyDescription>
							Add the first thing someone paid for, or share the link and password
							with friends.
						</EmptyDescription>
					</EmptyHeader>
					<CopyLinkButton ledgerId={ledger.id} />
				</Empty>
			)}

			<div className="pb-safe sticky bottom-0 -mx-4 mt-auto -mb-8 bg-background/95 px-4 pt-3 backdrop-blur-sm">
				<Button size="lg" className="w-full" asChild>
					<Link to="records/new">
						<Plus className="size-[1.125rem]" /> Add expense
					</Link>
				</Button>
			</div>
		</Page>
	)
}

function RecordRow({
	ledger,
	me,
	record,
	settled,
	allSettled,
}: {
	ledger: Ledger
	me: string
	record: LedgerRecord
	settled: Record<string, number>
	allSettled: boolean
}) {
	const isExpense = record.type === "expense"
	const isMine = record.payer_id === me
	const payerName = isMine
		? "You"
		: (ledger.people.find(p => p.id === record.payer_id)?.name ?? "Someone")
	const linked = ledger.transfers.filter(t => t.record_id === record.id).length

	const total = inLedgerCurrency(ledger, record)
	const shares = sharesOf(ledger, record, total)
	const outstanding = outstandingOf(ledger, record)
	const money = (amount: number) => formatMoney(amount, ledger.currency)

	let statusText = "Not in this split"
	let statusTone: "positive" | "negative" | "muted" = "muted"

	if (isMine) {
		const others = Object.keys(outstanding)
		if (!others.length) {
			statusText = "Only you"
		} else {
			let openLeft = 0
			let overpaid = 0
			let anySettled = false
			let anyViaBalances = false
			let anyLinkedPaid = false
			for (const personId of others) {
				const left = outstanding[personId] ?? 0
				if (left < 0) {
					overpaid += -left
				} else if (left === 0) {
					anyLinkedPaid = true
				} else {
					const state = shareSettlement(record, personId, settled, allSettled)
					if (state === "settled") anySettled = true
					else if (state === "via-balances") anyViaBalances = true
					else openLeft += left
				}
			}
			if (openLeft > 0) {
				statusText = `${isExpense ? "You're owed" : "You owe"} ${money(openLeft)}`
				statusTone = isExpense ? "positive" : "negative"
			} else if (overpaid > 0) {
				statusText = `${isExpense ? "You owe" : "You're owed"} ${money(overpaid)}`
				statusTone = isExpense ? "negative" : "positive"
			} else if (anyViaBalances) {
				statusText = "Owed in Balances"
			} else {
				statusText = anySettled && !anyLinkedPaid ? "Settled" : "Paid back"
			}
		}
	} else if (me in shares) {
		const left = outstanding[me] ?? 0
		if (left < 0) {
			statusText = `Overpaid ${money(-left)}`
			statusTone = "negative"
		} else if (left === 0) {
			statusText = "Paid back"
		} else {
			const state = shareSettlement(record, me, settled, allSettled)
			if (state === "settled") {
				statusText = "Settled"
			} else if (state === "via-balances") {
				statusText = "Owed in Balances"
			} else {
				statusText = `${isExpense ? "You owe" : "You're owed"} ${money(left)}`
				statusTone = isExpense ? "negative" : "positive"
			}
		}
	}

	return (
		<Link
			to={`records/${record.id}`}
			className="flex min-h-16 items-center gap-3 px-4 py-3 transition-colors duration-100 hover:bg-secondary/60 active:bg-secondary"
		>
			<IconDisc>{record.icon}</IconDisc>
			<div className="min-w-0 flex-1">
				<div className="font-row truncate text-[0.9375rem] leading-snug">
					{record.title}
				</div>
				<div className="font-detail truncate text-[0.8125rem] text-muted-foreground">
					{payerName} {isExpense ? "paid" : "received"}
					{linked > 0 && ` · ${linked} ${linked === 1 ? "payment" : "payments"}`}
				</div>
			</div>
			<div className="shrink-0 text-right">
				<div className="font-row tnum text-[0.9375rem] leading-snug">
					{!isExpense && "+"}
					{formatMoney(record.amount, record.currency)}
				</div>
				<div
					className={cn(
						"font-detail tnum text-xs",
						statusTone === "positive" && "text-positive",
						statusTone === "negative" && "text-negative",
						statusTone === "muted" && "text-muted-foreground",
					)}
				>
					{statusText}
				</div>
			</div>
		</Link>
	)
}

function TransferRow({ ledger, me, transfer }: { ledger: Ledger; me: string; transfer: Transfer }) {
	const name = (id: string) =>
		id === me ? "You" : (ledger.people.find(p => p.id === id)?.name ?? "Someone")
	const from = name(transfer.from_id)
	const to = transfer.to_id === me ? "you" : name(transfer.to_id)

	return (
		<Link
			to={`transfers/${transfer.id}`}
			className="flex min-h-16 items-center gap-3 px-4 py-3 transition-colors duration-100 hover:bg-secondary/60 active:bg-secondary"
		>
			<IconDisc className="bg-tint text-tint-foreground">
				<ArrowLeftRight className="size-[1.125rem]" />
			</IconDisc>
			<div className="min-w-0 flex-1">
				<div className="font-row truncate text-[0.9375rem] leading-snug">
					{transfer.title}
				</div>
				<div className="font-detail truncate text-[0.8125rem] text-muted-foreground">
					{from} paid {to}
				</div>
			</div>
			<div className="font-row tnum shrink-0 text-[0.9375rem] leading-snug">
				{formatMoney(transfer.amount, transfer.currency)}
			</div>
		</Link>
	)
}
