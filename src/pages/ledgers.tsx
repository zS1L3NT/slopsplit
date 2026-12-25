import { useQuery } from "@tanstack/react-query"
import { Plus } from "lucide-react"
import { Link } from "react-router"
import { LoadError, Loading, Page } from "@/components/page"
import { PeopleStack } from "@/components/people"
import { Button } from "@/components/ui/button"
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty"
import { Item, ItemContent, ItemGroup, ItemMedia, ItemTitle } from "@/components/ui/item"
import { ledgersQuery } from "@/lib/api"

export function Ledgers() {
	const { data: ledgers, error } = useQuery(ledgersQuery)

	if (!ledgers) return error ? <LoadError error={error} /> : <Loading />

	return (
		<Page title="Ledgers">
			{ledgers.length ? (
				<ItemGroup className="gap-2">
					{ledgers.map(ledger => (
						<Item key={ledger.id} variant="muted" asChild>
							<Link to={`/ledgers/${ledger.id}`}>
								<ItemMedia className="text-3xl">{ledger.icon}</ItemMedia>
								<ItemContent className="gap-2">
									<ItemTitle className="text-base">{ledger.title}</ItemTitle>
									<PeopleStack
										people={ledger.people}
										ids={ledger.people.map(p => p.id)}
									/>
								</ItemContent>
								<span className="text-muted-foreground">{ledger.currency}</span>
							</Link>
						</Item>
					))}
				</ItemGroup>
			) : (
				<Empty>
					<EmptyHeader>
						<EmptyTitle>No ledgers yet</EmptyTitle>
						<EmptyDescription>
							Make one for a trip, a house or anything you split, or open the link a
							friend sent you.
						</EmptyDescription>
					</EmptyHeader>
				</Empty>
			)}
			<Button size="lg" className="sticky bottom-4 mt-auto text-base" asChild>
				<Link to="/ledgers/new">
					<Plus /> New ledger
				</Link>
			</Button>
		</Page>
	)
}
