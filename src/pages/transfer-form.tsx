import { useMutation } from "@tanstack/react-query"
import { useState } from "react"
import { Navigate, useParams, useSearchParams } from "react-router"
import { toast } from "sonner"
import { EntryFields, useEntry } from "@/components/entry-fields"
import { Page, Section } from "@/components/page"
import { PersonSelect } from "@/components/people"
import { SubmitButton } from "@/components/submit-button"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import { saveTransfer } from "@/lib/api"
import { byDate, formatDate } from "@/lib/dates"
import { useGoBack } from "@/lib/use-go-back"
import { useLedger } from "@/pages/ledger-layout"
import { transferInput } from "~/schemas"

export function TransferForm() {
	const { ledger, me } = useLedger()
	const { transferId } = useParams()
	// Settle up and record pages fill these in
	const [params] = useSearchParams()
	const transfer = ledger.transfers.find(t => t.id === transferId)
	const goBack = useGoBack(`/ledgers/${ledger.id}`)

	const [id] = useState(() => transferId ?? crypto.randomUUID())
	const entry = useEntry(ledger, transfer, {
		title: params.get("title") ?? "",
		fallbackTitle: "Transfer",
		icon: "💸",
		amount: params.get("amount") ?? "",
	})

	const otherOnly =
		ledger.people.length === 2 ? (ledger.people.find(p => p.id !== me)?.id ?? "") : ""
	const paramFrom = params.get("from")
	const paramTo = params.get("to")

	const [toId, setToId] = useState(() => {
		if (transfer) return transfer.to_id
		if (paramTo) return paramTo
		if (!paramFrom || paramFrom === me) return otherOnly
		return ""
	})
	const [fromId, setFromId] = useState(() => {
		if (transfer) return transfer.from_id
		if (paramFrom) return paramFrom
		if (paramTo === me) return otherOnly
		return me
	})
	const [recordId, setRecordId] = useState(transfer?.record_id ?? params.get("record") ?? "")

	const changeFrom = (next: string) => {
		if (next && next === toId) setToId(fromId)
		setFromId(next)
	}
	const changeTo = (next: string) => {
		if (next && next === fromId) setFromId(toId)
		setToId(next)
	}

	// Show only records where this transfer's pair includes the payer and a split participant
	const linkableRecords = ledger.records
		.filter(record => {
			if (record.id === recordId) return true
			if (!fromId || !toId) return true
			const hasPair =
				(record.payer_id === toId && record.splits.some(s => s.person_id === fromId)) ||
				(record.payer_id === fromId && record.splits.some(s => s.person_id === toId))
			return hasPair
		})
		.toSorted(byDate)
		.reverse()

	const save = useMutation({
		mutationFn: async () => {
			const base = entry.validate()
			if (!fromId) throw new Error("Pick who paid")
			if (!toId) throw new Error("Pick who received it")

			const linked = linkableRecords.some(r => r.id === recordId) ? recordId : ""
			const { data, error } = transferInput.safeParse({
				...base,
				from_id: fromId,
				to_id: toId,
				record_id: linked || null,
			})
			if (error) throw new Error(error.issues[0]!.message)
			await entry.submit()
			await saveTransfer(ledger.id, id, data)
		},
		onSuccess: goBack,
		onError: error => toast.error(error.message),
	})

	if (transferId && !transfer) return <Navigate to={`/ledgers/${ledger.id}`} replace />

	return (
		<Page title={transfer ? "Edit transfer" : "New transfer"} back={`/ledgers/${ledger.id}`}>
			<form
				className="flex flex-1 flex-col gap-5"
				onSubmit={event => {
					event.preventDefault()
					save.mutate()
				}}
			>
				<EntryFields
					entry={entry}
					placeholder="Note (e.g. PayNow, cash)"
					titleRequired={false}
					details={
						<>
							<PersonSelect
								people={ledger.people}
								value={fromId}
								onChange={changeFrom}
								label="From"
								me={me}
								required
							/>
							<PersonSelect
								people={ledger.people}
								value={toId}
								onChange={changeTo}
								label="To"
								me={me}
								required
							/>
						</>
					}
				>
					{linkableRecords.length > 0 && (
						<Section title="Linked expense">
							<NativeSelect
								id="record"
								className="w-full"
								value={linkableRecords.some(r => r.id === recordId) ? recordId : ""}
								onChange={event => setRecordId(event.target.value)}
							>
								<NativeSelectOption value="">
									No specific expense
								</NativeSelectOption>
								{linkableRecords.map(record => (
									<NativeSelectOption key={record.id} value={record.id}>
										{record.icon} {record.title} · {formatDate(record.date)}
									</NativeSelectOption>
								))}
							</NativeSelect>
							{recordId && linkableRecords.some(r => r.id === recordId) && (
								<p className="font-detail px-0.5 text-sm text-muted-foreground">
									Counts towards that expense's share and stays inside its page.
								</p>
							)}
						</Section>
					)}
				</EntryFields>

				<div className="flex-1" />
				<SubmitButton pending={save.isPending}>Save</SubmitButton>
			</form>
		</Page>
	)
}
