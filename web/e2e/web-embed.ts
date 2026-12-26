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

/** The editor's Web Embed tool in a browser test (T-033, T-034). */
import { expect, type Locator, type Page } from '@playwright/test';

/** Draw a box with the Web Embed tool. The editor then asks for the address. */
export async function drawEmbed(page: Page): Promise<Locator> {
	await page.locator('.App-toolbar__extra-tools-trigger').click();
	await page.getByRole('menuitem', { name: 'Web Embed' }).click();
	await page.mouse.move(400, 250);
	await page.mouse.down();
	await page.mouse.move(800, 600, { steps: 5 });
	await page.mouse.up();
	const address = page.locator('.excalidraw-hyperlinkContainer-input');
	await expect(address).toBeVisible();
	return address;
}

export async function enter(address: Locator, link: string): Promise<void> {
	await address.fill(link);
	await address.press('Enter');
}

/** Paste text on the canvas, as Ctrl+V does. */
export async function paste(page: Page, text: string): Promise<void> {
	await page.mouse.click(1000, 500);
	await page.evaluate((pasted) => {
		const clipboardData = new DataTransfer();
		clipboardData.setData('text/plain', pasted);
		document.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true }));
	}, text);
}
