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
import { expect, test } from 'vitest';
import type { SlotStorage } from './slots.ts';
import { isTheme, readTheme, writeTheme } from './theme.ts';

const KEY = 'segl:/board/:theme';

function memory(): SlotStorage {
	const kept = new Map<string, string>();
	return {
		getItem: (key) => kept.get(key) ?? null,
		setItem: (key, value) => void kept.set(key, value)
	};
}

const refuses: SlotStorage = {
	getItem: () => {
		throw new Error('blocked');
	},
	setItem: () => {
		throw new Error('blocked');
	}
};

test('a browser is light until a person picks', () => {
	expect(readTheme(memory(), KEY)).toBe('light');
	expect(readTheme(null, KEY)).toBe('light');
	expect(readTheme(refuses, KEY)).toBe('light');
	const storage = memory();
	storage.setItem(KEY, 'midnight');
	expect(readTheme(storage, KEY)).toBe('light');
});

test.each(['light', 'dark'] as const)('%s is read back as it was written', (theme) => {
	const storage = memory();
	writeTheme(storage, KEY, theme);
	expect(readTheme(storage, KEY)).toBe(theme);
});

test('only the two words are a theme', () => {
	expect(['light', 'dark'].every(isTheme)).toBe(true);
	expect([null, undefined, '', 'DARK', 'auto', 'system', true, 1].some(isTheme)).toBe(false);
});

test('a browser that refuses storage is no error', () => {
	expect(() => writeTheme(refuses, KEY, 'dark')).not.toThrow();
	expect(() => writeTheme(null, KEY, 'dark')).not.toThrow();
});
