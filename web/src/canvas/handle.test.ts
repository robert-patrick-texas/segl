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

import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types';
import { afterEach, expect, test, vi } from 'vitest';
import { collaborators } from './editor.ts';
import { clearHandle, publishHandle } from './handle.ts';

// The editor's package cannot load here (docs/DEVELOPMENT.md). `peers()` calls none of it.
vi.mock('@excalidraw/excalidraw', () => ({}));

afterEach(() => {
	vi.unstubAllGlobals();
});

test('peers() names what the editor outlines for each peer, [] for none (T20)', () => {
	vi.stubGlobal('window', {});
	const held = collaborators([
		{ connectionId: 'c1', displayName: 'Alpha1', cursor: { x: 1, y: 2 }, selection: ['a', 'b'] },
		{ connectionId: 'c2', displayName: null, cursor: null, selection: null }
	]);
	const api = { getAppState: () => ({ collaborators: held }) };

	publishHandle(api as unknown as ExcalidrawImperativeAPI);

	expect(JSON.parse(window.SEGL_CANVAS!.peers())).toEqual([
		{
			id: 'c1',
			username: 'Alpha1',
			pointer: { x: 1, y: 2, tool: 'pointer' },
			selectedElementIds: ['a', 'b']
		},
		{ id: 'c2', username: 'Unnamed', pointer: null, selectedElementIds: [] }
	]);
	clearHandle();
	expect(window.SEGL_CANVAS).toBeUndefined();
});
