import { useMutation } from "@tanstack/react-query"
import { ChevronRight } from "lucide-react"
import { Link, Navigate, useParams } from "react-router"
import { toast } from "sonner"
import { DeleteButton } from "@/components/delete-button"
import { EntryPage } from "@/components/entry-page"
import { Group, IconDisc, Section } from "@/components/page"
import { PersonAvatar } from "@/components/people"
import { Button } from "@/components/ui/button"
import { requestRemoval, saveReceipt } from "@/lib/api"
import { useLedger } from "@/pages/ledger-layout"
import { inLedgerCurrency } from "~/ledger"
import { formatMoney } from "~/money"
import type { ReceiptInput, Settlement } from "~/schemas"

export function SettlementDetails() {
	const { ledger, me } = useLedger()
	const { settlementId } = useParams()
	const settlement = ledger.settlements.find(s => s.id === settlementId)

	if (!settlement) return <Navigate to={`/ledgers/${ledger.id}`} replace />

	const money = (amount: number) =>
		`${amount < 0 ? "−" : ""}${formatMoney(Math.abs(amount), ledger.currency)}`
	const parts = settlement.records.flatMap(({ record_id, amount }) => {
		const record = ledger.records.find(r => r.id === record_id)
		return record ? [{ record, amount }] : []
	})
	// Only left over once a record it covered was deleted
	const rest = inLedgerCurrency(ledger, settlement) - parts.reduce((acc, p) => acc + p.amount, 0)

	return (
		<EntryPage ledger={ledger} entry={settlement}>
			<Group>
				{(
					[
						["From", settlement.from_id],
						["To", settlement.to_id],
					] as const
				).map(([label, id]) => (
					<div key={label} className="flex min-h-16 items-center gap-3 px-4 py-2.5">
						<PersonAvatar people={ledger.people} id={id} />
						<div className="min-w-0 flex-1">
							<div className="font-detail text-[0.8125rem] text-muted-foreground">
								{label}
							</div>
							<div className="font-row truncate text-[0.9375rem] leading-snug">
								{id === me ? "You" : ledger.people.find(p => p.id === id)!.name}
							</div>
						</div>
					</div>
				))}
			</Group>

			{parts.length > 0 && (
				<Section title={parts.length === 1 ? "Settled record" : "Settled records"}>
					<Group>
						{parts.map(({ record, amount }) => (
							<Link
								key={record.id}
								to={`/ledgers/${ledger.id}/records/${record.id}`}
								className="flex min-h-16 items-center gap-3 px-4 py-3 transition-colors duration-100 hover:bg-secondary/60 active:bg-secondary"
							>
								<IconDisc>{record.icon}</IconDisc>
								<span className="font-row min-w-0 flex-1 truncate text-[0.9375rem]">
									{record.title}
								</span>
								<span className="font-row tnum shrink-0 text-[0.9375rem]">
									{money(amount)}
								</span>
								<ChevronRight className="size-4 shrink-0 text-muted-foreground" />
							</Link>
						))}
						{rest !== 0 && (
							<div className="font-detail tnum flex min-h-14 items-center justify-between gap-3 px-4 text-sm text-muted-foreground">
								<span>For a deleted record</span>
								<span>{money(rest)}</span>
							</div>
						)}
					</Group>
				</Section>
			)}

			<Receipt settlement={settlement} />
			{settlement.receipt !== "disputed" && <Removal settlement={settlement} />}
		</EntryPage>
	)
}

