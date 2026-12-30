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
 * Light or dark (S-026): one choice for the nine slots, the person's own, kept
 * in their browser. Both editors take it as they open, and tell the page when
 * the person picks another. segl's bar looks the same in both.
 */
import type { SlotStorage } from './slots.ts';

export type Theme = 'light' | 'dark';

export function isTheme(value: unknown): value is Theme {
	return value === 'light' || value === 'dark';
}

/** Return the stored theme, or `light`: a browser is light until a person picks. */
export function readTheme(storage: SlotStorage | null, key: string): Theme {
	try {
		const stored = storage?.getItem(key);
		return isTheme(stored) ? stored : 'light';
	} catch {
		return 'light';
	}
}

/** Remember the theme. A browser that refuses storage is light again after a reload. */
export function writeTheme(storage: SlotStorage | null, key: string, theme: Theme): void {
	try {
		storage?.setItem(key, theme);
	} catch {
		// Storage is full or blocked. The editor still changes.
	}
}
