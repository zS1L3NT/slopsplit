import { Navigate, Route, Routes } from "react-router"
import { Balances } from "@/pages/balances"
import { LedgerChat } from "@/pages/ledger-chat"
import { LedgerForm } from "@/pages/ledger-form"
import { LedgerLayout } from "@/pages/ledger-layout"
import { Ledgers } from "@/pages/ledgers"
import { RecordDetails } from "@/pages/record-details"
import { RecordForm } from "@/pages/record-form"
import { SettlementDetails } from "@/pages/settlement-details"
import { SettlementForm } from "@/pages/settlement-form"

export function App() {
	return (
		<Routes>
			<Route index element={<Ledgers />} />
			<Route path="ledgers/new" element={<LedgerForm />} />
			<Route path="ledgers/:ledgerId" element={<LedgerLayout />}>
				<Route index element={<LedgerChat />} />
				<Route path="edit" element={<LedgerForm />} />
				<Route path="balances" element={<Balances />} />
				<Route path="records/new" element={<RecordForm />} />
				<Route path="records/:recordId" element={<RecordDetails />} />
				<Route path="records/:recordId/edit" element={<RecordForm />} />
				<Route path="settlements/new" element={<SettlementForm />} />
				<Route path="settlements/:settlementId" element={<SettlementDetails />} />
				<Route path="settlements/:settlementId/edit" element={<SettlementForm />} />
			</Route>
			<Route path="*" element={<Navigate to="/" replace />} />
		</Routes>
	)
}
