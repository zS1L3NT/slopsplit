import { useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"

const EMOJIS = [
	..."🍛🍜🍲🥘🍗🍖🥩🍣🍕🍔🥟🍞🍰🍦☕🧋🍺🍶🍷🥤",
	..."🚕🚌🚇🚄✈️⛴️🚲⛽🏨🏠🎟️🎢🎤🎮🎬🏔️🏖️🏛️📷🗺️".match(/\p{Emoji}\uFE0F?/gu)!,
	..."🛒👕👟💄🎁💊📱🧺💵💳💸🧾🎉❤️🇰🇷🇸🇬🇯🇵🇹🇭🇹🇼🇲🇾".match(/\p{RI}\p{RI}|\p{Emoji}\uFE0F?/gu)!,
]

export function EmojiPicker({
	value,
	onChange,
}: {
	value: string
	onChange: (icon: string) => void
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
					variant="outline"
					size="icon"
					className="text-xl"
					aria-label="Icon"
				>
					{value}
				</Button>
			</PopoverTrigger>
			<PopoverContent align="start" className="w-80">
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
				<div className="grid grid-cols-8">
					{EMOJIS.map(emoji => (
						<Button
							key={emoji}
							type="button"
							variant="ghost"
							className="h-9 px-0 text-xl"
							onClick={() => pick(emoji)}
						>
							{emoji}
						</Button>
					))}
				</div>
			</PopoverContent>
		</Popover>
	)
}
