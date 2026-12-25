import { Download } from "lucide-react"
import { Notice } from "@/components/notice"
import { Button } from "@/components/ui/button"
import { isInstalled, isIos, useInstall } from "@/lib/pwa"

export function InstallNotice() {
	const install = useInstall()
	if (isInstalled || (!install && !isIos)) return null

	return (
		<Notice
			id="install"
			icon={<Download className="size-5" />}
			title="Install Slopsplit"
			action={
				install && (
					<Button variant="tint" size="sm" onClick={install}>
						Install
					</Button>
				)
			}
		>
			{install
				? "Open it from your home screen, and get told when friends change something."
				: "Tap Share, then Add to Home Screen. You can turn on notifications there."}
		</Notice>
	)
}
