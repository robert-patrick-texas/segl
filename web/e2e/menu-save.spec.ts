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
 * The Save item of the editor's menu (S-011).
 *
 * The editor shows it once the drawing has a file: after a save through the
 * browser's save dialog. Playwright cannot drive that dialog, so the test
 * answers it with a real file, in the page's private file system.
 */
import { expect, type Page } from '@playwright/test';
import {
	drawRectangle,
	joinSlot,
	sceneDocument,
	SLOTS,
	switchSlot,
	test,
	type SceneDocument
} from './pages.ts';

const FILE = 'drawing.excalidraw';

/** Answer each save dialog with FILE. Return the names the dialogs offered. Call before `goto`. */
async function answerSaveDialogs(page: Page): Promise<string[]> {
	const offered: string[] = [];
	await page.exposeFunction('saveDialog', (name: string) => void offered.push(name));
	await page.addInitScript((file) => {
		const target = window as unknown as {
			saveDialog(name: string): Promise<void>;
			showSaveFilePicker(options: { suggestedName: string }): Promise<FileSystemFileHandle>;
		};
		target.showSaveFilePicker = async ({ suggestedName }) => {
			await target.saveDialog(suggestedName);
			const folder = await navigator.storage.getDirectory();
			return folder.getFileHandle(file, { create: true });
		};
	}, FILE);
	return offered;
}

/** What FILE holds. */
async function savedFile(page: Page): Promise<SceneDocument> {
	const text = await page.evaluate(async (file) => {
		const folder = await navigator.storage.getDirectory();
		return (await (await folder.getFileHandle(file)).getFile()).text();
	}, FILE);
	return JSON.parse(text) as SceneDocument;
}

test("the menu's Save item writes the drawing to its own file, and is not on another slot", async ({
	page
}) => {
	const offered = await answerSaveDialogs(page);
	const menu = page.getByTestId('main-menu-trigger');
	const exportItem = page.getByTestId('json-export-button');
	const save = page.getByTestId('save-button');
	await joinSlot(page, SLOTS.drawing);
	const first = await drawRectangle(page, -200, -100);

	// A drawing with no file yet has no Save item.
	await menu.click();
	await expect(exportItem).toBeVisible();
	await expect(save).toHaveCount(0);
	await exportItem.click();
	await page.getByRole('button', { name: 'Save to file' }).click();
	await expect(page.locator('.excalidraw .Modal')).toHaveCount(0);
	expect(offered).toEqual([`Workspace ${SLOTS.drawing}.excalidraw`]);

	const second = await drawRectangle(page, 200, -100);
	const before = (await savedFile(page)).elements.map((element) => element.id);
	expect(before).toContain(first);
	expect(before).not.toContain(second);
	await menu.click();
	await expect(save).toHaveText(/^Save to current file/);
	await save.click();

	// The same file now holds the drawing as it is, and no dialog asked again.
	await expect(page.locator('.excalidraw .Toast')).toHaveText(`Saved to "${FILE}"`);
	const written = await savedFile(page);
	expect([written.type, written.version, written.source]).toEqual(['excalidraw', 2, 'segl']);
	expect(written.elements).toEqual((await sceneDocument(page)).elements);
	expect(written.elements.map((element) => element.id)).toContain(second);
	expect(offered).toHaveLength(1);

	// Another slot is another drawing: it does not write to this one's file.
	await switchSlot(page, SLOTS.tools, `Workspace ${SLOTS.tools}`);
	await menu.click();
	await expect(exportItem).toBeVisible();
	await expect(save).toHaveCount(0);
});
