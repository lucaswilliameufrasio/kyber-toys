import { postgres, type Sql } from "kybersql";

const LOCAL_DEFAULT = "postgres://postgres:local-demo@127.0.0.1:55482/lab";

let client: Sql | undefined;

export function databaseUrl(): string {
	return process.env.DATABASE_URL || LOCAL_DEFAULT;
}

export function getSql(): Sql {
	if (!client) {
		client = postgres(databaseUrl(), { isolateCancels: true, onnotice: () => {} });
	}
	return client;
}

export async function closeSql(): Promise<void> {
	const current = client;
	client = undefined;
	if (current) {
		await current.end({ timeout: 5 });
	}
}
