import { randomBytes } from "node:crypto";
import type { LiveQuery, Sql } from "kybersql";
import { getSql } from "./db.ts";

export const ARCADE_TOY = "sql-arcade";
export const ARCADE_TABLES = ["players", "scores"] as const;

export const ARCADE_LIMITS = {
	maxSqlLength: 2000,
	maxRows: 200,
	timeoutMs: 500,
	sessionTtlMs: 20 * 60_000
} as const;

const QUERY_START_TIMEOUT_MS = 1500;
const PENDING_STREAM_TTL_MS = 10_000;
const MAX_SESSIONS = 24;
const CLEANUP_INTERVAL_MS = 60_000;

export type ArcadeRow = Record<string, unknown>;
export type ArcadeRows = ArcadeRow[];

export interface ArcadeLimits {
	maxSqlLength: number;
	maxRows: number;
	timeoutMs: number;
	sessionTtlMs: number;
}

export interface ArcadeSessionInfo {
	sessionId: string;
	expiresAt: number;
	limits: ArcadeLimits;
	tables: readonly string[];
}

export interface ArcadeQuerySnapshot {
	streamId: string;
	columns: string[];
	rows: ArcadeRows;
	rowCount: number;
	limits: ArcadeLimits;
}

export interface ArcadeGame {
	id: number;
	playerId: number;
	level: number;
	points: number;
}

export class ArcadeError extends Error {
	readonly status: number;
	readonly code: string;
	readonly explanation: string;

	constructor(status: number, code: string, message: string, explanation: string) {
		super(message);
		this.name = "ArcadeError";
		this.status = status;
		this.code = code;
		this.explanation = explanation;
	}
}

interface ArcadeSession {
	token: string;
	role: string;
	schema: string;
	createdAt: number;
	lastUsedAt: number;
	expiresAt: number;
	closing: boolean;
	activeStreamId: string | null;
	streamIds: Set<string>;
}

export interface ArcadeStream {
	id: string;
	sessionToken: string;
	live: LiveQuery<ArcadeRows>;
	initialRows: ArcadeRows;
	columns: string[];
	createdAt: number;
	connected: boolean;
	closed: boolean;
	pendingTimer: ReturnType<typeof setTimeout> | null;
}

const sessions = new Map<string, ArcadeSession>();
const streams = new Map<string, ArcadeStream>();

const cleanupTimer = setInterval(() => {
	void cleanupExpiredArcade(getSql()).catch(() => {});
}, CLEANUP_INTERVAL_MS);
cleanupTimer.unref?.();

export function arcadeLimits(): ArcadeLimits {
	return {
		maxSqlLength: ARCADE_LIMITS.maxSqlLength,
		maxRows: ARCADE_LIMITS.maxRows,
		timeoutMs: ARCADE_LIMITS.timeoutMs,
		sessionTtlMs: ARCADE_LIMITS.sessionTtlMs
	};
}

function quoteIdent(name: string): string {
	if (!/^[a-z0-9_]+$/.test(name)) {
		throw new ArcadeError(500, "INTERNAL_ERROR", "Invalid sandbox identifier", "Erro interno do sandbox.");
	}
	return `"${name}"`;
}

function validToken(token: string): boolean {
	return /^[0-9a-f]{48}$/.test(token);
}

function touch(session: ArcadeSession): void {
	const now = Date.now();
	session.lastUsedAt = now;
	session.expiresAt = now + ARCADE_LIMITS.sessionTtlMs;
}

function requireSession(token: string): ArcadeSession {
	if (typeof token !== "string" || !validToken(token)) {
		throw new ArcadeError(
			404,
			"SESSION_NOT_FOUND",
			"Sandbox session not found",
			"A sessão descartável não existe ou já foi encerrada. Crie uma nova sessão."
		);
	}
	const session = sessions.get(token);
	if (!session || session.closing) {
		throw new ArcadeError(
			404,
			"SESSION_NOT_FOUND",
			"Sandbox session not found",
			"A sessão descartável não existe ou já foi encerrada. Crie uma nova sessão."
		);
	}
	if (session.expiresAt <= Date.now()) {
		throw new ArcadeError(
			410,
			"SESSION_EXPIRED",
			"Sandbox session expired",
			"A sessão descartável expirou por inatividade. Crie uma nova sessão."
		);
	}
	touch(session);
	return session;
}

