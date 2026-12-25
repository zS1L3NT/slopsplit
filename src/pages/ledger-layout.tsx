import { useQuery } from "@tanstack/react-query"
import { ChevronRight } from "lucide-react"
import { useEffect, useState } from "react"
import { Outlet, useOutletContext, useParams } from "react-router"
import { Group, IconDisc, LoadError, Loading, Page } from "@/components/page"
import { PersonAvatar } from "@/components/people"
import { ledgerQuery } from "@/lib/api"
import { refreshPush } from "@/lib/push"
import { Unlock } from "@/pages/unlock"
import type { Ledger } from "~/schemas"

export type LedgerContext = { ledger: Ledger; me: string; setMe: (id: string) => void }

export const useLedger = () => useOutletContext<LedgerContext>()

/** Loads the ledger, and asks once per phone which person is using it. */
export function LedgerLayout() {
	const { ledgerId } = useParams() as { ledgerId: string }
	const { data: ledger, error } = useQuery(ledgerQuery(ledgerId))
	const [me, setMe] = useState(() => localStorage.getItem(`me:${ledgerId}`))

	const isOpen = !!ledger
	useEffect(() => {
		if (isOpen && me) void refreshPush(ledgerId, me)
	}, [isOpen, ledgerId, me])

	const pick = (id: string) => {
		localStorage.setItem(`me:${ledgerId}`, id)
		setMe(id)
	}

	if (ledger === null) return <Unlock ledgerId={ledgerId} />
	if (!ledger) return error ? <LoadError error={error} /> : <Loading />

	if (!me || !ledger.people.some(p => p.id === me)) {
		return (
			<Page title={ledger.title} back="/" className="justify-center">
				<div className="flex flex-col items-center gap-2 text-center">
					<IconDisc className="size-16 text-3xl">{ledger.icon}</IconDisc>
					<h1 className="font-title mt-1 text-2xl">Who are you?</h1>
					<p className="font-detail text-sm text-muted-foreground">
						You can change this later in settings.
					</p>
				</div>
				<Group>
					{ledger.people.map(person => (
						<button
							key={person.id}
							type="button"
							onClick={() => pick(person.id)}
							className="flex min-h-14 w-full items-center gap-3 px-4 py-3 text-left transition-colors duration-100 hover:bg-secondary/60 focus-visible:bg-secondary/60 focus-visible:outline-none active:bg-secondary"
						>
							<PersonAvatar people={ledger.people} id={person.id} />
							<span className="font-row min-w-0 flex-1 break-words text-[0.9375rem]">
								{person.name}
							</span>
							<ChevronRight className="size-4 shrink-0 text-muted-foreground" />
						</button>
					))}
				</Group>
			</Page>
		)
	}

	return <Outlet context={{ ledger, me, setMe: pick } satisfies LedgerContext} />
}
