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
 * The version at the end of the segl bar ends the bar's last row, or it is
 * hidden: it never takes a row of its own. It reads `segl v0.12.0` where that
 * fits, `segl` alone where only that fits, and nothing where neither does.
 * CSS cannot drop a part that wraps, so this tries each in turn, sees where
 * the bar puts the version, and keeps the first that stays on the row of the
 * part before it. A hidden version gives its room back to the notice. Cut to
 * `segl`, its tooltip gives the whole text, and a screen reader still reads
 * it. This runs before the browser paints, when the window's width or a part
 * of the bar changes.
 */
import { useLayoutEffect, type RefObject } from 'react';

/** The version's tooltip while it shows whole. */
export const VERSION_TITLE = 'segl version';

/** What the version shows: all of `segl v0.12.0`, `segl` alone, or nothing. */
export type VersionFit = 'whole' | 'short' | 'hidden';

/** The version, as `fitVersion` uses it: an element of the bar, or a stand-in in a test. */
export type VersionPart = Pick<
	HTMLElement,
	| 'hidden'
	| 'dataset'
	| 'title'
	| 'textContent'
	| 'previousElementSibling'
	| 'getBoundingClientRect'
>;

/** Show as much of the version as stays on the row of the part before it. */
export function fitVersion(version: VersionPart): VersionFit {
	for (const fit of ['whole', 'short'] as const) {
		version.hidden = false;
		version.dataset['fit'] = fit;
		version.title = fit === 'whole' ? VERSION_TITLE : (version.textContent ?? '');
		if (!wrapped(version)) return fit;
	}
	version.hidden = true;
	version.dataset['fit'] = 'hidden';
	return 'hidden';
}

/** The bar put the version on a row of its own: below the part before it. */
function wrapped(version: VersionPart): boolean {
	const before = version.previousElementSibling?.getBoundingClientRect();
	return before !== undefined && version.getBoundingClientRect().top >= before.bottom;
}

export function useFitVersion(version: RefObject<HTMLElement | null>): void {
	useLayoutEffect(() => {
		const element = version.current;
		const bar = element?.parentElement;
		if (!element || !bar) return;
		const fit = () => fitVersion(element);
		fit();
		// A part's text, or a part swapped for a field. Not attributes: `fit` sets them.
		const parts = new MutationObserver(fit);
		parts.observe(bar, { childList: true, characterData: true, subtree: true });
		window.addEventListener('resize', fit);
		return () => {
			parts.disconnect();
			window.removeEventListener('resize', fit);
		};
	}, [version]);
}