export function arcadeColumnsOf(rows: ArcadeRows): string[] {
	const first = rows[0];
	if (!first || typeof first !== "object") {
		return [];
	}
	return Object.keys(first);
}

function normalizeSql(raw: unknown): string {
	if (typeof raw !== "string") {
		throw new ArcadeError(
			400,
			"INVALID_SQL",
			"SQL must be a string",
			"Envie a consulta como texto no campo sql."
		);
	}
	const trimmed = raw.trim();
	if (trimmed.length === 0) {
		throw new ArcadeError(
			400,
			"EMPTY_SQL",
			"SQL must not be empty",
			"Digite uma consulta SELECT para executar ao vivo."
		);
	}
	if (trimmed.length > ARCADE_LIMITS.maxSqlLength) {
		throw new ArcadeError(
			400,
			"SQL_TOO_LONG",
			`SQL exceeds ${ARCADE_LIMITS.maxSqlLength} characters`,
			`A consulta passa do limite de ${ARCADE_LIMITS.maxSqlLength} caracteres.`
		);
	}
	const sql = trimmed.replace(/;+\s*$/, "").trim();
	if (sql.length === 0) {
		throw new ArcadeError(
			400,
			"EMPTY_SQL",
			"SQL must not be empty",
			"Digite uma consulta SELECT para executar ao vivo."
		);
	}
	const withoutComments = sql.replace(
		/^\s*(?:--[^\n]*(?:\n|$)|\/\*[\s\S]*?\*\/\s*)*/,
		""
	);
	const leading = withoutComments.match(/^([a-z]+)/i)?.[1]?.toLowerCase() ?? "";
	if (!["select", "with", "table", "values"].includes(leading)) {
		throw new ArcadeError(
			400,
			"UNSUPPORTED_STATEMENT",
			"Only read-only SELECT queries are supported",
			"O SQL Arcade só aceita uma consulta SELECT somente leitura. Escritas, DDL e múltiplos comandos são recusados."
		);
	}
	return sql;
}

function buildLiveQuery(userSql: string): string {
	return `select * from (\n${userSql}\n) as sandbox_result limit ${ARCADE_LIMITS.maxRows + 1}`;
}

function classifyMessage(message: string, code: string): { code: string; explanation: string } {
	const lower = message.toLowerCase();
	if (
		code === "57014" ||
		/rerun_timeout|statement timeout|statement_timeout|timed out|timeout|canceling statement|aborted/i.test(
			lower
		)
	) {
		return {
			code: "QUERY_TIMEOUT",
			explanation: `A consulta passou do limite de ${ARCADE_LIMITS.timeoutMs} ms e foi cancelada. Simplifique filtros, junções ou use LIMIT.`
		};
	}
	if (
		code === "0A000" ||
		/not live|cannot be live|can't be live|refus|not supported|unsupported|deterministic|clock|current_timestamp|now\(\)|calls now|random\(\)|no commit can say|changes with no write|sequence|nextval|system catalog|foreign table|unlogged|temporary table|single select|tracked|volatile/i.test(
			message
		)
	) {
		return {
			code: "KYBER_REFUSED",
			explanation:
				"O Kyber só transmite SELECTs determinísticos e rastreáveis. Evite now(), CURRENT_TIMESTAMP, random(), sequências, catálogos do sistema, tabelas temporárias ou não registradas e comandos de escrita."
		};
	}
	if (
		code === "42501" ||
		/permission denied|must be owner|row-level security|insufficient privilege|not permitted/i.test(message)
	) {
		return {
			code: "PERMISSION_DENIED",
			explanation:
				"A consulta tentou acessar um objeto fora do teu sandbox ou executar algo além de leitura. Cada sessão só pode ler as próprias tabelas players e scores."
		};
	}
	if (code === "42601" || /syntax error/i.test(message)) {
		return {
			code: "SYNTAX_ERROR",
			explanation:
				"O PostgreSQL recusou a sintaxe da consulta. Revise palavras-chave, parênteses, vírgulas e nomes de colunas."
		};
	}
	if (code === "42P01" || /relation .* does not exist/i.test(message)) {
		return {
			code: "UNDEFINED_TABLE",
			explanation:
				"Uma tabela citada não existe no sandbox. As tabelas disponíveis são players e scores."
		};
	}
	if (code === "42703" || /column .* does not exist/i.test(message)) {
		return {
			code: "UNDEFINED_COLUMN",
			explanation:
				"Uma coluna citada não existe. Em players: id, name, team. Em scores: id, player_id, level, points."
		};
	}
	return {
		code: code || "QUERY_ERROR",
		explanation:
			"A consulta não pôde ser executada ao vivo. Confira o SQL, as tabelas players e scores e os limites do sandbox."
	};
}

