import { useMutation } from "@tanstack/react-query"
import { Bot, Eye, EyeOff, Link2, Plus, X } from "lucide-react"
import { useRef, useState } from "react"
import { useNavigate, useOutletContext } from "react-router"
import { toast } from "sonner"
import { CurrencySelect } from "@/components/currency-select"
import { EmojiPicker } from "@/components/emoji-picker"
import { Group, Page, Section } from "@/components/page"
import { PersonSelect } from "@/components/people"
import { PushRow } from "@/components/push-controls"
import { SegmentedControl } from "@/components/segmented-control"
import { SubmitButton } from "@/components/submit-button"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { createLedger, saveLedger } from "@/lib/api"
import { refreshPush } from "@/lib/push"
import { useGoBack } from "@/lib/use-go-back"
import { useSettleMode } from "@/lib/use-ledger-prefs"
import type { LedgerContext } from "@/pages/ledger-layout"
import { ledgerInput, newLedgerInput } from "~/schemas"

const newPerson = () => ({ id: crypto.randomUUID() as string, name: "" })

export function LedgerForm() {
	const context = useOutletContext<LedgerContext | null>()
	const ledger = context?.ledger
	const navigate = useNavigate()
	const goBack = useGoBack(`/ledgers/${ledger?.id}`)

	const [id] = useState(() => ledger?.id ?? crypto.randomUUID())
	const [settleMode, setSettleMode] = useSettleMode(id)
	const [title, setTitle] = useState(ledger?.title ?? "")
	const [icon, setIcon] = useState(ledger?.icon ?? "✈️")
	const [currency, setCurrency] = useState(ledger?.currency ?? "KRW")
	const [people, setPeople] = useState(() => ledger?.people ?? [newPerson(), newPerson()])
	const [password, setPassword] = useState("")
	const [showPassword, setShowPassword] = useState(false)
	const personRefs = useRef<Record<string, HTMLInputElement | null>>({})

	const existingIds = new Set(ledger?.people.map(p => p.id) ?? [])
	const inUse = new Set([
		...(ledger?.records.flatMap(r => [r.payer_id, ...r.splits.map(s => s.person_id)]) ?? []),
		...(ledger?.settlements.flatMap(t => [t.from_id, t.to_id]) ?? []),
	])

	const addPerson = () => {
		const added = newPerson()
		setPeople(prev => [...prev, added])
		requestAnimationFrame(() => personRefs.current[added.id]?.focus())
	}

	const save = useMutation({
		mutationFn: async () => {
			if (people.some(p => existingIds.has(p.id) && !p.name.trim())) {
				throw new Error("Enter a name for every existing person")
			}
			const kept = people.filter(p => existingIds.has(p.id) || p.name.trim())
			const input = { title, icon, currency, people: kept }

			if (ledger) {
				const { data, error } = ledgerInput.safeParse({
					...input,
					password: password.trim() || undefined,
				})
				if (error) throw new Error(error.issues[0]!.message)
				await saveLedger(id, data)
				if (data.password) await refreshPush(id, context.me)
			} else {
				const { data, error } = newLedgerInput.safeParse({ ...input, password, id })
				if (error) throw new Error(error.issues[0]!.message)
				await createLedger(data)
				// Remember the creator (first row: "Your name") so they skip "Who are you?"
				if (data.people[0]) localStorage.setItem(`me:${id}`, data.people[0].id)
			}
		},
		onSuccess: () => (ledger ? goBack() : navigate(`/ledgers/${id}`, { replace: true })),
		onError: error => toast.error(error.message),
	})

	return (
		<Page
			title={ledger ? "Ledger settings" : "New ledger"}
			back={ledger ? `/ledgers/${id}` : "/"}
		>
			{context && ledger && (
				<>
					<Group inset="flush">
						<PersonSelect
							people={context.ledger.people}
							value={context.me}
							onChange={context.setMe}
							label="You are"
							me={context.me}
						/>
						<PushRow ledgerId={ledger.id} me={context.me} />
						<button
							type="button"
							className="font-row flex min-h-14 w-full items-center justify-between gap-3 px-4 text-[0.9375rem] text-tint-foreground transition-colors duration-100 hover:bg-secondary/60 active:bg-secondary"
							onClick={() =>
								navigator.clipboard
									.writeText(`${location.origin}/ledgers/${ledger.id}`)
									.then(
										() => toast.success("Invite link copied"),
										() =>
											toast.error(
												"Couldn't copy the link, copy it from the address bar",
											),
									)
							}
						>
							<span>Copy invite link</span>
							<Link2 className="size-4 shrink-0" />
						</button>
						{/* The same link for every ledger: Claude adds this one with add_ledger and its password */}
						<button
							type="button"
							className="font-row flex min-h-14 w-full items-center justify-between gap-3 px-4 text-[0.9375rem] text-tint-foreground transition-colors duration-100 hover:bg-secondary/60 active:bg-secondary"
							onClick={() =>
								navigator.clipboard.writeText(`${location.origin}/api/mcp`).then(
									() => toast.success("Claude connector link copied"),
									() => toast.error("Couldn't copy the connector link"),
								)
							}
						>
							<span>Copy Claude connector link</span>
							<Bot className="size-4 shrink-0" />
						</button>
					</Group>

					<Section title="Balances">
						<SegmentedControl
							value={settleMode}
							onChange={setSettleMode}
							options={[
								{ value: "pairs", label: "Settle up" },
								{ value: "all", label: "Settle everyone" },
							]}
							label="Balances"
						/>
						<p className="font-detail px-0.5 text-sm text-muted-foreground">
							{settleMode === "pairs"
								? "Shows what each pair owes each other directly, tied to records."
								: "Shows fewer settlements to clear everyone, even between people who don't owe directly."}
						</p>
					</Section>
				</>
			)}

			<form
				className="flex flex-1 flex-col gap-6"
				onSubmit={event => {
					event.preventDefault()
					save.mutate()
				}}
			>
				<Section title="Details">
					<Group inset="flush">
						<div className="flex min-h-16 items-center gap-3 px-4 transition-colors focus-within:bg-secondary/40">
							<EmojiPicker value={icon} onChange={setIcon} />
							<input
								aria-label="Title"
								required
								autoComplete="off"
								maxLength={80}
								placeholder="Korea trip"
								className="h-11 min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted-foreground"
								value={title}
								onChange={event => setTitle(event.target.value)}
							/>
						</div>
						<label
							htmlFor="currency"
							className="flex min-h-14 items-center justify-between gap-3 px-4"
						>
							<span className="font-row text-[0.9375rem]">Currency</span>
							<CurrencySelect
								id="currency"
								value={currency}
								onChange={setCurrency}
								disabled={inUse.size > 0}
								size="sm"
								className="font-code"
							/>
						</label>
					</Group>
					<p className="font-detail px-0.5 text-sm text-muted-foreground">
						Everyone settles up in this currency. It's locked once the ledger has
						entries.
					</p>
				</Section>

				<Section title="People">
					<Group inset="flush">
						{people.map((person, index) => {
							const locked = inUse.has(person.id)
							return (
								<div
									key={person.id}
									className="flex min-h-14 items-center gap-2 pr-2 pl-4 transition-colors focus-within:bg-secondary/40"
								>
									<input
										ref={el => {
											personRefs.current[person.id] = el
										}}
										aria-label={
											!ledger && index === 0
												? "Your name"
												: `Person ${index + 1}`
										}
										required={existingIds.has(person.id)}
										autoComplete="off"
										autoCapitalize="words"
										enterKeyHint="next"
										maxLength={40}
										placeholder={!ledger && index === 0 ? "Your name" : "Name"}
										className="h-11 min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted-foreground"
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
										onKeyDown={event => {
											if (event.key !== "Enter") return
											event.preventDefault()
											const next = people[index + 1]
											if (next) personRefs.current[next.id]?.focus()
											else addPerson()
										}}
									/>
									{locked ? (
										<span className="font-detail shrink-0 pr-2 text-xs text-muted-foreground">
											In use
										</span>
									) : (
										<Button
											type="button"
											variant="ghost"
											size="icon"
											aria-label={`Remove ${person.name || `person ${index + 1}`}`}
											className="text-muted-foreground"
											onClick={() =>
												setPeople(prev =>
													prev.filter(p => p.id !== person.id),
												)
											}
										>
											<X />
										</Button>
									)}
								</div>
							)
						})}
					</Group>
					<Button type="button" variant="tint" className="self-start" onClick={addPerson}>
						<Plus /> Add person
					</Button>
				</Section>

				<Section title={ledger ? "New password" : "Password"}>
					<div className="relative">
						<Input
							aria-label={ledger ? "New password" : "Password"}
							type={showPassword ? "text" : "password"}
							autoCapitalize="none"
							autoComplete="new-password"
							autoCorrect="off"
							spellCheck={false}
							required={!ledger}
							minLength={ledger ? undefined : 4}
							maxLength={200}
							placeholder={
								ledger ? "Leave blank to keep current" : "At least 4 characters"
							}
							className="pr-11"
							value={password}
							onChange={event => setPassword(event.target.value)}
						/>
						<Button
							type="button"
							variant="ghost"
							size="icon"
							aria-label={showPassword ? "Hide password" : "Show password"}
							className="absolute top-0.5 right-0.5 text-muted-foreground"
							onClick={() => setShowPassword(v => !v)}
						>
							{showPassword ? (
								<EyeOff className="size-4" />
							) : (
								<Eye className="size-4" />
							)}
						</Button>
					</div>
					<p className="font-detail px-0.5 text-sm text-muted-foreground">
						{ledger
							? "At least 4 characters. Changing it signs everyone else out."
							: "At least 4 characters. Friends need this and the link to open the ledger."}
					</p>
				</Section>

				<div className="flex-1" />
				<SubmitButton pending={save.isPending}>
					{ledger ? "Save" : "Create ledger"}
				</SubmitButton>
			</form>
		</Page>
	)
}
