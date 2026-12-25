import { ArrowRight } from "lucide-react"
import { Link } from "react-router"
import { Page, Section } from "@/components/page"
import { PersonAvatar } from "@/components/people"
import { Button } from "@/components/ui/button"
import { Item, ItemContent, ItemDescription, ItemGroup, ItemTitle } from "@/components/ui/item"
import { cn } from "@/lib/utils"
import { useLedger } from "@/pages/ledger-layout"
import { balancesOf, inLedgerCurrency, settle, sharesOf } from "~/ledger"
import { CURRENCIES, formatMoney, toDecimalText } from "~/money"

export function Balances() {
	const { ledger, me } = useLedger()
	const balances = balancesOf(ledger)
	const money = (amount: number) => formatMoney(amount, ledger.currency)
	const name = (id: string) => ledger.people.find(p => p.id === id)!.name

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
		<Page title="Settle up" back={`/ledgers/${ledger.id}`}>
			<div className="flex flex-col items-center gap-1 rounded-2xl bg-muted/50 p-6">
				<div className="text-muted-foreground">
					{balances[me]! > 0
						? "You're owed"
						: balances[me]! < 0
							? "You owe"
							: "You're settled up"}
				</div>
				<div
					className={cn(
						"text-4xl font-semibold",
						balances[me]! > 0 && "text-positive",
						balances[me]! < 0 && "text-negative",
					)}
				>
					{money(Math.abs(balances[me]!))}
				</div>
			</div>

			<Section title="How to settle up">
				{payments.length ? (
					<ItemGroup className="gap-2">
						{payments.map(payment => (
							<Item key={`${payment.from_id}${payment.to_id}`} variant="muted">
								<div className="flex items-center gap-1">
									<PersonAvatar people={ledger.people} id={payment.from_id} />
									<ArrowRight className="size-4 text-muted-foreground" />
									<PersonAvatar people={ledger.people} id={payment.to_id} />
								</div>
								<ItemContent className="min-w-0">
									<ItemTitle className="text-base">
										{money(payment.amount)}
									</ItemTitle>
									<ItemDescription>
										{payment.from_id === me
											? `You pay ${name(payment.to_id)}`
											: `${name(payment.from_id)} pays ${payment.to_id === me ? "you" : name(payment.to_id)}`}
									</ItemDescription>
								</ItemContent>
								<Button variant={isMine(payment) ? "default" : "outline"} asChild>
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
										Mark paid
									</Link>
								</Button>
							</Item>
						))}
					</ItemGroup>
				) : (
					<p>Everyone is settled up 🎉</p>
				)}
			</Section>

			<Section title="Balances">
				<div className="flex flex-col divide-y rounded-lg bg-muted/50 px-3">
					{ledger.people
						.toSorted((a, b) => balances[b.id]! - balances[a.id]!)
						.map(person => (
							<div key={person.id} className="flex items-center gap-3 py-2.5">
								<PersonAvatar people={ledger.people} id={person.id} />
								<div className="min-w-0 flex-1 truncate">
									{person.name}
									{person.id === me && (
										<span className="text-muted-foreground"> (you)</span>
									)}
								</div>
								<div
									className={cn(
										"font-medium",
										balances[person.id]! > 0 && "text-positive",
										balances[person.id]! < 0 && "text-negative",
									)}
								>
									{balances[person.id]! > 0 && "+"}
									{money(balances[person.id]!)}
								</div>
							</div>
						))}
				</div>
			</Section>

			<Section title="Total spending">
				<div className="grid grid-cols-2 gap-2">
					{[
						["Group", spent.group],
						["You", spent.me],
					].map(([label, amount]) => (
						<div key={label} className="rounded-lg bg-muted/50 p-3">
							<div className="text-sm text-muted-foreground">{label}</div>
							<div className="text-lg font-medium">{money(amount as number)}</div>
						</div>
					))}
				</div>
			</Section>
		</Page>
	)
}
