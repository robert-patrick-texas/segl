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

import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { statusLabel } from './status.ts';

describe('statusLabel', () => {
	test.each([
		['connecting', 'Connecting…'],
		['live', 'Live'],
		['saving', 'Saving…'],
		['saved', 'Saved'],
		['disconnected', 'Disconnected']
	] as const)('%s reads %s', (status, label) => {
		expect(statusLabel(status)).toBe(label);
	});
});

test('the room of the status in bar.css is sized for Live, Saving…, and Saved, and no other text', () => {
	// The hidden row of the status's room holds the texts its one width must fit.
	const css = readFileSync(new URL('./bar.css', import.meta.url), 'utf8');
	const sizer = /\.segl-bar__status-room::after\s*\{[^}]*?content:\s*'([^']*)'/.exec(css);
	expect(sizer, 'the content of .segl-bar__status-room::after').not.toBeNull();

	expect(sizer![1]!.split(/\\A ?/)).toEqual(
		(['live', 'saving', 'saved'] as const).map((status) => statusLabel(status))
	);
});
