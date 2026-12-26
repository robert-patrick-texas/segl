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

import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { WEB_ROOT, describePackage, type BundledPackage } from './bundled-packages.ts';
import {
	COMPILED_IN,
	KEPT,
	KEPT_PACKAGES,
	collectFonts,
	collectPackages,
	folderName,
	keptFor,
	legalFiles,
	readBundled,
	withInside
} from './collect-licenses.ts';
import { EDITOR_FONTS } from './editor-fonts.ts';

let root = '';

beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), 'segl-licenses-'));
});

afterEach(() => {
	rmSync(root, { recursive: true, force: true });
});

function write(path: string, text = 'text'): void {
	const file = join(root, path);
	mkdirSync(join(file, '..'), { recursive: true });
	writeFileSync(file, text);
}

function bundled(name: string, version: string, license = 'MIT'): BundledPackage {
	return { name, version, license, folder: `node_modules/${name}` };
}

/** One file for each kept text, so that none is "for no package". */
function keptPackages(): string {
	for (const [, file] of KEPT_PACKAGES) write(`kept/${file}`, `kept ${file}`);
	return join(root, 'kept');
}

/** A package for each kept text, with no license file of its own. */
function usersOfKept(): BundledPackage[] {
	return KEPT_PACKAGES.map(([key]) => {
		const name = key.endsWith('/') ? `${key}thing` : key;
		write(`node_modules/${name}/index.js`);
		return bundled(name, '1.0.0');
	});
}

test.each([
	'LICENSE',
	'license',
	'LICENSE.md',
	'license.txt',
	'LICENCE',
	'LICENSE-MIT',
	'LICENSE-MPL',
	'COPYING',
	'NOTICE',
	'NOTICE.txt'
])('%s is a license or notice file', (name) => {
	write(`pkg/${name}`);

	expect(legalFiles(join(root, 'pkg'))).toEqual([name]);
});

test.each([
	'license-update.mjs',
	'license.js',
	'LICENSE.json',
	'licenses.md',
	'README.md',
	'package.json',
	'unlicense'
])('%s is not', (name) => {
	write(`pkg/${name}`);

	expect(legalFiles(join(root, 'pkg'))).toEqual([]);
});

test.each([
	['@radix-ui/react-slot', 'radix-ui.txt'],
	['@radix-ui/primitive', 'radix-ui.txt']
])('%s has the kept text %s', (name, file) => {
	expect(keptFor(name)).toBe(file);
});

test.each(['react', '@excalidraw/excalidraw', '@radix-ui-extra/thing', 'radix-ui', '@radix-ui'])(
	'%s has no kept text',
	(name) => {
		expect(keptFor(name)).toBeNull();
	}
);

test('every kept package text exists in licenses/packages', () => {
	for (const [, file] of KEPT_PACKAGES) {
		expect(readFileSync(join(KEPT, 'packages', file), 'utf8')).toMatch(/copyright/i);
	}
	expect(readdirSync(join(KEPT, 'packages')).sort()).toEqual(
		KEPT_PACKAGES.map(([, file]) => file).sort()
	);
});

test('a folder is named after the package and its version', () => {
	expect(folderName(bundled('react', '19.3.1'))).toBe('react@19.3.1');
	expect(folderName(bundled('@radix-ui/react-slot', '1.0.1'))).toBe('@radix-ui__react-slot@1.0.1');
});

test("each package's license and notice files are copied, and the list is written", () => {
	write('node_modules/alpha/LICENSE', 'alpha license');
	write('node_modules/alpha/NOTICE', 'alpha notice');
	write('node_modules/alpha/index.js');
	write('node_modules/@scope/beta/license.md', 'beta license');
	const target = join(root, 'out');

	const result = collectPackages(
		[bundled('alpha', '1.0.0'), bundled('@scope/beta', '2.0.0', ''), ...usersOfKept()],
		target,
		root,
		keptPackages()
	);

	expect(result.problems).toEqual([]);
	expect(result.count).toBe(2 + KEPT_PACKAGES.length);
	expect(readdirSync(join(target, 'alpha@1.0.0')).sort()).toEqual(['LICENSE', 'NOTICE']);
	expect(readFileSync(join(target, 'alpha@1.0.0', 'LICENSE'), 'utf8')).toBe('alpha license');
	expect(readdirSync(join(target, '@scope__beta@2.0.0'))).toEqual(['license.md']);
	const list = readFileSync(join(target, 'PACKAGES.txt'), 'utf8').split('\n');
	expect(list).toContain('alpha 1.0.0 MIT');
	// A package.json that names no license: the folder has the text.
	expect(list).toContain('@scope/beta 2.0.0 (see its folder)');
});

