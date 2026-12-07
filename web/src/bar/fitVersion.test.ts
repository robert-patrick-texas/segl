// Copyright 2026 segl contributors
//
// Licensed under the Apache License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License.
// You may obtain a copy of the License at
//
//     http://www.apache.org/licenses/LICENSE-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
// See the License for the specific language governing permissions and
// limitations under the License.

/**
 * `fitVersion` tries `segl v0.12.0`, then `segl`, then hides the version. A
 * stand-in for the bar puts the version on the row before it when its text
 * fits the room. Where the real bar puts it is the browser tests'
 * (web/e2e/bar-steady.spec.ts): it needs the bar's layout.
 */
import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { fitVersion, VERSION_TITLE, type VersionPart } from './fitVersion.ts';

/** Widths of `segl v0.12.0` and of `segl`, with the gap before each. */
const WIDTHS = { whole: 78, short: 34 } as const;

/** The version in a bar with this much room after the part before it. */
function versionIn(room: { width: number }): VersionPart & { tried: string[] } {
	const tried: string[] = [];
	const dataset: DOMStringMap = {};
	return {
		tried,
		hidden: false,
		dataset,
		title: VERSION_TITLE,
		textContent: 'segl v0.12.0',
		previousElementSibling: {
			getBoundingClientRect: () => ({ top: 4, bottom: 32 }) as DOMRect
		} as Element,
		getBoundingClientRect() {
			const fit = dataset['fit'] as keyof typeof WIDTHS;
			tried.push(fit);
			// On the row of the part before it, or below it, on a row of its own.
			return { top: WIDTHS[fit] <= room.width ? 8 : 36 } as DOMRect;
		}
	};
}

test('the version shows whole where segl v0.12.0 fits, with its tooltip', () => {
	const version = versionIn({ width: 80 });

	expect(fitVersion(version)).toBe('whole');
	expect(version.tried).toEqual(['whole']);
	expect(version.hidden).toBe(false);
	expect(version.dataset['fit']).toBe('whole');
	expect(version.title).toBe(VERSION_TITLE);
});

test('the version is cut to segl where only segl fits, and its tooltip gives the whole text', () => {
	const version = versionIn({ width: 50 });

	expect(fitVersion(version)).toBe('short');
	expect(version.tried).toEqual(['whole', 'short']);
	expect(version.hidden).toBe(false);
	expect(version.dataset['fit']).toBe('short');
	expect(version.title).toBe('segl v0.12.0');
});

test('the version is hidden where segl does not fit either', () => {
	const version = versionIn({ width: 20 });

	expect(fitVersion(version)).toBe('hidden');
	expect(version.tried).toEqual(['whole', 'short']);
	expect(version.hidden).toBe(true);
	expect(version.dataset['fit']).toBe('hidden');
});

test('a version cut or hidden shows whole again when the room grows', () => {
	const room = { width: 20 };
	const version = versionIn(room);
	expect(fitVersion(version)).toBe('hidden');

	room.width = 50;
	expect(fitVersion(version)).toBe('short');
	room.width = 80;
	expect(fitVersion(version)).toBe('whole');
	expect(version.hidden).toBe(false);
	expect(version.title).toBe(VERSION_TITLE);
});

test('bar.css sets no display on the version, which would undo hidden', () => {
	const css = readFileSync(new URL('./bar.css', import.meta.url), 'utf8').replace(
		/\/\*[\s\S]*?\*\//g,
		''
	);
	const rules = [...css.matchAll(/([^{}]*)\{([^{}]*)\}/g)].filter(([, selector]) =>
		selector!.includes('.segl-bar__version')
	);
	expect(rules, 'the rules for .segl-bar__version').not.toEqual([]);
	for (const [, selector, body] of rules) {
		expect(body, selector!.trim()).not.toMatch(/(^|[;{\s])display\s*:/);
	}
});
