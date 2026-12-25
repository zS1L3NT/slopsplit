import { Navigate, Route, Routes } from "react-router"
import { Balances } from "@/pages/balances"
import { LedgerChat } from "@/pages/ledger-chat"
import { LedgerForm } from "@/pages/ledger-form"
import { LedgerLayout } from "@/pages/ledger-layout"
import { Ledgers } from "@/pages/ledgers"
import { RecordDetails } from "@/pages/record-details"
import { RecordForm } from "@/pages/record-form"
import { TransferDetails } from "@/pages/transfer-details"
import { TransferForm } from "@/pages/transfer-form"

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
				<Route path="transfers/new" element={<TransferForm />} />
				<Route path="transfers/:transferId" element={<TransferDetails />} />
				<Route path="transfers/:transferId/edit" element={<TransferForm />} />
			</Route>
			<Route path="*" element={<Navigate to="/" replace />} />
		</Routes>
	)
}
