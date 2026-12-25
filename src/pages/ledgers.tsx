import { useQueries, useQuery } from "@tanstack/react-query"
import { Plus } from "lucide-react"
import { Link } from "react-router"
import { Group, IconDisc, LoadError, Loading, Page } from "@/components/page"
import { Button } from "@/components/ui/button"
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty"
import { ledgerQuery, ledgersQuery } from "@/lib/api"
import { cn } from "@/lib/utils"
import { balancesOf } from "~/ledger"
import { formatMoney } from "~/money"
import type { Ledger, LedgerSummary } from "~/schemas"

export function Ledgers() {
	const { data: ledgers, error } = useQuery(ledgersQuery)

	// Load unlocked ledgers without polling to show each ledger's net balance when `me` is known
	const details = useQueries({
		queries: (ledgers ?? []).map(ledger => ({
			...ledgerQuery(ledger.id),
			refetchInterval: false as const,
			enabled: !!localStorage.getItem(`me:${ledger.id}`),
		})),
	})

	if (!ledgers) return error ? <LoadError error={error} /> : <Loading />

	return (
		<Page hideHeader className="pt-safe gap-5 pt-4">
			<div className="flex items-center justify-between pt-2">
				<h1 className="font-title text-[1.75rem] leading-[2.125rem]">Ledgers</h1>
				<Button size="icon-lg" aria-label="New ledger" asChild>
					<Link to="/ledgers/new">
						<Plus className="size-5" />
					</Link>
				</Button>
			</div>

			{ledgers.length ? (
				<Group>
					{ledgers.map((ledger, index) => (
						<LedgerRow
							key={ledger.id}
							ledger={ledger}
							detail={details[index]?.data ?? null}
						/>
					))}
				</Group>
			) : (
				<Empty>
					<EmptyHeader>
						<EmptyTitle className="font-section text-base">No ledgers yet</EmptyTitle>
						<EmptyDescription>
							Make one for a trip, a flat or anything you split, or open a link a
							friend sent you.
						</EmptyDescription>
					</EmptyHeader>
					<Button size="lg" asChild>
						<Link to="/ledgers/new">
							<Plus /> New ledger
						</Link>
					</Button>
				</Empty>
			)}
		</Page>
	)
}

function LedgerRow({ ledger, detail }: { ledger: LedgerSummary; detail: Ledger | null }) {
	const me = localStorage.getItem(`me:${ledger.id}`)
	const hasBalance = !!detail && !!me && detail.people.some(p => p.id === me)
	const balance = hasBalance ? (balancesOf(detail)[me] ?? 0) : null

	return (
		<Link
			to={`/ledgers/${ledger.id}`}
			className="flex min-h-16 items-center gap-3 px-4 py-3 transition-colors duration-100 hover:bg-secondary/60 active:bg-secondary"
		>
			<IconDisc>{ledger.icon}</IconDisc>
			<div className="min-w-0 flex-1">
				<div className="font-row truncate text-[0.9375rem] leading-snug">
					{ledger.title}
				</div>
				<div className="font-detail text-[0.8125rem] text-muted-foreground">
					{ledger.people.length} people
				</div>
			</div>
			{balance === null ? (
				<span className="font-code shrink-0 text-xs text-muted-foreground">
					{ledger.currency}
				</span>
			) : balance === 0 ? (
				<span className="font-detail shrink-0 text-[0.8125rem] text-muted-foreground">
					Settled up
				</span>
			) : (
				<div className="shrink-0 text-right">
					<div
						className={cn(
							"font-row tnum text-[0.9375rem] leading-snug",
							balance > 0 ? "text-positive" : "text-negative",
						)}
					>
						{balance > 0 ? "+" : "−"}
						{formatMoney(Math.abs(balance), ledger.currency)}
					</div>
					<div className="font-detail text-xs text-muted-foreground">
						{balance > 0 ? "You're owed" : "You owe"}
					</div>
				</div>
			)}
		</Link>
	)
}
