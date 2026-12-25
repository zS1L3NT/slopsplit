import { Link } from "react-router"
import { HeroMoney } from "@/components/money"
import { Group, Page, Section } from "@/components/page"
import { PersonAvatar } from "@/components/people"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { useLedger } from "@/pages/ledger-layout"
import { balancesOf, inLedgerCurrency, settle, sharesOf } from "~/ledger"
import { CURRENCIES, formatMoney, toDecimalText } from "~/money"

export function Balances() {
	const { ledger, me } = useLedger()
	const balances = balancesOf(ledger)
	const myBalance = balances[me] ?? 0
	const money = (amount: number) => formatMoney(amount, ledger.currency)
	const name = (id: string) => ledger.people.find(p => p.id === id)?.name ?? "Someone"

	const isMine = (p: { from_id: string; to_id: string }) => p.from_id === me || p.to_id === me
	const payments = settle(balances).sort((a, b) => Number(isMine(b)) - Number(isMine(a)))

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

			<Section title="Settle everything">
				{payments.length ? (
					<>
						<p className="font-detail px-0.5 text-sm text-muted-foreground">
							Suggested payments to clear everyone. You may pay someone you don't owe
							directly.
						</p>
						<Group>
							{payments.map(payment => (
								<div
									key={`${payment.from_id}-${payment.to_id}`}
									className="flex min-h-16 items-center gap-3 px-4 py-3"
								>
									<PersonAvatar people={ledger.people} id={payment.from_id} />
									<div className="min-w-0 flex-1">
										<div className="font-row break-words text-[0.9375rem] leading-snug">
											{payment.from_id === me
												? `You pay ${name(payment.to_id)}`
												: `${name(payment.from_id)} pays ${payment.to_id === me ? "you" : name(payment.to_id)}`}
										</div>
										<div className="font-detail tnum text-[0.8125rem] text-muted-foreground">
											{money(payment.amount)}
										</div>
									</div>
									<Button variant="tint" size="sm" asChild>
										<Link
											to={`/ledgers/${ledger.id}/transfers/new?${new URLSearchParams(
												{
													title: "Settle up",
													from: payment.from_id,
													to: payment.to_id,
													amount: toDecimalText(
														payment.amount,
														CURRENCIES[ledger.currency],
													),
												},
											)}`}
										>
											Settle
										</Link>
									</Button>
								</div>
							))}
						</Group>
					</>
				) : (
					<p className="font-detail px-0.5 text-sm text-muted-foreground">
						Everyone is settled up.
					</p>
				)}
			</Section>
		</Page>
	)
}