export function describeArcadeError(error: unknown): {
	status: number;
	code: string;
	message: string;
	explanation: string;
} {
	if (error instanceof ArcadeError) {
		return {
			status: error.status,
			code: error.code,
			message: error.message,
			explanation: error.explanation
		};
	}
	const message = error instanceof Error ? error.message : String(error);
	const rawCode =
		typeof error === "object" &&
		error !== null &&
		typeof (error as { code?: unknown }).code === "string"
			? (error as { code: string }).code
			: "";
	const classified = classifyMessage(message, rawCode);
	const status =
		classified.code === "QUERY_TIMEOUT"
			? 408
			: ["SYNTAX_ERROR", "UNDEFINED_TABLE", "UNDEFINED_COLUMN"].includes(classified.code)
				? 400
				: 422;
	return { status, code: classified.code, message, explanation: classified.explanation };
}

export function arcadeErrorResponse(error: unknown): Response {
	const info = describeArcadeError(error);
	return Response.json(
		{ error: info.message, code: info.code, explanation: info.explanation },
		{ status: info.status }
	);
}

function toArcadeError(error: unknown): ArcadeError {
	if (error instanceof ArcadeError) {
		return error;
	}
	const info = describeArcadeError(error);
	return new ArcadeError(info.status, info.code, info.message, info.explanation);
}

export async function createArcadeSession(sql: Sql): Promise<ArcadeSessionInfo> {
	await cleanupExpiredArcade(sql);
	if (sessions.size >= MAX_SESSIONS) {
		throw new ArcadeError(
			503,
			"TOO_MANY_SESSIONS",
			"Too many active sandbox sessions",
			"Há sessões descartáveis demais abertas. Recarregue a página ou aguarde a expiração das sessões antigas."
		);
	}
	let token = "";
	let role = "";
	let schema = "";
	for (let attempt = 0; attempt < 5; attempt += 1) {
		token = randomBytes(24).toString("hex");
		const suffix = token.slice(0, 16);
		role = `sql_arcade_${suffix}`;
		schema = `arcade_${suffix}`;
		if (!sessions.has(token)) {
			break;
		}
	}
	const safeRole = quoteIdent(role);
	const safeSchema = quoteIdent(schema);
	const statements = [
		`create schema ${safeSchema}`,
		`create role ${safeRole} nologin`,
		`alter role ${safeRole} set statement_timeout = '${ARCADE_LIMITS.timeoutMs}ms'`,
		`alter role ${safeRole} set lock_timeout = '200ms'`,
		`alter role ${safeRole} set kyber.rerun_timeout = '${ARCADE_LIMITS.timeoutMs}ms'`,
		`alter role ${safeRole} set search_path = ${safeSchema}`,
		`create table ${safeSchema}.players (
			id integer primary key,
			name text not null,
			team text not null
		)`,
		`create table ${safeSchema}.scores (
			id integer primary key,
			player_id integer not null references ${safeSchema}.players(id),
			level integer not null check (level > 0),
			points integer not null check (points >= 0)
		)`,
		`insert into ${safeSchema}.players (id, name, team) values
			(1, 'ada', 'alpha'), (2, 'grace', 'beta'), (3, 'linus', 'alpha')`,
		`insert into ${safeSchema}.scores (id, player_id, level, points) values
			(1, 1, 1, 120), (2, 1, 2, 180), (3, 2, 1, 150),
			(4, 3, 3, 140), (5, 2, 2, 210)`,
		`grant usage on schema ${safeSchema} to ${safeRole}`,
		`grant select on all tables in schema ${safeSchema} to ${safeRole}`
	];
	try {
		await sql.begin(async (tx) => {
			for (const statement of statements) {
				await tx.unsafe(statement);
			}
		});
	} catch (error) {
		throw new ArcadeError(
			503,
			"SANDBOX_UNAVAILABLE",
			error instanceof Error ? error.message : String(error),
			"Não foi possível criar a sessão descartável agora. Verifique se o PostgreSQL e o Kyber estão disponíveis e tente novamente."
		);
	}
	const now = Date.now();
	const session: ArcadeSession = {
		token,
		role,
		schema,
		createdAt: now,
		lastUsedAt: now,
		expiresAt: now + ARCADE_LIMITS.sessionTtlMs,
		closing: false,
		activeStreamId: null,
		streamIds: new Set()
	};
	sessions.set(token, session);
	return {
		sessionId: token,
		expiresAt: session.expiresAt,
		limits: arcadeLimits(),
		tables: ARCADE_TABLES
	};
}

