import { useMutation } from "@tanstack/react-query"
import { useState } from "react"
import { Navigate, useParams, useSearchParams } from "react-router"
import { toast } from "sonner"
import { EntryFields, ImageField, useEntry } from "@/components/entry-fields"
import { Page } from "@/components/page"
import { PersonPicker } from "@/components/people"
import { SubmitButton } from "@/components/submit-button"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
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
		title: params.get("title") ?? "Transfer",
		icon: "💸",
		amount: params.get("amount") ?? "",
	})
	const [fromId, setFromId] = useState(transfer?.from_id ?? params.get("from") ?? me)
	const [toId, setToId] = useState(transfer?.to_id ?? params.get("to") ?? "")
	const [recordId, setRecordId] = useState(transfer?.record_id ?? params.get("record") ?? "")

	const save = useMutation({
		mutationFn: async () => {
			if (!toId) throw new Error("Pick who it's to")

			const { data, error } = transferInput.safeParse({
				...(await entry.submit()),
				from_id: fromId,
				to_id: toId,
				record_id: recordId || null,
			})
			if (error) throw new Error(error.issues[0]!.message)
			await saveTransfer(ledger.id, id, data)
		},
		onSuccess: goBack,
		onError: error => toast.error(error.message),
	})

	if (transferId && !transfer) return <Navigate to={`/ledgers/${ledger.id}`} replace />

	return (
		<Page title={transfer ? "Edit transfer" : "New transfer"} back={`/ledgers/${ledger.id}`}>
			<form
				className="flex flex-1 flex-col gap-6"
				onSubmit={event => {
					event.preventDefault()
					save.mutate()
				}}
			>
				<EntryFields entry={entry}>
					<Field>
						<FieldLabel>From</FieldLabel>
						<PersonPicker
							people={ledger.people}
							value={fromId}
							onChange={setFromId}
							label="From"
						/>
					</Field>
					<Field>
						<FieldLabel>To</FieldLabel>
						<PersonPicker
							people={ledger.people}
							value={toId}
							onChange={setToId}
							label="To"
						/>
					</Field>
				</EntryFields>
				<Field>
					<FieldLabel htmlFor="record">For a record (optional)</FieldLabel>
					<NativeSelect
						id="record"
						value={recordId}
						onChange={event => setRecordId(event.target.value)}
					>
						<NativeSelectOption value="">None</NativeSelectOption>
						{ledger.records
							.toSorted(byDate)
							.reverse()
							.map(record => (
								<NativeSelectOption key={record.id} value={record.id}>
									{record.icon} {record.title} · {formatDate(record.date)}
								</NativeSelectOption>
							))}
					</NativeSelect>
					<FieldDescription>
						It then shows inside that record, not in the main list.
					</FieldDescription>
				</Field>
				<ImageField entry={entry} />

				<div className="flex-1" />
				<SubmitButton pending={save.isPending}>Save</SubmitButton>
			</form>
		</Page>
	)
}
