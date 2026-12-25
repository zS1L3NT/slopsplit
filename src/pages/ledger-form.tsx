import { useMutation } from "@tanstack/react-query"
import { Plus, X } from "lucide-react"
import { useState } from "react"
import { useNavigate, useOutletContext } from "react-router"
import { toast } from "sonner"
import { CopyLinkButton } from "@/components/copy-link-button"
import { CurrencySelect } from "@/components/currency-select"
import { EmojiPicker } from "@/components/emoji-picker"
import { Page } from "@/components/page"
import { PersonPicker } from "@/components/people"
import { SubmitButton } from "@/components/submit-button"
import { Button } from "@/components/ui/button"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { createLedger, saveLedger } from "@/lib/api"
import { useGoBack } from "@/lib/use-go-back"
import type { LedgerContext } from "@/pages/ledger-layout"
import { ledgerInput, newLedgerInput } from "~/schemas"

const newPerson = () => ({ id: crypto.randomUUID() as string, name: "" })

export function LedgerForm() {
	const context = useOutletContext<LedgerContext | null>()
	const ledger = context?.ledger
	const navigate = useNavigate()
	const goBack = useGoBack(`/ledgers/${ledger?.id}`)

	const [id] = useState(() => ledger?.id ?? crypto.randomUUID())
	const [title, setTitle] = useState(ledger?.title ?? "")
	const [icon, setIcon] = useState(ledger?.icon ?? "✈️")
	const [currency, setCurrency] = useState(ledger?.currency ?? "KRW")
	const [people, setPeople] = useState(() => ledger?.people ?? [newPerson(), newPerson()])
	const [password, setPassword] = useState("")

	const save = useMutation({
		mutationFn: async () => {
			const input = { title, icon, currency, people: people.filter(p => p.name.trim()) }
			if (ledger) {
				const { data, error } = ledgerInput.safeParse({
					...input,
					password: password.trim() || undefined,
				})
				if (error) throw new Error(error.issues[0]!.message)
				await saveLedger(id, data)
			} else {
				const { data, error } = newLedgerInput.safeParse({ ...input, password, id })
				if (error) throw new Error(error.issues[0]!.message)
				await createLedger(data)
			}
		},
		onSuccess: () => (ledger ? goBack() : navigate(`/ledgers/${id}`, { replace: true })),
		onError: error => toast.error(error.message),
	})

	const inUse = new Set([
		...(ledger?.records.flatMap(r => [r.payer_id, ...r.splits.map(s => s.person_id)]) ?? []),
		...(ledger?.transfers.flatMap(t => [t.from_id, t.to_id]) ?? []),
	])

	return (
		<Page
			title={ledger ? "Ledger settings" : "New ledger"}
			back={ledger ? `/ledgers/${id}` : "/"}
		>
			{context && (
				<Field>
					<FieldLabel>You are</FieldLabel>
					<PersonPicker
						people={context.ledger.people}
						value={context.me}
						onChange={context.setMe}
						label="You are"
					/>
					<FieldDescription>Only changes this device.</FieldDescription>
				</Field>
			)}
			{ledger && (
				<Field>
					<FieldLabel>Invite friends</FieldLabel>
					<CopyLinkButton ledgerId={ledger.id} />
					<FieldDescription>They also need the ledger's password.</FieldDescription>
				</Field>
			)}
			<form
				className="flex flex-1 flex-col gap-6"
				onSubmit={event => {
					event.preventDefault()
					save.mutate()
				}}
			>
				<Field>
					<FieldLabel htmlFor="title">Title</FieldLabel>
					<div className="flex gap-2">
						<EmojiPicker value={icon} onChange={setIcon} />
						<Input
							id="title"
							autoComplete="off"
							maxLength={80}
							placeholder="Korea trip"
							value={title}
							onChange={event => setTitle(event.target.value)}
						/>
					</div>
				</Field>

				<Field>
					<FieldLabel htmlFor="currency">Currency</FieldLabel>
					<CurrencySelect
						id="currency"
						value={currency}
						onChange={setCurrency}
						disabled={inUse.size > 0}
					/>
					<FieldDescription>
						Everyone settles up in this. It's locked once the ledger has entries.
					</FieldDescription>
				</Field>

				<Field>
					<FieldLabel>People</FieldLabel>
					{people.map((person, index) => (
						<div key={person.id} className="flex gap-2">
							<Input
								aria-label={`Person ${index + 1}`}
								autoComplete="off"
								maxLength={40}
								placeholder="Name"
								value={person.name}
								onChange={event =>
									setPeople(prev =>
										prev.map(p =>
											p.id === person.id
												? { ...p, name: event.target.value }
												: p,
										),
									)
								}
							/>
							<Button
								type="button"
								variant="ghost"
								size="icon"
								aria-label={`Remove ${person.name || `person ${index + 1}`}`}
								disabled={inUse.has(person.id)}
								onClick={() =>
									setPeople(prev => prev.filter(p => p.id !== person.id))
								}
							>
								<X />
							</Button>
						</div>
					))}
					<Button
						type="button"
						variant="outline"
						onClick={() => setPeople(prev => [...prev, newPerson()])}
					>
						<Plus /> Add person
					</Button>
				</Field>

				<Field>
					<FieldLabel htmlFor="password">
						{ledger ? "New password" : "Password"}
					</FieldLabel>
					<Input
						id="password"
						autoCapitalize="none"
						autoComplete="off"
						autoCorrect="off"
						spellCheck={false}
						maxLength={200}
						placeholder={ledger && "Leave blank to keep the current one"}
						value={password}
						onChange={event => setPassword(event.target.value)}
					/>
					<FieldDescription>
						{ledger
							? "Changing it signs everyone else out of this ledger."
							: "Friends need this and the link to open the ledger."}
					</FieldDescription>
				</Field>

				<div className="flex-1" />
				<SubmitButton pending={save.isPending}>
					{ledger ? "Save" : "Create ledger"}
				</SubmitButton>
			</form>
		</Page>
	)
}
