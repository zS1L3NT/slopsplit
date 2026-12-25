import { useQuery } from "@tanstack/react-query"
import { useState } from "react"
import { Outlet, useOutletContext, useParams } from "react-router"
import { LoadError, Loading, Page } from "@/components/page"
import { PersonPicker } from "@/components/people"
import { ledgerQuery } from "@/lib/api"
import { Unlock } from "@/pages/unlock"
import type { Ledger } from "~/schemas"

export type LedgerContext = { ledger: Ledger; me: string; setMe: (id: string) => void }

export const useLedger = () => useOutletContext<LedgerContext>()

/** Loads the ledger, and asks once per phone which person is using it. */
export function LedgerLayout() {
	const { ledgerId } = useParams() as { ledgerId: string }
	const { data: ledger, error } = useQuery(ledgerQuery(ledgerId))
	const [me, setMe] = useState(() => localStorage.getItem(`me:${ledgerId}`))

	const pick = (id: string) => {
		localStorage.setItem(`me:${ledgerId}`, id)
		setMe(id)
	}

	if (ledger === null) return <Unlock ledgerId={ledgerId} />
	if (!ledger) return error ? <LoadError error={error} /> : <Loading />

	if (!me || !ledger.people.some(p => p.id === me)) {
		return (
			<Page title={ledger.title} back="/" className="justify-center">
				<div className="flex flex-col gap-1 text-center">
					<div className="text-5xl">{ledger.icon}</div>
					<h1 className="text-2xl font-semibold">Who are you?</h1>
					<p className="text-muted-foreground">
						You can change this later in the ledger's settings.
					</p>
				</div>
				<PersonPicker
					people={ledger.people}
					value=""
					onChange={pick}
					label="Who are you?"
				/>
			</Page>
		)
	}

	return <Outlet context={{ ledger, me, setMe: pick } satisfies LedgerContext} />
}
