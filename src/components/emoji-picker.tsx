import { useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { cn } from "@/lib/utils"

const EMOJIS = [
	..."🍛🍜🍲🥘🍗🍖🥩🍣🍕🍔🥟🍞🍰🍦☕🧋🍺🍶🍷🥤",
	..."🚕🚌🚇🚄✈️⛴️🚲⛽🏨🏠🎟️🎢🎤🎮🎬🏔️🏖️🏛️📷🗺️".match(/\p{Emoji}\uFE0F?/gu)!,
	..."🛒👕👟💄🎁💊📱🧺💵💳💸🧾🎉❤️🇰🇷🇸🇬🇯🇵🇹🇭🇹🇼🇲🇾".match(/\p{RI}\p{RI}|\p{Emoji}\uFE0F?/gu)!,
]

export function EmojiPicker({
	value,
	onChange,
	className,
}: {
	value: string
	onChange: (icon: string) => void
	className?: string
}) {
	const [open, setOpen] = useState(false)

	const pick = (icon: string) => {
		onChange(icon)
		setOpen(false)
	}

	return (
		<Popover open={open} onOpenChange={setOpen}>
			<PopoverTrigger asChild>
				<Button
					type="button"
					variant="secondary"
					size="icon"
					className={cn("size-11 text-xl", className)}
					aria-label="Icon"
				>
					{value}
				</Button>
			</PopoverTrigger>
			<PopoverContent
				align="start"
				onOpenAutoFocus={event => event.preventDefault()}
				className="w-[min(20rem,calc(100vw-2rem))] rounded-[20px] p-3"
			>
				<div className="grid max-h-60 grid-cols-7 overflow-y-auto">
					{EMOJIS.map(emoji => (
						<Button
							key={emoji}
							type="button"
							variant="ghost"
							className="h-10 rounded-xl px-0 text-xl"
							onClick={() => pick(emoji)}
						>
							{emoji}
						</Button>
					))}
				</div>
				<Input
					placeholder="Or type any emoji"
					aria-label="Type any emoji"
					value=""
					onChange={event => {
						const [first] = new Intl.Segmenter().segment(event.target.value.trim())
						if (first && /\p{Extended_Pictographic}|\p{RI}/u.test(first.segment))
							pick(first.segment)
					}}
				/>
			</PopoverContent>
		</Popover>
	)
}
