import { isToyName, TOY_NAMES, type ToyName } from "./lib/sse.ts";
import { closeSql, getSql } from "./lib/server/db.ts";
import { TOYS } from "./lib/server/toys.ts";

function usage(): string {
	return [
		"Usage:",
		"  node src/cli.ts init <toy> [toy...]",
		"  node src/cli.ts seed <toy> [toy...]",
		"  node src/cli.ts reset <toy> [toy...]",
		"",
		`Toys: ${TOY_NAMES.join(", ")} (or all)`
	].join("\n");
}

function parseTargets(values: string[]): ToyName[] | null {
	const tokens = values
		.flatMap((value) => value.split(","))
		.map((value) => value.trim())
		.filter(Boolean);

	if (tokens.length === 0) {
		return null;
	}
	if (tokens.includes("all")) {
		if (tokens.length !== 1) {
			return null;
		}
		return [...TOY_NAMES];
	}

	const names: ToyName[] = [];
	for (const token of tokens) {
		if (!isToyName(token)) {
			return null;
		}
		if (!names.includes(token)) {
			names.push(token);
		}
	}
	return names;
}

async function run(command: "init" | "seed" | "reset", names: ToyName[]): Promise<void> {
	const sql = getSql();
	try {
		for (const name of names) {
			const def = TOYS[name];
			const created = await sql.begin(async (tx) => {
				await tx`select pg_advisory_xact_lock(hashtext(${def.schema}))`;
				if (command === "init") {
					const [schema] = await tx`select to_regnamespace(${def.schema}) is not null as present`;
					if (schema?.present) {
						return false;
					}
				} else {
					await tx.unsafe(`drop schema if exists ${def.schema} cascade`);
				}
				await tx.unsafe(`create schema ${def.schema}`);
				for (const statement of def.createStatements) {
					await tx.unsafe(statement);
				}
				if (command !== "reset") {
					for (const statement of def.seedStatements) {
						await tx.unsafe(statement);
					}
				}
				return true;
			});
			if (!created) {
				continue;
			}
			console.log(
				command !== "reset"
					? `seeded ${name} (${def.schema})`
					: `reset ${name} (${def.schema}, empty schema)`
			);
		}
	} finally {
		await closeSql();
	}
}

async function main(): Promise<void> {
	const [rawCommand, ...rawTargets] = process.argv.slice(2);
	if (rawCommand !== "init" && rawCommand !== "seed" && rawCommand !== "reset") {
		console.error(usage());
		process.exitCode = 1;
		return;
	}
	const targets = parseTargets(rawTargets);
	if (!targets) {
		console.error(usage());
		process.exitCode = 1;
		return;
	}
	await run(rawCommand, targets);
}

try {
	await main();
} catch (error) {
	console.error(error instanceof Error ? error.message : error);
	await closeSql().catch(() => {});
	process.exitCode = 1;
}
