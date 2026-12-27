// shared/protocol.ts
import type { SerializedGameState, SerializedOrder } from './game';

export type SseEvent =
    | { type: 'participants'; participants: string[]; host: string | null; afk?: string[] }
    | { type: 'mapVersion'; version: number }
    | { type: 'countries'; countries: Array<[string, number]> }
    | { type: 'gameStart'; turn: number; youAreHost: boolean }
    | { type: 'turnStarted'; turn: number }
    | { type: 'ordersBatch'; from: string; orders: SerializedOrder[]; ready: boolean }
    | { type: 'allReady'; turn: number }
    | { type: 'turnResult'; turn: number;
        movementState: SerializedGameState | null;
        state: SerializedGameState;
        orders: SerializedOrder[] }
    | { type: 'hostChanged'; host: string | null }
    | { type: 'historyInfo'; length: number }
    | { type: 'renames'; renames: Array<[number, string]> }
	| { type: 'countryColors'; colors: Array<[number, number]> }
	| { type: 'endVoteState'; you: boolean; pending: boolean }
	| { type: 'gameEnded'; turn: number; standings: StandingEntry[] };

export interface OrdersRequest {
    orders: SerializedOrder[];
    ready: boolean;
}

export interface WhoamiResponse {
    youAreHost: boolean;
    yourCountryIdx: number | null;
}

export interface HistoryEntry {
    turn: number;
    movement: SerializedGameState | null;
    final: SerializedGameState;
    orders: SerializedOrder[];
}

export interface HistoryResponse {
    entries: HistoryEntry[];
}
export interface StandingEntry {
	countryIdx: number;
	username: string | null;
	economy: number;
	tiles: number;
	treasury: number;
	rank: number;
}

export interface StandingsResponse {
	gameOver: boolean;
	turn: number;
	standings: StandingEntry[];
}

export interface MapListEntry {
	name: string;            // имя файла без расширения
	bytes: number;
	tiles: number | null;    // из info.json, null если архив битый
	world: number | null;    // сумма экономик
}

export interface MapListResponse {
	maps: MapListEntry[];
}