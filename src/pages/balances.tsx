import { ChevronRight } from "lucide-react"
import { Link } from "react-router"
import { FilterToggle } from "@/components/filter-toggle"
import { HeroMoney } from "@/components/money"
import { Group, Page, Section } from "@/components/page"
import { PersonAvatar } from "@/components/people"
import { Button } from "@/components/ui/button"
import { useLedgerFlag, useSettleMode } from "@/lib/use-ledger-prefs"
import { cn } from "@/lib/utils"
import { useLedger } from "@/pages/ledger-layout"
import {
	balancesOf,
	inLedgerCurrency,
	MAX_DISPUTED,
	openPairs,
	settleAll,
	sharesOf,
} from "~/ledger"
import { formatMoney } from "~/money"

export function Balances() {
	const { ledger, me } = useLedger()
	const [onlyMine, setOnlyMine] = useLedgerFlag(`only-mine:${ledger.id}`)
	const [settleMode] = useSettleMode(ledger.id)
	const balances = balancesOf(ledger)
	const myBalance = balances[me] ?? 0
	const money = (amount: number) => formatMoney(amount, ledger.currency)

	const name = (id: string) => ledger.people.find(p => p.id === id)?.name ?? "Someone"
	const isMine = (p: { from_id: string; to_id: string }) => p.from_id === me || p.to_id === me
	const allPairs = openPairs(ledger).sort((a, b) => Number(isMine(b)) - Number(isMine(a)))
	const allSettlements = settleAll(ledger).sort((a, b) => Number(isMine(b)) - Number(isMine(a)))
	const allDisputed = ledger.settlements
		.filter(s => s.receipt === "disputed")
		.sort((a, b) => Number(isMine(b)) - Number(isMine(a)))

	const pairs = onlyMine ? allPairs.filter(isMine) : allPairs
	const settlements = onlyMine ? allSettlements.filter(isMine) : allSettlements
	const disputed = onlyMine ? allDisputed.filter(isMine) : allDisputed

	const spent = ledger.records.reduce(
		(acc, record) => {
			const total = inLedgerCurrency(ledger, record) * (record.type === "expense" ? 1 : -1)
			const mine = sharesOf(ledger, record, Math.abs(total))[me] ?? 0
			return { group: acc.group + total, me: acc.me + Math.sign(total) * mine }
		},
		{ group: 0, me: 0 },
	)

	return (
		<Page title="Balances" back={`/ledgers/${ledger.id}`}>
			<div className="flex flex-col gap-0.5 pt-1">
				<div
					className={cn(
						"font-row text-sm",
						myBalance > 0 && "text-positive",
						myBalance < 0 && "text-negative",
						myBalance === 0 && "font-detail text-muted-foreground",
					)}
				>
					{myBalance > 0
						? "You're owed"
						: myBalance < 0
							? "You owe"
							: "You're settled up"}
				</div>
				<HeroMoney amount={myBalance} currency={ledger.currency} size="md" />
			</div>

			<div className="-mb-2 flex flex-wrap items-center gap-2">
				<FilterToggle checked={onlyMine} onChange={setOnlyMine}>
					Involving you
				</FilterToggle>
			</div>

			{settleMode === "pairs" ? (
				(pairs.length > 0 || allDisputed.length > MAX_DISPUTED) && (
					<Section title="Settle up">
						{allDisputed.length > MAX_DISPUTED ? (
							<p className="font-detail px-0.5 text-sm text-muted-foreground">
								Too many settlements didn't arrive to work out what's left. Sort
								some of those out first.
							</p>
						) : (
							<Group>
								{pairs.map(pair => (
									<SettleRow
										key={`${pair.from_id}-${pair.to_id}-${pair.count}`}
										pair={pair}
										detail={
											pair.count
												? ` · ${pair.count} ${pair.count === 1 ? "record" : "records"}`
												: " · not for a record"
										}
										source={pair.count ? undefined : "loose"}
									/>
								))}
							</Group>
						)}
					</Section>
				)
			) : (
				<Section title="Settle everyone">
					<p className="font-detail px-0.5 text-sm text-muted-foreground">
						{settlements.length
							? "A shorter way to clear everyone. These aren't tied to records, and you may pay someone you don't owe directly." +
								(allDisputed.length
									? " What depends on money that didn't arrive is left out."
									: "")
							: allDisputed.length > MAX_DISPUTED
								? "Too many settlements didn't arrive to work out what's left. Sort some of those out first."
								: allSettlements.length
									? "Nothing for you to settle."
									: allDisputed.length
										? "Nothing else to settle, apart from what didn't arrive."
										: "Everyone is settled up."}
					</p>
					{settlements.length > 0 && (
						<Group>
							{settlements.map(settlement => (
								<SettleRow
									key={`${settlement.from_id}-${settlement.to_id}`}
									pair={settlement}
									source="all"
								/>
							))}
						</Group>
					)}
				</Section>
			)}

			{disputed.length > 0 && (
				<Section title="Didn't arrive">
					<p className="font-detail px-0.5 text-sm text-muted-foreground">
						These don't count, so they're still owed. Remove one to settle it again.
					</p>
					<Group>
						{disputed.map(settlement => (
							<Link
								key={settlement.id}
								to={`/ledgers/${ledger.id}/settlements/${settlement.id}`}
								className="flex min-h-16 items-center gap-3 px-4 py-3 transition-colors duration-100 hover:bg-secondary/60 active:bg-secondary"
							>
								<PersonAvatar people={ledger.people} id={settlement.from_id} />
								<div className="min-w-0 flex-1">
									<div className="font-row break-words text-[0.9375rem] leading-snug">
										{settlement.to_id === me ? "You" : name(settlement.to_id)}{" "}
										didn't get this
									</div>
									<div className="font-detail tnum text-[0.8125rem] text-muted-foreground">
										{formatMoney(settlement.amount, settlement.currency)} from{" "}
										{settlement.from_id === me
											? "you"
											: name(settlement.from_id)}
									</div>
								</div>
								<ChevronRight className="size-4 shrink-0 text-muted-foreground" />
							</Link>
						))}
					</Group>
				</Section>
			)}

			<Section title="Everyone">
				<Group>
					{ledger.people
						.toSorted((a, b) => (balances[b.id] ?? 0) - (balances[a.id] ?? 0))
						.map(person => {
							const amount = balances[person.id] ?? 0
							return (
								<div
									key={person.id}
									className="flex min-h-14 items-center gap-3 px-4 py-2.5"
								>
									<PersonAvatar people={ledger.people} id={person.id} />
									<div className="font-row min-w-0 flex-1 truncate text-[0.9375rem]">
										{person.name}
										{person.id === me && (
											<span className="font-detail text-muted-foreground">
												{" "}
												(you)
											</span>
										)}
									</div>
									<div
										className={cn(
											"font-row tnum shrink-0 text-[0.9375rem]",
											amount > 0 && "text-positive",
											amount < 0 && "text-negative",
											amount === 0 &&
												"font-detail text-sm text-muted-foreground",
										)}
									>
										{amount === 0
											? "Settled"
											: `${amount > 0 ? "+" : "−"}${money(Math.abs(amount))}`}
									</div>
								</div>
							)
						})}
				</Group>
			</Section>

			<Section title="Spending">
				<Group inset="flush">
					<div className="flex min-h-13 items-center justify-between gap-3 px-4 py-3">
						<span className="font-detail text-sm text-muted-foreground">
							Group total
						</span>
						<span className="font-row tnum text-[0.9375rem]">{money(spent.group)}</span>
					</div>
					<div className="flex min-h-13 items-center justify-between gap-3 px-4 py-3">
						<span className="font-detail text-sm text-muted-foreground">
							Your share
						</span>
						<span className="font-row tnum text-[0.9375rem]">{money(spent.me)}</span>
					</div>
				</Group>
			</Section>
		</Page>
	)
}