test('a package with no license file gets the kept text', () => {
	const target = join(root, 'out');

	const result = collectPackages(usersOfKept(), target, root, keptPackages());

	expect(result.problems).toEqual([]);
	expect(readFileSync(join(target, '@radix-ui__thing@1.0.0', 'LICENSE'), 'utf8')).toBe(
		'kept radix-ui.txt'
	);
});

test("a package's own license file is used before the kept text", () => {
	const packages = usersOfKept();
	write('node_modules/@radix-ui/thing/LICENSE', 'its own');
	const target = join(root, 'out');

	const result = collectPackages(packages, target, root, keptPackages());

	expect(readFileSync(join(target, '@radix-ui__thing@1.0.0', 'LICENSE'), 'utf8')).toBe('its own');
	// The kept text is then for nothing, and the build says so.
	expect(result.problems).toEqual([
		'licenses/packages/radix-ui.txt (@radix-ui/) is for no package'
	]);
});

test('a package with no license file and no kept text is a problem', () => {
	write('node_modules/bare/index.js');
	const target = join(root, 'out');

	const result = collectPackages(
		[bundled('bare', '0.1.0'), ...usersOfKept()],
		target,
		root,
		keptPackages()
	);

	expect(result.problems).toEqual(['bare 0.1.0 has no license text']);
	expect(readFileSync(join(target, 'PACKAGES.txt'), 'utf8')).not.toContain('bare');
});

test('a kept text whose file is gone is a problem for its package', () => {
	const kept = keptPackages();
	rmSync(join(kept, 'radix-ui.txt'));

	const result = collectPackages(usersOfKept(), join(root, 'out'), root, kept);

	expect(result.problems).toEqual([
		'@radix-ui/thing 1.0.0 has no license text',
		'licenses/packages/radix-ui.txt (@radix-ui/) is for no package'
	]);
});

test('what an earlier run left in the target is removed', () => {
	write('out/gone@1.0.0/LICENSE');

	collectPackages(usersOfKept(), join(root, 'out'), root, keptPackages());

	expect(existsSync(join(root, 'out', 'gone@1.0.0'))).toBe(false);
});

test("the packages inside another package's own files are listed", () => {
	const install = (folder: string, name: string, version: string) =>
		write(`${folder}/${name}/package.json`, JSON.stringify({ name, version, license: 'MIT' }));
	const map = (...sources: string[]) => JSON.stringify({ sources });
	const pnpm = '../../../../node_modules/.pnpm';
	write(
		'node_modules/@outer/one/dist/dev/index.js.map',
		map(
			'../../src/index.ts',
			`${pnpm}/@in+scoped@6.0.2/node_modules/@in/scoped/dist/index.js`,
			`${pnpm}/plain@3.3.8/node_modules/plain/a.js`,
			`${pnpm}/plain@3.3.8/node_modules/plain/b.js`,
			`${pnpm}/listed@4.1.1/node_modules/listed/index.js`
		)
	);
	write(
		'node_modules/@outer/one/dist/dev/chunk/x.js.map',
		map(`${pnpm}/peers@1.0.0_react@19.0.0/node_modules/peers/index.js`)
	);
	install('node_modules', '@in/scoped', '6.0.2');
	// An override installed a newer one. The code inside is the older.
	install('node_modules', 'plain', '6.0.2');
	install('node_modules', 'listed', '4.1.1');
	install('node_modules', 'peers', '2.0.0');
	install('node_modules/@outer/one/node_modules', 'peers', '1.0.0');
	const one = bundled('@outer/one', '1.0.0');
	// The build's own entry stays, with the folder it names.
	const listed = { ...bundled('listed', '4.1.1'), folder: 'node_modules/two/node_modules/listed' };
	// A package with no `dist/dev` has nothing to add.
	write('node_modules/two/index.js');
	const two = bundled('two', '2.0.0');

	expect(withInside([one, listed, two], root)).toEqual([
		bundled('@in/scoped', '6.0.2'),
		one,
		listed,
		{ ...bundled('peers', '1.0.0'), folder: 'node_modules/@outer/one/node_modules/peers' },
		bundled('plain', '3.3.8'),
		two
	]);
});

test("the pinned editor's packages say what is inside them", () => {
	const common = describePackage(join(WEB_ROOT, 'node_modules', '@excalidraw', 'common'));

	// When this fails, look at how the new build names them, or if it has any.
	expect(withInside([common]).map(({ name }) => name)).toEqual(
		expect.arrayContaining(['@excalidraw/common', 'nanoid', 'tinycolor2'])
	);
});

