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
 * What the version at the end of the segl bar shows, and the room the bar
 * leaves it (web/src/bar/fitVersion.ts): `segl v0.12.0`, `segl` alone, or
 * nothing.
 */
import { expect, type Page } from '@playwright/test';

export interface VersionPlace {
	/**
	 * `whole`: all of its text is seen. `segl`: only `segl` is, and the number
	 * takes no room. `hidden`: it has no box. `other`: none of these, or the
	 * page does not find the version at its own start.
	 */
	shows: 'whole' | 'segl' | 'hidden' | 'other';
	/** Its text, its tooltip, and its box's right edge. */
	text: string;
	title: string;
	right: number;
	/** The right edge of the bar's content. */
	end: number;
	/** From the end of the part before it to its start. */
	space: number;
	/** The bar's gap between parts. */
	gap: number;
	/**
	 * The room left after the part before it, on that part's row: what the
	 * notice has beyond its basis when it is on that row, and the space at the
	 * row's end. And what the whole version and `segl` need: the text and the gap.
	 */
	room: number;
	needsWhole: number;
	needsSegl: number;
	/** The bar's rows and height, with the version and with it set to `display: none`. */
	rows: number;
	rowsWithout: number;
	height: number;
	heightWithout: number;
}

export async function versionPlace(page: Page): Promise<VersionPlace> {
	return page.evaluate(() => {
		const bar = document.querySelector('header.segl-bar')!;
		const version = bar.querySelector('.segl-bar__version') as HTMLElement;
		const notice = bar.querySelector('.segl-bar__notice')!;
		// Parts on one row overlap in height, as the bar centers them on its line.
		const sameRow = (a: DOMRect, b: DOMRect) => a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;
		const rows = () => {
			const boxes = Array.from(bar.children)
				.map((part) => part.getBoundingClientRect())
				.filter((rect) => rect.width > 0 || rect.height > 0)
				.sort((a, b) => a.top - b.top);
			let count = 0;
			let bottom = -Infinity;
			for (const rect of boxes) {
				if (rect.top >= bottom - 0.5) {
					count += 1;
					bottom = rect.bottom;
				} else bottom = Math.max(bottom, rect.bottom);
			}
			return count;
		};
		// A text as the version sets it, measured apart from the bar.
		const widthOf = (text: string) => {
			const copy = document.createElement('span');
			copy.className = 'segl-bar__version';
			copy.textContent = text;
			copy.style.cssText = 'position: absolute; visibility: hidden';
			document.body.append(copy);
			const width = copy.getBoundingClientRect().width;
			copy.remove();
			return width;
		};
		const text = version.textContent ?? '';
		const wholeWidth = widthOf(text);
		const seglWidth = widthOf('segl');
		const own = version.getBoundingClientRect();
		const number = version.querySelector('.segl-bar__version-number')?.getBoundingClientRect();
		const numberSeen = number !== undefined && number.width > 1 && number.height > 1;
		// What the page finds where the text starts: the version, where it is painted.
		const x = Math.min(Math.max(own.left + 1, 0), window.innerWidth - 1);
		const y = Math.min(Math.max(own.top + own.height / 2, 0), window.innerHeight - 1);
		const found = document.elementFromPoint(x, y);
		const painted = found !== null && version.contains(found);
		let shows: 'whole' | 'segl' | 'hidden' | 'other' = 'other';
		if (version.getClientRects().length === 0) shows = 'hidden';
		else if (painted && numberSeen && Math.abs(own.width - wholeWidth) < 0.6) shows = 'whole';
		else if (painted && !numberSeen && Math.abs(own.width - seglWidth) < 0.6) shows = 'segl';
		const style = getComputedStyle(bar);
		const gap = parseFloat(style.columnGap);
		const content =
			bar.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
		const end = bar.getBoundingClientRect().right - parseFloat(style.paddingRight);
		const before = version.previousElementSibling!.getBoundingClientRect();
		// The notice's basis: 12rem, or the whole row in a narrow page.
		const basis = getComputedStyle(notice).flexBasis;
		const noticeBox = notice.getBoundingClientRect();
		const surplus = sameRow(noticeBox, before)
			? noticeBox.width -
				(basis.endsWith('%') ? (parseFloat(basis) / 100) * content : parseFloat(basis))
			: 0;
		const counted = rows();
		const height = bar.getBoundingClientRect().height;
		const display = version.style.display;
		version.style.display = 'none';
		const rowsWithout = rows();
		const heightWithout = bar.getBoundingClientRect().height;
		version.style.display = display;
		return {
			shows,
			text,
			title: version.title,
			right: own.right,
			end,
			space: own.left - before.right,
			gap,
			room: end - before.right + surplus,
			needsWhole: wholeWidth + gap,
			needsSegl: seglWidth + gap,
			rows: counted,
			rowsWithout,
			height,
			heightWithout
		};
	});
}

/**
 * The version shows the most of its text that fits its room: all of it,
 * `segl`, or nothing. It adds no row, and a hidden one adds no height. Its
 * tooltip is `segl version` when whole, and the whole text when cut. Which
 * step fits at a given width depends on the font, so a test at a fixed
 * width asks for this, not for one step.
 */
export function expectMostThatFits(place: VersionPlace, where: string): void {
	expect(place.rows, `the bar's rows at ${where}, with the version`).toBe(place.rowsWithout);
	expect(place.text, `the version's text at ${where}`).toMatch(/^segl v\d+\.\d+\.\d+$/);
	const most =
		place.room >= place.needsWhole ? 'whole' : place.room >= place.needsSegl ? 'segl' : 'hidden';
	// Within half a pixel of the room either way, the bar may round to either.
	const near = [place.needsWhole, place.needsSegl].some(
		(need) => Math.abs(place.room - need) < 0.5
	);
	if (!near) {
		expect(place.shows, `what the version shows at ${where}: ${JSON.stringify(place)}`).toBe(most);
	}
	expect(place.shows, `the version at ${where}: ${JSON.stringify(place)}`).not.toBe('other');
	if (place.shows === 'hidden') {
		expect(place.height, `the bar's height at ${where}, with the version hidden`).toBeCloseTo(
			place.heightWithout,
			2
		);
	} else {
		expect(place.title, `the version's tooltip at ${where}`).toBe(
			place.shows === 'whole' ? 'segl version' : place.text
		);
	}
}
