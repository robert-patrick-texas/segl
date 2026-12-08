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
 * The rules of the segl bar's layout, read from the page
 * (web/src/bar/fitBar.ts). The bar has no brand, and no part of it reads a
 * version: About alone names it. The menu button comes right after the name,
 * on its row, and is no larger than a slot button. Its icon is three lines.
 * It covers no part of the name. The notice takes one or two lines, or is
 * hidden where it needs three. A locked or refused notice shows its Enter
 * access code link. How many lines the notice takes depends on the font, so a
 * test asks for the rules, not for one outcome. Only slot.spec.ts reads the
 * version from the tree: a release changes it, and then runs only that
 * browser test.
 */
import { expect, type Page } from '@playwright/test';

/** Wait two frames: the page has handled a resize or a change by then. */
export async function twoFrames(page: Page): Promise<void> {
	await page.evaluate(
		() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
	);
}

export interface BarLayout {
	/** The class of the bar's first part, and whether any part reads `segl` alone. */
	firstPart: string;
	seglPart: boolean;
	/** The text of each part shown that reads a version, About aside. */
	versionParts: string[];
	notice: {
		shown: boolean;
		lines: number;
		/** The lines it takes when shown. */
		needs: number;
		/** Where this browser stands with the gate, and whether the Enter access code link shows. */
		editing: string;
		link: boolean;
	};
	menu: {
		/** The part before the menu is the name: its button, or its field. */
		afterName: boolean;
		onNameRow: boolean;
		width: number;
		height: number;
		/** What its icon draws: each shown shape, a path by its `d`, any other by its tag. */
		icon: string[];
		/** The parts of the name's part that lie under it. */
		covers: string[];
	};
	slot: { width: number; height: number };
	/** The page is wider than the window. */
	sideways: boolean;
}

/** Read the bar as the page laid it out, and what its notice would need. */
export async function barLayout(page: Page): Promise<BarLayout> {
	return page.evaluate(() => {
		const bar = document.querySelector('header.segl-bar') as HTMLElement;
		const notice = bar.querySelector('.segl-bar__notice') as HTMLElement;
		// Null where the bar has none, so that a bar without one fails an assertion.
		const menu = bar.querySelector('.segl-bar__menu-button');
		const name = bar.querySelector('.segl-bar__name, .segl-bar__name-form') as HTMLElement;
		const slot = bar.querySelector('.segl-bar__slot') as HTMLElement;
		const shown = (part: Element) => part.getClientRects().length > 0;
		const sameRow = (a: DOMRect, b: DOMRect) => a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;
		const overlap = (a: DOMRect, b: DOMRect) =>
			sameRow(a, b) && a.left < b.right - 0.5 && b.left < a.right - 0.5;
		// Text and the link lie on lines. A box whose middle is below the line
		// before starts the next: a line's text can be taller than the line.
		const lines = (part: Element) => {
			const range = document.createRange();
			range.selectNodeContents(part);
			const middle = (box: DOMRect) => (box.top + box.bottom) / 2;
			const boxes = Array.from(range.getClientRects())
				.filter((box) => box.width > 0 && box.height > 0)
				.sort((a, b) => middle(a) - middle(b));
			let count = 0;
			let bottom = -Infinity;
			for (const box of boxes) {
				if (middle(box) > bottom) {
					count += 1;
					bottom = box.bottom;
				} else bottom = Math.max(bottom, box.bottom);
			}
			return count;
		};
		// The page's own state, put back after the look. `hidden` is an
		// attribute, which the bar's fitting does not watch.
		const now = { shown: shown(notice), lines: lines(notice) };
		const noticeHidden = notice.hidden;
		notice.hidden = false;
		const needs = lines(notice);
		notice.hidden = noticeHidden;
		const icon = Array.from(menu?.querySelectorAll('svg *') ?? [])
			.filter(shown)
			.map((shape) => shape.getAttribute('d') ?? shape.tagName);
		const menuBox = menu?.getBoundingClientRect() ?? new DOMRect();
		const covers = Array.from(bar.querySelectorAll('.segl-bar__you :is(span, button, input)'))
			.filter(
				(part) => part !== menu && shown(part) && overlap(part.getBoundingClientRect(), menuBox)
			)
			.map((part) => part.className || part.tagName.toLowerCase());
		const slotBox = slot.getBoundingClientRect();
		return {
			firstPart: bar.firstElementChild?.classList[0] ?? '',
			seglPart: Array.from(bar.querySelectorAll('*')).some(
				(part) => part.childElementCount === 0 && part.textContent?.trim() === 'segl'
			),
			versionParts: Array.from(bar.querySelectorAll('*'))
				.filter((part) => part.childElementCount === 0 && shown(part))
				.filter((part) => !part.closest('.segl-bar__about'))
				.map((part) => part.textContent ?? '')
				.filter((text) => /\d+\.\d+\.\d+/.test(text)),
			notice: {
				shown: now.shown,
				lines: now.lines,
				needs,
				editing: notice.dataset['editing'] ?? '',
				link: Array.from(notice.querySelectorAll('.segl-bar__access')).some(shown)
			},
			menu: {
				afterName: menu?.parentElement?.previousElementSibling === name,
				onNameRow: menu !== null && sameRow(menuBox, name.getBoundingClientRect()),
				width: menuBox.width,
				height: menuBox.height,
				icon,
				covers
			},
			slot: { width: slotBox.width, height: slotBox.height },
			sideways: document.documentElement.scrollWidth > window.innerWidth
		} satisfies BarLayout;
	});
}

/** The bar keeps every rule at `where`. */
export function expectBarRules(layout: BarLayout, where: string): void {
	const seen = `${where}: ${JSON.stringify(layout)}`;
	expect(layout.firstPart, `the bar's first part at ${where}`).toBe('segl-bar__slots');
	expect(layout.seglPart, `a part that reads segl at ${where}`).toBe(false);
	expect(layout.versionParts, `the parts that read a version at ${where}`).toEqual([]);
	expect(layout.sideways, `a sideways scroll at ${where}`).toBe(false);

	// The menu stays with the name, and is no larger than a slot button.
	expect(layout.menu.afterName, `the menu right after the name at ${seen}`).toBe(true);
	expect(layout.menu.onNameRow, `the menu on the name's row at ${seen}`).toBe(true);
	expect(layout.menu.width, `the menu's width at ${where}`).toBeLessThanOrEqual(
		layout.slot.width + 0.5
	);
	expect(layout.menu.height, `the menu's height at ${where}`).toBeLessThanOrEqual(
		layout.slot.height + 0.5
	);
	// Three lines: one path of three level strokes, and nothing else drawn.
	expect(layout.menu.icon, `the menu's icon at ${where}`).toEqual([
		expect.stringMatching(/^(M[\d.]+ [\d.]+h[\d.]+){3}$/)
	]);
	expect(layout.menu.covers, `what the menu covers at ${seen}`).toEqual([]);

	// The notice: one or two lines, or hidden because it needs three.
	if (layout.notice.shown) {
		expect(layout.notice.lines, `the notice's lines at ${seen}`).toBeGreaterThanOrEqual(1);
		expect(layout.notice.lines, `the notice's lines at ${seen}`).toBeLessThanOrEqual(2);
	} else {
		expect(layout.notice.needs, `the lines the hidden notice needs at ${seen}`).toBeGreaterThan(2);
	}
	// The link to the access page shows with a locked or refused notice, and only then.
	const offersAccess = ['locked', 'refused'].includes(layout.notice.editing);
	expect(layout.notice.link, `the Enter access code link at ${seen}`).toBe(
		layout.notice.shown && offersAccess
	);
}
