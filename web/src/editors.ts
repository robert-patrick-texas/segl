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
 * The two editors, each in a chunk of its own that a browser loads once a
 * slot needs it.
 *
 * The slot's page asks for the chunk together with the slot's data, and shows
 * the slot when it has both. React's `lazy` would ask for it only after the
 * data. React also keeps a `Suspense` fallback up for at least 300 ms, so a
 * page whose files the browser already had stood still for that long.
 */
import type CanvasComponent from './canvas/Canvas.tsx';
import type DiagramPaneComponent from './diagram/DiagramPane.tsx';
import { isDiagramSlot } from './slots.ts';

/** The editors this page has loaded so far. */
export const editors: {
	Canvas?: typeof CanvasComponent;
	DiagramPane?: typeof DiagramPaneComponent;
} = {};

/** Load the editor of this slot, unless the page has it. */
export async function loadEditor(slot: number): Promise<void> {
	try {
		if (isDiagramSlot(slot)) {
			editors.DiagramPane ??= (await import('./diagram/DiagramPane.tsx')).default;
		} else {
			editors.Canvas ??= (await import('./canvas/Canvas.tsx')).default;
		}
	} catch (error) {
		// After an update, a page from before it names files that are gone. An
		// editor that came and then failed is a fault to report.
		console.error(error);
		throw new Error('its editor did not load. Reload the page.', { cause: error });
	}
}