test("each project in Excalidraw's font code has its text, and no text is for nothing", () => {
	const dev = join(WEB_ROOT, 'node_modules', '@excalidraw', 'excalidraw', 'dist', 'dev');
	const notices = new Set<string>();
	const versions: string[] = [];
	for (const file of readdirSync(dev).filter((name) => name.endsWith('.map'))) {
		const map = JSON.parse(readFileSync(join(dev, file), 'utf8')) as {
			sources: string[];
			sourcesContent: string[];
		};
		map.sources.forEach((source, i) => {
			if (!source.startsWith('../../subset/')) return;
			const text = map.sourcesContent[i]!;
			for (const [line] of text.matchAll(/^Copyright .*$/gm)) notices.add(line);
			for (const [, version] of text.matchAll(/^\* @version (.*)$/gm)) versions.push(version!);
		});
	}
	const kept = COMPILED_IN.map(
		({ folder }) =>
			readFileSync(join(WEB_ROOT, folder, 'LICENSE'), 'utf8').match(/^Copyright .*$/m)?.[0]
	);

	// When this fails, read what the new build's font code says, and correct COMPILED_IN.
	expect([...notices].sort()).toEqual([...kept].sort());
	// The WebAssembly names its version. The file of subset-font names a commit.
	expect(versions.sort()).toEqual(
		COMPILED_IN.slice(1)
			.map(({ version }) => version)
			.sort()
	);
	expect(readdirSync(join(KEPT, 'compiled')).sort()).toEqual(
		COMPILED_IN.map(({ name }) => name).sort()
	);
	const target = join(root, 'out');
	collectPackages(COMPILED_IN, target);
	expect(readdirSync(join(target, 'harfbuzzjs@0.3.6')).sort()).toEqual([
		'COPYING-harfbuzz',
		'COPYING-musl',
		'LICENSE',
		'LICENSE-emscripten'
	]);
	expect(readdirSync(join(target, 'fonteditor-core@2.4.0')).sort()).toEqual([
		'COPYING-musl',
		'LICENSE',
		'LICENSE-brotli',
		'LICENSE-emscripten',
		'LICENSE-libcxx',
		'LICENSE-libcxxabi',
		'LICENSE-woff2',
		'LICENSE-woff2wasm'
	]);
});

test("each font family's kept texts are copied", () => {
	write('fonts/Alpha/Alpha-Regular.woff2');
	write('fonts/Beta/Beta-Regular.woff2');
	write('fonts/README.txt');
	write('kept/Alpha/OFL.txt', 'alpha ofl');
	write('kept/Beta/License.txt', 'beta agreement');
	write('kept/Beta/COPYING', 'beta gpl');
	write('out/Old/OFL.txt');
	const target = join(root, 'out');

	const result = collectFonts(target, join(root, 'fonts'), join(root, 'kept'));

	expect(result).toEqual({ count: 2, problems: [] });
	expect(readdirSync(target).sort()).toEqual(['Alpha', 'Beta']);
	expect(readFileSync(join(target, 'Alpha', 'OFL.txt'), 'utf8')).toBe('alpha ofl');
	expect(readdirSync(join(target, 'Beta')).sort()).toEqual(['COPYING', 'License.txt']);
});

test('a font with no kept text, or an empty folder, is a problem', () => {
	write('fonts/Alpha/Alpha-Regular.woff2');
	write('fonts/Beta/Beta-Regular.woff2');
	mkdirSync(join(root, 'kept', 'Beta'), { recursive: true });

	const result = collectFonts(join(root, 'out'), join(root, 'fonts'), join(root, 'kept'));

	expect(result.problems).toEqual([
		'the font Alpha has no license text in licenses/fonts/Alpha/',
		'the font Beta has no license text in licenses/fonts/Beta/'
	]);
});

test('a kept text for a font the editor does not ship is a problem', () => {
	write('fonts/Alpha/Alpha-Regular.woff2');
	write('kept/Alpha/OFL.txt');
	write('kept/Gone/OFL.txt');

	const result = collectFonts(join(root, 'out'), join(root, 'fonts'), join(root, 'kept'));

	expect(result).toEqual({
		count: 1,
		problems: ['licenses/fonts/Gone/ is for no font the editor ships']
	});
});

test('every font the pinned editor ships has a kept text', () => {
	const result = collectFonts(join(root, 'out'));

	expect(result.problems).toEqual([]);
	expect(result.count).toBe(readdirSync(EDITOR_FONTS).length);
	// The license of the Liberation Sans segl ships, version 2.1.5, and no other.
	expect(readdirSync(join(root, 'out', 'Liberation'))).toEqual(['OFL.txt']);
	expect(readFileSync(join(root, 'out', 'Liberation', 'OFL.txt'), 'utf8')).toContain(
		'SIL OPEN FONT LICENSE Version 1.1'
	);
});

test('the list is read from the file the build wrote', () => {
	write('list.json', JSON.stringify([bundled('alpha', '1.0.0')]));

	expect(readBundled(join(root, 'list.json'))).toEqual([bundled('alpha', '1.0.0')]);
	expect(() => readBundled(join(root, 'none.json'))).toThrow('run `npm run build` first');
});
