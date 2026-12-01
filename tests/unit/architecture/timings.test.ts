import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { sources } from './sources.js';

/**
 * How often a value is read again, how long a request gets, when a failure is
 * tried again and how long typing must pause are the constants of
 * `src/lib/utils/timing.ts`. They had grown into twelve values in about 25
 * places, written one at a time: the root layout passed 30000 to a state object
 * whose default was 30000, the Safe client had its own copy of the request
 * timeout, and 30 s, the period of four reads, is no number of blocks. A
 * value with a reason of its own is a named constant where it is used; a
 * bare number of milliseconds in a timer, a poll or a timeout fails here.
 */

// Comments out, line breaks kept, so a line number still points at the source
function blankComments(source: string): string {
	return source.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, (comment) =>
		comment.replace(/[^\n]/g, ' ')
	);
}

// The last argument of the call whose '(' is at `open`, or null if it never closes
function lastArgument(code: string, open: number): string | null {
	let depth = 0;
	let quote = '';
	let start = open + 1;
	for (let i = open + 1; i < code.length; i++) {
		const ch = code[i]!;
		if (quote) {
			if (ch === '\\') i++;
			else if (ch === quote) quote = '';
			continue;
		}
		if (ch === '"' || ch === "'" || ch === '`') quote = ch;
		else if ('([{'.includes(ch)) depth++;
		else if (')]}'.includes(ch)) {
			if (depth === 0) return code.slice(start, i).trim();
			depth--;
		} else if (ch === ',' && depth === 0) start = i + 1;
	}
	return null;
}

const NUMBER = /^\d[\d_]*(\.\d+)?$/;
const TIMER_CALL = /\b(?:setTimeout|setInterval|poll)\s*\(/g;
const NUMBER_IN_PLACE = [
	/\bAbortSignal\.timeout\(\s*\d/g,
	/\b(?:startAutoRefresh|startClock|watch)\(\s*\d/g,
	// a parameter's default or an option: intervalMs = 30000, timeoutMs: 20
	/\b[a-z]\w*Ms\s*[=:]\s*\d/g,
	// an option: timeout: 20, every: 12000, freshFor: 60000
	/\b(?:timeout|debounce|every|freshFor)\s*:\s*\d/g
];

/** The lines of `source` that pass a bare number of milliseconds */
export function bareDelays(source: string): number[] {
	const code = blankComments(source);
	const lineOf = (index: number) => code.slice(0, index).split('\n').length;
	const found = new Set<number>();
	for (const match of code.matchAll(TIMER_CALL)) {
		const delay = lastArgument(code, match.index + match[0].length - 1);
		if (delay !== null && NUMBER.test(delay)) found.add(lineOf(match.index));
	}
	for (const pattern of NUMBER_IN_PLACE) {
		for (const match of code.matchAll(pattern)) found.add(lineOf(match.index));
	}
	return [...found].sort((a, b) => a - b);
}

describe('bareDelays (the scan itself)', () => {
	it('finds a number as the delay of a timer or a poll, on the line the call starts', () => {
		expect(bareDelays('setTimeout(() => (copied = false), 2000);')).toEqual([1]);
		expect(bareDelays('x;\nconst stop = poll(() => {\n\tread(a(), b);\n}, 30_000);')).toEqual([2]);
		expect(bareDelays('setInterval(tick, 1000)')).toEqual([1]);
	});

	it('finds one passed to a period, a timeout, a default or an option', () => {
		expect(bareDelays('prices.startAutoRefresh(30000);')).toEqual([1]);
		expect(bareDelays("new Web3Value({ label: 'x', source, every: 60_000 })")).toEqual([1]);
		expect(bareDelays('{ source, freshFor: 5000 }')).toEqual([1]);
		expect(bareDelays('signal: AbortSignal.timeout(10_000)')).toEqual([1]);
		expect(bareDelays('startAutoRefresh(intervalMs = 10000) {')).toEqual([1]);
		expect(bareDelays('fetchJson(url, { timeoutMs: 20 })')).toEqual([1]);
		expect(bareDelays('http(url, { timeout: 10_000 })')).toEqual([1]);
		expect(bareDelays("{ label: 'x', debounce: 300 }")).toEqual([1]);
	});

	it('accepts a named delay, numbers inside the callback, and comments', () => {
		expect(bareDelays('poll(tick, BLOCK_TIME_MS)')).toEqual([]);
		expect(bareDelays('setTimeout(() => f(1, 2000), DELAY_MS)')).toEqual([]);
		expect(bareDelays("setTimeout(() => log('a, 5'), ms)")).toEqual([]);
		expect(bareDelays('setTimeout(run)')).toEqual([]);
		expect(bareDelays('const SHOWN_FOR_MS = 2000;')).toEqual([]);
		expect(bareDelays('// poll(x, 5000)\n/* setTimeout(f, 10) */')).toEqual([]);
		expect(bareDelays('nowSec - lastFireSec >= BLOCK_TIME_MS / 1000')).toEqual([]);
	});
});

describe('timings', () => {
	it('are named: utils/timing.ts, or a constant where the value has its own reason', () => {
		const found: string[] = [];
		for (const file of sources('src')) {
			for (const line of bareDelays(readFileSync(file, 'utf8'))) found.push(`${file}:${line}`);
		}
		expect(found).toEqual([]);
	});
});
