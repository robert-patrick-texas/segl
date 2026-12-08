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
 * `fitBar` hides the notice where it needs three lines. A stand-in for the
 * notice gives its lines. Where the real bar puts its parts is the browser
 * tests' (web/e2e/bar-fit.spec.ts).
 */
import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { fitBar, lineCount, type Box } from './fitBar.ts';

/** A box of `height` pixels at `top`, as wide as text is. */
function box(top: number, height: number): Box {
	return { top, bottom: top + height, width: 40, height };
}

test('text and a taller link beside it lie on one line', () => {
	expect(lineCount([box(2, 15), box(0, 20.25), box(2.5, 15)])).toBe(1);
});

test('text on one line and the link on the next are two lines', () => {
	expect(lineCount([box(0.6, 15), box(16.25, 20.25), box(18.9, 15)])).toBe(2);
});

test('lines whose text is taller than the line, and overlaps the next, still count one each', () => {
	// 16.25-pixel lines of text whose boxes are 17.7 pixels tall.
	expect(lineCount([box(-0.7, 17.7), box(15.55, 17.7), box(31.8, 17.7)])).toBe(3);
	// The same, with the link on the last line.
	expect(lineCount([box(-0.7, 17.7), box(15.55, 17.7), box(32.5, 20.25), box(33.8, 17.7)])).toBe(3);
});

test('three lines of text are three, in any order, and empty boxes count for none', () => {
	const lines = [box(32.5, 15), box(0, 15), box(16.25, 15), { ...box(48, 15), width: 0 }];
	expect(lineCount(lines)).toBe(3);
	expect(lineCount([])).toBe(0);
});

/** A stand-in notice that needs `layout.noticeLines` lines while shown. */
function parts(layout: { noticeLines: number }) {
	const notice = { hidden: true };
	const noticeLines = () => (notice.hidden ? 0 : layout.noticeLines);
	return { notice, noticeLines };
}

test('a notice on one or two lines shows', () => {
	for (const noticeLines of [1, 2]) {
		const fit = parts({ noticeLines });
		fitBar(fit);
		expect(fit.notice.hidden, `${noticeLines} lines`).toBe(false);
	}
});

test('a notice that needs three lines is hidden', () => {
	const fit = parts({ noticeLines: 3 });
	fitBar(fit);
	expect(fit.notice.hidden).toBe(true);
});

test('a notice hidden before shows again when it fits', () => {
	const layout = { noticeLines: 3 };
	const fit = parts(layout);
	fitBar(fit);
	expect(fit.notice.hidden).toBe(true);

	layout.noticeLines = 2;
	fitBar(fit);
	expect(fit.notice.hidden).toBe(false);
});

test('bar.css sets no display on the notice, which would undo hidden', () => {
	const css = readFileSync(new URL('./bar.css', import.meta.url), 'utf8').replace(
		/\/\*[\s\S]*?\*\//g,
		''
	);
	const part = '.segl-bar__notice';
	// Rules for the notice itself, with or without an attribute: no part inside it.
	const itself = new RegExp(`^\\${part}(?![\\w-])[^\\s>+~]*$`);
	const rules = [...css.matchAll(/([^{}]*)\{([^{}]*)\}/g)].filter(([, selector]) =>
		selector!.split(',').some((one) => itself.test(one.trim()))
	);
	expect(rules, `the rules for ${part}`).not.toEqual([]);
	for (const [, selector, body] of rules) {
		expect(body, selector!.trim()).not.toMatch(/(^|[;{\s])display\s*:/);
	}
});