export async function closeArcadeStream(streamId: string): Promise<void> {
	const stream = streams.get(streamId);
	if (!stream) {
		return;
	}
	stream.closed = true;
	if (stream.pendingTimer !== null) {
		clearTimeout(stream.pendingTimer);
		stream.pendingTimer = null;
	}
	streams.delete(streamId);
	const session = sessions.get(stream.sessionToken);
	if (session) {
		session.streamIds.delete(streamId);
		if (session.activeStreamId === streamId) {
			session.activeStreamId = null;
		}
	}
	await stream.live.close().catch(() => {});
}

export async function createArcadeQuery(
	sql: Sql,
	sessionToken: string,
	rawSql: unknown
): Promise<ArcadeQuerySnapshot> {
	const session = requireSession(sessionToken);
	const userSql = normalizeSql(rawSql);
	if (session.activeStreamId) {
		await closeArcadeStream(session.activeStreamId);
	}
	const queryText = buildLiveQuery(userSql);
	const scoped = sql.as({
		role: session.role,
		settings: { search_path: session.schema }
	});
	const startup = new AbortController();
	let startTimedOut = false;
	const timer = setTimeout(() => {
		startTimedOut = true;
		startup.abort(
			new ArcadeError(
				408,
				"QUERY_TIMEOUT",
				`Query did not produce an initial snapshot within ${QUERY_START_TIMEOUT_MS} ms`,
				`A consulta passou do limite de ${ARCADE_LIMITS.timeoutMs} ms e foi cancelada. Simplifique filtros, junções ou use LIMIT.`
			)
		);
	}, QUERY_START_TIMEOUT_MS);
	timer.unref?.();

	let live: LiveQuery<ArcadeRows> | null = null;
	try {
		live = await scoped.watch<ArcadeRows>(queryText, [], {
			signal: startup.signal,
			share: false,
			onWaiting: () => {},
			onError: () => {}
		});
		clearTimeout(timer);
		const initial = live.initialData;
		if (!Array.isArray(initial)) {
			throw new ArcadeError(
				422,
				"NOT_A_RESULT_SET",
				"Query did not return a row list",
				"Use uma consulta SELECT que retorne linhas, como select * from scores."
			);
		}
		if (initial.length > ARCADE_LIMITS.maxRows) {
			await live.close().catch(() => {});
			live = null;
			throw new ArcadeError(
				413,
				"RESULT_TOO_LARGE",
				`Query returned more than ${ARCADE_LIMITS.maxRows} rows`,
				`O resultado passou do limite de ${ARCADE_LIMITS.maxRows} linhas. Adicione WHERE, agregue com GROUP BY ou use LIMIT ${ARCADE_LIMITS.maxRows}.`
			);
		}
		if (session.expiresAt <= Date.now() || session.closing) {
			await live.close().catch(() => {});
			live = null;
			throw new ArcadeError(
				410,
				"SESSION_EXPIRED",
				"Sandbox session expired",
				"A sessão descartável expirou por inatividade. Crie uma nova sessão."
			);
		}
		const initialRows: ArcadeRows = initial.map((row) => ({ ...row }));
		const streamId = randomBytes(16).toString("hex");
		const stream: ArcadeStream = {
			id: streamId,
			sessionToken,
			live,
			initialRows,
			columns: arcadeColumnsOf(initialRows),
			createdAt: Date.now(),
			connected: false,
			closed: false,
			pendingTimer: null
		};
		stream.pendingTimer = setTimeout(() => {
			void closeArcadeStream(streamId);
		}, PENDING_STREAM_TTL_MS);
		stream.pendingTimer.unref?.();
		streams.set(streamId, stream);
		session.streamIds.add(streamId);
		session.activeStreamId = streamId;
		touch(session);
		return {
			streamId,
			columns: stream.columns,
			rows: initialRows,
			rowCount: initialRows.length,
			limits: arcadeLimits()
		};
	} catch (error) {
		clearTimeout(timer);
		if (live) {
			await live.close().catch(() => {});
		}
		if (startTimedOut) {
			throw new ArcadeError(
				408,
				"QUERY_TIMEOUT",
				`Query did not produce an initial snapshot within ${QUERY_START_TIMEOUT_MS} ms`,
				`A consulta passou do limite de ${ARCADE_LIMITS.timeoutMs} ms e foi cancelada. Simplifique filtros, junções ou use LIMIT.`
			);
		}
		throw toArcadeError(error);
	}
}