/** Asks the person who received a settlement whether it arrived, and shows everyone else the answer. */
function Receipt({ settlement }: { settlement: Settlement }) {
	const { ledger, me } = useLedger()
	const name = (id: string) => ledger.people.find(p => p.id === id)?.name ?? "Someone"
	const isReceiver = settlement.to_id === me
	const isPayer = settlement.from_id === me

	const save = useMutation({
		mutationFn: (receipt: ReceiptInput["receipt"]) =>
			saveReceipt(ledger.id, settlement.id, { receipt }),
		onError: error => toast.error(error.message),
	})

	if (settlement.receipt === "confirmed") return null
	if (settlement.receipt === "unconfirmed") {
		if (!isReceiver) {
			return (
				<p className="font-detail px-0.5 text-center text-sm text-muted-foreground">
					Not confirmed yet. It counts unless {name(settlement.to_id)} says it didn't
					arrive.
				</p>
			)
		}
		return (
			<Section title="Did you get this?">
				<p className="font-detail px-0.5 text-sm text-muted-foreground">
					It already counts. If it didn't arrive, say so and it will be owed again.
				</p>
				<div className="grid grid-cols-2 gap-2">
					<Button
						variant="secondary"
						disabled={save.isPending}
						onClick={() => save.mutate("disputed")}
					>
						Didn't get this
					</Button>
					<Button disabled={save.isPending} onClick={() => save.mutate("confirmed")}>
						Got it
					</Button>
				</div>
			</Section>
		)
	}

	return (
		<Section title={`${isReceiver ? "You" : name(settlement.to_id)} didn't get this`}>
			<p className="font-detail px-0.5 text-sm text-muted-foreground">
				It doesn't count, so what it settled is owed again. Before settling that another
				way, remove this.
			</p>
			{isReceiver && (
				<Button
					className="w-full"
					disabled={save.isPending}
					onClick={() => save.mutate("confirmed")}
				>
					Got it after all
				</Button>
			)}
			{(isReceiver || isPayer) && (
				<DeleteButton
					ledgerId={ledger.id}
					table="settlements"
					id={settlement.id}
					label="Remove settlement"
					description="This can't be undone. What it was for stays owed."
				/>
			)}
		</Section>
	)
}

/** The person who paid can remove a settlement, and everyone else has to ask them. */
function Removal({ settlement }: { settlement: Settlement }) {
	const { ledger, me } = useLedger()
	const name = (id: string) => ledger.people.find(p => p.id === id)?.name ?? "Someone"
	const isPayer = settlement.from_id === me
	const requesterId = settlement.removal_requested_by
	const requester = requesterId === me ? "You" : requesterId ? name(requesterId) : "Someone"

	const request = useMutation({
		mutationFn: (requested: boolean) => requestRemoval(ledger.id, settlement.id, requested),
		onError: error => toast.error(error.message),
	})

	if (settlement.removal_requested_at === null) {
		// They can still say that it never arrived, which needs no approval
		if (settlement.to_id === me && settlement.receipt === "unconfirmed") return null
		if (isPayer) {
			return (
				<DeleteButton
					ledgerId={ledger.id}
					table="settlements"
					id={settlement.id}
					label="Remove settlement"
					description="This can't be undone, and what it settled will be owed again."
				/>
			)
		}
		return (
			<div className="flex flex-col gap-2">
				<Button
					variant="destructive"
					className="w-full"
					disabled={request.isPending}
					onClick={() => request.mutate(true)}
				>
					Ask to remove
				</Button>
				<p className="font-detail px-0.5 text-center text-sm text-muted-foreground">
					{name(settlement.from_id)} paid this, so they have to approve removing it.
				</p>
			</div>
		)
	}

	return (
		<Section title="Removal requested">
			<p className="font-detail px-0.5 text-sm text-muted-foreground">
				{requester} asked to remove this settlement.{" "}
				{isPayer
					? "You paid it, so it stays unless you approve."
					: `It stays until ${name(settlement.from_id)} approves.`}
			</p>
			<Button
				variant="secondary"
				className="w-full"
				disabled={request.isPending}
				onClick={() => request.mutate(false)}
			>
				{isPayer ? "Keep settlement" : "Cancel request"}
			</Button>
			{isPayer && (
				<DeleteButton
					ledgerId={ledger.id}
					table="settlements"
					id={settlement.id}
					label="Approve removal"
					description="This can't be undone, and what it settled will be owed again."
				/>
			)}
		</Section>
	)
}
