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
 * The notice in the segl bar keeps to one or two lines, and is hidden where
 * it would need three. CSS cannot hide a part by the lines it takes, so this
 * measures. It runs before the browser paints, when the window's width or a
 * part of the bar changes.
 */
import { useLayoutEffect, type RefObject } from 'react';

/** The most lines the notice may take. */
export const NOTICE_LINES = 2;

/** A box on the page, as `getClientRects` gives it. */
export type Box = Pick<DOMRect, 'top' | 'bottom' | 'width' | 'height'>;

/**
 * Count the lines that boxes of text and inline parts lie on. A box starts a
 * new line when its middle is below every box of the line before it. Not its
 * top: in some fonts a line's text is taller than the line, and overlaps the
 * next.
 */
export function lineCount(boxes: readonly Box[]): number {
	const middle = (box: Box) => (box.top + box.bottom) / 2;
	const sorted = boxes
		.filter((box) => box.width > 0 && box.height > 0)
		.sort((a, b) => middle(a) - middle(b));
	let count = 0;
	let bottom = -Infinity;
	for (const box of sorted) {
		if (middle(box) > bottom) {
			count += 1;
			bottom = box.bottom;
		} else {
			bottom = Math.max(bottom, box.bottom);
		}
	}
	return count;
}

/** The lines an element's content takes now: 0 when it is hidden. */
export function linesOf(element: Element): number {
	const range = element.ownerDocument.createRange();
	range.selectNodeContents(element);
	return lineCount(Array.from(range.getClientRects()));
}

/** The parts `fitBar` uses: the notice, or a stand-in in a test. */
export interface BarParts {
	notice: Pick<HTMLElement, 'hidden'>;
	/** The lines the notice takes now: 0 while it is hidden. */
	noticeLines: () => number;
}

/** Hide the notice where it needs more than two lines. */
export function fitBar({ notice, noticeLines }: BarParts): void {
	notice.hidden = false;
	if (noticeLines() > NOTICE_LINES) notice.hidden = true;
}

/** Fit the notice in its bar now, and again whenever the bar changes. */
export function useFitBar(notice: RefObject<HTMLElement | null>): void {
	useLayoutEffect(() => {
		const noticePart = notice.current;
		const bar = noticePart?.parentElement;
		if (!noticePart || !bar) return;
		const fit = () => fitBar({ notice: noticePart, noticeLines: () => linesOf(noticePart) });
		fit();
		// A part's text, or a part swapped for a field. Not attributes: `fit` sets them.
		const parts = new MutationObserver(fit);
		parts.observe(bar, { childList: true, characterData: true, subtree: true });
		window.addEventListener('resize', fit);
		return () => {
			parts.disconnect();
			window.removeEventListener('resize', fit);
		};
	}, [notice]);
}