export function claimArcadeStream(streamId: string): ArcadeStream {
	const stream = streams.get(streamId);
	if (!stream || stream.closed) {
		throw new ArcadeError(
			404,
			"STREAM_NOT_FOUND",
			"Query stream not found",
			"O stream da consulta não existe ou já foi encerrado. Execute a consulta novamente."
		);
	}
	if (stream.connected) {
		throw new ArcadeError(
			409,
			"STREAM_ALREADY_CONNECTED",
			"Query stream is already connected",
			"Este stream já está conectado. Execute a consulta novamente."
		);
	}
	const session = sessions.get(stream.sessionToken);
	if (!session || session.closing || session.expiresAt <= Date.now()) {
		void closeArcadeStream(streamId);
		throw new ArcadeError(
			410,
			"SESSION_EXPIRED",
			"Sandbox session expired",
			"A sessão descartável expirou por inatividade. Crie uma nova sessão."
		);
	}
	touch(session);
	if (stream.pendingTimer !== null) {
		clearTimeout(stream.pendingTimer);
		stream.pendingTimer = null;
	}
	stream.connected = true;
	return stream;
}

export async function simulateArcadeGame(sql: Sql, sessionToken: string): Promise<ArcadeGame> {
	const session = requireSession(sessionToken);
	const safeSchema = quoteIdent(session.schema);
	const [row] = await sql.begin(async (tx) => {
		await tx`select pg_advisory_xact_lock(hashtext(${`arcade:${session.schema}`}))`;
		const [next] = await tx.unsafe(
			`select coalesce(max(id), 0)::int + 1 as next_id from ${safeSchema}.scores`
		);
		const id = Number(next?.next_id ?? 1);
		const playerId = ((id - 1) % 3) + 1;
		const level = ((id - 1) % 3) + 1;
		const points = 120 + ((id * 37) % 181);
		await tx.unsafe(
			`insert into ${safeSchema}.scores (id, player_id, level, points) values ($1, $2, $3, $4)`,
			[id, playerId, level, points]
		);
		return [{ id, playerId, level, points }];
	});
	touch(session);
	return row;
}

export async function deleteArcadeSession(sql: Sql, sessionToken: string): Promise<boolean> {
	if (typeof sessionToken !== "string" || !validToken(sessionToken)) {
		return false;
	}
	const session = sessions.get(sessionToken);
	if (!session) {
		return false;
	}
	if (session.closing) {
		return true;
	}
	session.closing = true;
	for (const streamId of [...session.streamIds]) {
		await closeArcadeStream(streamId);
	}
	let cleanupError: unknown = null;
	try {
		await sql.unsafe(`drop schema if exists ${quoteIdent(session.schema)} cascade`);
		await sql.unsafe(`drop role if exists ${quoteIdent(session.role)}`);
	} catch (error) {
		cleanupError = error;
	} finally {
		sessions.delete(sessionToken);
	}
	if (cleanupError) {
		throw new ArcadeError(
			503,
			"CLEANUP_FAILED",
			cleanupError instanceof Error ? cleanupError.message : String(cleanupError),
			"Não foi possível remover completamente o sandbox descartável agora."
		);
	}
	return true;
}

export async function cleanupExpiredArcade(sql: Sql, now = Date.now()): Promise<void> {
	for (const [token, session] of [...sessions.entries()]) {
		if (session.expiresAt <= now && !session.closing) {
			await deleteArcadeSession(sql, token).catch(() => {});
		}
	}
}
