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
	label = "Delete",
	description,
}: {
	ledgerId: string
	table: "records" | "settlements"
	id: string
	label?: string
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
				<Button
					variant="destructive"
					size="default"
					disabled={remove.isPending}
					className="w-full"
				>
					{label}
				</Button>
			</AlertDialogTrigger>
			<AlertDialogContent className="rounded-[20px]">
				<AlertDialogHeader>
					<AlertDialogTitle>Delete this for everyone?</AlertDialogTitle>
					<AlertDialogDescription>{description}</AlertDialogDescription>
				</AlertDialogHeader>
				<AlertDialogFooter>
					<AlertDialogCancel variant="secondary">Cancel</AlertDialogCancel>
					<AlertDialogAction variant="destructive-solid" onClick={() => remove.mutate()}>
						Delete
					</AlertDialogAction>
				</AlertDialogFooter>
			</AlertDialogContent>
		</AlertDialog>
	)
}