function SettleRow({
	pair,
	detail,
	source,
}: {
	pair: { from_id: string; to_id: string; amount: number }
	detail?: string
	/** Where the form finds the amount, when it isn't for records. */
	source?: "all" | "loose"
}) {
	const { ledger, me } = useLedger()
	const name = (id: string) => ledger.people.find(p => p.id === id)?.name ?? "Someone"

	return (
		<div className="flex min-h-16 items-center gap-3 px-4 py-3">
			<PersonAvatar people={ledger.people} id={pair.from_id} />
			<div className="min-w-0 flex-1">
				<div className="font-row break-words text-[0.9375rem] leading-snug">
					{pair.from_id === me
						? `You pay ${name(pair.to_id)}`
						: `${name(pair.from_id)} pays ${pair.to_id === me ? "you" : name(pair.to_id)}`}
				</div>
				<div className="font-detail tnum text-[0.8125rem] text-muted-foreground">
					{formatMoney(pair.amount, ledger.currency)}
					{detail}
				</div>
			</div>
			<Button variant="tint" size="sm" asChild>
				<Link
					to={`/ledgers/${ledger.id}/settlements/new?${new URLSearchParams({
						from: pair.from_id,
						to: pair.to_id,
						...(source && { for: source }),
					})}`}
				>
					Settle
				</Link>
			</Button>
		</div>
	)
}
