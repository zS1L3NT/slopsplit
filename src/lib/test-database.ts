type Sqlite = {
	exec: (sql: string) => void
	prepare: (sql: string) => { all: (...values: unknown[]) => Record<string, unknown>[] }
}

/** An empty database with every migration applied. */
export function openDatabase() {
	// Vite can't bundle this one, so it's asked for at run time
	const { process } = globalThis as unknown as {
		process: {
			getBuiltinModule: (id: string) => { DatabaseSync: new (path: string) => Sqlite }
		}
	}
	const { DatabaseSync } = process.getBuiltinModule("node:sqlite")

	const database = new DatabaseSync(":memory:")
	const migrations = import.meta.glob<string>("/migrations/*.sql", {
		query: "?raw",
		import: "default",
		eager: true,
	})
	for (const [, sql] of Object.entries(migrations).sort()) database.exec(sql)
	return database
}

/** The parts of D1 that the Worker uses. */
export function d1(database: Sqlite) {
	const prepare = (sql: string, values: unknown[] = []) => {
		const all = () => ({ results: database.prepare(sql).all(...values) })
		return {
			bind: (...bound: unknown[]) => prepare(sql, bound),
			now: all,
			all: async () => all(),
			run: async () => all(),
			first: async (column?: string) => {
				const [row] = all().results
				return (column ? row?.[column] : row) ?? null
			},
		}
	}
	const batch = async (statements: ReturnType<typeof prepare>[]) => {
		database.exec("BEGIN")
		try {
			const results = statements.map(s => s.now())
			database.exec("COMMIT")
			return results
		} catch (error) {
			database.exec("ROLLBACK")
			throw error
		}
	}
	return { prepare: (sql: string) => prepare(sql), batch }
}
