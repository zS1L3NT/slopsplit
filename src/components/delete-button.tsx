import { useMutation } from "@tanstack/react-query"
import { toast } from "sonner"
import {
	AlertDialog,
	AlertDialogAction,
	AlertDialogCancel,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogTitle,
	AlertDialogTrigger,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { deleteEntry } from "@/lib/api"
import { useGoBack } from "@/lib/use-go-back"

export function DeleteButton({
	ledgerId,
	table,
	id,
	description,
}: {
	ledgerId: string
	table: "records" | "transfers"
	id: string
	description: string
}) {
	const goBack = useGoBack(`/ledgers/${ledgerId}`)
	const remove = useMutation({
		mutationFn: () => deleteEntry(ledgerId, table, id),
		onSuccess: goBack,
		onError: error => toast.error(error.message),
	})

	return (
		<AlertDialog>
			<AlertDialogTrigger asChild>
				<Button variant="destructive" disabled={remove.isPending}>
					Delete
				</Button>
			</AlertDialogTrigger>
			<AlertDialogContent>
				<AlertDialogHeader>
					<AlertDialogTitle>Delete this for everyone?</AlertDialogTitle>
					<AlertDialogDescription>{description}</AlertDialogDescription>
				</AlertDialogHeader>
				<AlertDialogFooter>
					<AlertDialogCancel>Cancel</AlertDialogCancel>
					<AlertDialogAction variant="destructive" onClick={() => remove.mutate()}>
						Delete
					</AlertDialogAction>
				</AlertDialogFooter>
			</AlertDialogContent>
		</AlertDialog>
	)
}
