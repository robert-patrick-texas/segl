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

import { expect, test, vi } from 'vitest';
import type { CanvasPeer } from '../collab/session.ts';
import { collaborators, UNNAMED, watchSelection } from './editor.ts';

// The editor's package cannot load here (docs/DEVELOPMENT.md). What is tested
// calls none of it.
vi.mock('@excalidraw/excalidraw', () => ({}));

const ALPHA: CanvasPeer = {
	connectionId: 'c1',
	displayName: 'Alpha1',
	cursor: null,
	selection: null
};

test('each peer’s selection is its selectedElementIds, as the editor holds a selection (T20)', () => {
	const shown = collaborators([
		{ ...ALPHA, selection: ['a', 'b'] },
		{ connectionId: 'c2', displayName: null, cursor: { x: 1, y: 2 }, selection: ['z'] }
	]);

	expect([...shown.entries()]).toEqual([
		[
			'c1',
			{ id: 'c1', socketId: 'c1', username: 'Alpha1', selectedElementIds: { a: true, b: true } }
		],
		[
			'c2',
			{
				id: 'c2',
				socketId: 'c2',
				username: UNNAMED,
				pointer: { x: 1, y: 2, tool: 'pointer' },
				selectedElementIds: { z: true }
			}
		]
	]);
});

test('a peer with nothing selected has no selectedElementIds, and no color either way', () => {
	const shown = collaborators([ALPHA]).get('c1' as never);

	expect(shown).toEqual({ id: 'c1', socketId: 'c1', username: 'Alpha1' });
	expect(shown).not.toHaveProperty('selectedElementIds');
	expect(shown).not.toHaveProperty('color');
});

test('the selection is reported when its set changes, and not otherwise (T20)', () => {
	const changed = watchSelection();

	// Nothing selected, as at the start: nothing changed.
	expect(changed({})).toBeNull();
	expect(changed({ a: true })).toEqual(['a']);
	expect(changed({ a: true })).toBeNull();
	expect(changed({ a: true, b: true })).toEqual(['a', 'b']);
	// The same set in another order is the same selection.
	expect(changed({ b: true, a: true })).toBeNull();
	expect(changed({ b: true, c: true })).toEqual(['b', 'c']);
	expect(changed({ c: true })).toEqual(['c']);
	expect(changed({})).toEqual([]);
	expect(changed({})).toBeNull();
});

test('each check keeps its own last set', () => {
	const first = watchSelection();
	const second = watchSelection();

	expect(first({ a: true })).toEqual(['a']);
	expect(second({ a: true })).toEqual(['a']);
});
