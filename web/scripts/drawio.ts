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
 * drawio's editor, for Diagram mode (D2-039).
 *
 * drawio's repository holds the built editor, as static files, in
 * `src/main/webapp`. The build fetches the source archive of the pinned
 * release's tag from GitHub, checks that folder by the hash in versions.toml,
 * and unpacks its web files, unmodified, into the build as `drawio/`.
 * `WEB-INF/` and `META-INF/` stay out: segl runs none of drawio's server.
 * Git holds none of it. The unpacked files are kept in a cache folder,
 * `~/.cache/segl/drawio` unless `SEGL_DRAWIO_CACHE` names another, so a
 * second build fetches nothing.
 *
 * The hash is git's own of the folder, its tree hash. It covers the files,
 * their names, and nothing else. The archive's own hash would not do: GitHub
 * makes the archive on request, and may compress it another way one day.
 *
 * Two files are segl's own: drawio's settings files, `js/PreConfig.js` and
 * `js/PostConfig.js`, which a site may replace. The build lays `web/drawio/`
 * over the copy. No other file of drawio's changes.
 */
import { createHash } from 'node:crypto';
import {
	cpSync,
	createReadStream,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	renameSync,
	rmSync,
	statSync,
	writeFileSync
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateRawSync } from 'node:zlib';
import type { Plugin } from 'vite';

/** drawio's release, as versions.toml pins it. */
export interface DrawioPin {
	version: string;
	/** git's hash of `src/main/webapp` at the release's tag, in hex. */
	tree: string;
}

/** The files segl lays over drawio's: its two settings files. */
export const SETTINGS_FILES = ['js/PreConfig.js', 'js/PostConfig.js'] as const;

/** segl's own settings files, at the paths they replace. */
export const SEGL_SETTINGS = fileURLToPath(new URL('../drawio', import.meta.url));

const VERSIONS = new URL('../../versions.toml', import.meta.url);

/** Return the `[drawio]` table of versions.toml's text. */
export function drawioPin(toml: string): DrawioPin {
	const found: Record<string, string> = {};
	let table = '';
	for (const raw of toml.split('\n')) {
		const line = raw.trim();
		const header = /^\[([^\]]+)\]$/.exec(line);
		if (header) {
			table = header[1]!.trim();
			continue;
		}
		const entry = table === 'drawio' ? /^(\w+)\s*=\s*"([^"]+)"\s*(?:#.*)?$/.exec(line) : null;
		if (entry) found[entry[1]!] = entry[2]!;
	}
	const { version, tree } = found;
	if (version === undefined || !/^\d+\.\d+\.\d+$/.test(version)) {
		throw new Error('versions.toml has no drawio version, such as version = "32.7.7"');
	}
	if (tree === undefined || !/^[0-9a-f]{40}$/.test(tree)) {
		throw new Error('versions.toml has no hash of drawio\'s web files, as tree = "<40 hex>"');
	}
	return { version, tree };
}

/** Return where GitHub serves the source archive of a release's tag. */
export function archiveUrl(version: string): string {
	return `https://github.com/jgraph/drawio/archive/refs/tags/v${version}.zip`;
}

/** Return the cache folder: `SEGL_DRAWIO_CACHE`, or `~/.cache/segl/drawio`. */
export function cacheFolder(env: NodeJS.ProcessEnv = process.env): string {
	return resolve(env['SEGL_DRAWIO_CACHE'] || join(homedir(), '.cache', 'segl', 'drawio'));
}

/** One file of a zip archive, as its central directory names it. */
export interface ZipEntry {
	name: string;
	method: number;
	compressedSize: number;
	size: number;
	/** Where its local header starts. */
	offset: number;
}

/** Return the files a zip archive holds, folders left out. */
export function zipEntries(zip: Buffer): ZipEntry[] {
	// The end record is the last 22 bytes, unless a comment follows it.
	let end = -1;
	for (let at = zip.length - 22; at >= Math.max(0, zip.length - 22 - 0xffff); at -= 1) {
		if (zip.readUInt32LE(at) === 0x06054b50) {
			end = at;
			break;
		}
	}
	if (end < 0) throw new Error('not a zip archive: it has no end record');
	const count = zip.readUInt16LE(end + 10);
	let at = zip.readUInt32LE(end + 16);
	const entries: ZipEntry[] = [];
	for (let index = 0; index < count; index += 1) {
		if (zip.readUInt32LE(at) !== 0x02014b50) throw new Error('a zip entry has no central header');
		const nameLength = zip.readUInt16LE(at + 28);
		const extraLength = zip.readUInt16LE(at + 30);
		const commentLength = zip.readUInt16LE(at + 32);
		const name = zip.toString('utf8', at + 46, at + 46 + nameLength);
		const entry = {
			name,
			method: zip.readUInt16LE(at + 10),
			compressedSize: zip.readUInt32LE(at + 20),
			size: zip.readUInt32LE(at + 24),
			offset: zip.readUInt32LE(at + 42)
		};
		if (!name.endsWith('/')) entries.push(entry);
		at += 46 + nameLength + extraLength + commentLength;
	}
	return entries;
}

/** Return the bytes of one entry. */
export function entryBytes(zip: Buffer, entry: ZipEntry): Buffer {
	const at = entry.offset;
	if (zip.readUInt32LE(at) !== 0x04034b50) throw new Error(`${entry.name}: no local header`);
	const start = at + 30 + zip.readUInt16LE(at + 26) + zip.readUInt16LE(at + 28);
	const stored = zip.subarray(start, start + entry.compressedSize);
	let bytes: Buffer;
	if (entry.method === 0) bytes = Buffer.from(stored);
	else if (entry.method === 8) bytes = inflateRawSync(stored);
	else throw new Error(`${entry.name}: compression method ${entry.method} is not read here`);
	if (bytes.length !== entry.size) throw new Error(`${entry.name}: unpacked to the wrong size`);
	return bytes;
}

/** The folder of drawio's repository that holds the built editor. */
const WEB_FOLDER = 'src/main/webapp/';

/** Return the files of `src/main/webapp` in a source archive, each by its path in that folder. */
export function editorFiles(zip: Buffer): Map<string, Buffer> {
	const files = new Map<string, Buffer>();
	for (const entry of zipEntries(zip)) {
		// The archive holds the repository in one folder, such as `drawio-33.0.9/`.
		const path = entry.name.slice(entry.name.indexOf('/') + 1);
		if (path.startsWith(WEB_FOLDER)) {
			files.set(path.slice(WEB_FOLDER.length), entryBytes(zip, entry));
		}
	}
	return files;
}

/** Return git's hash of a file's bytes, or of a folder's list. */
function gitHash(type: 'blob' | 'tree', bytes: Buffer): Buffer {
	return createHash('sha1').update(`${type} ${bytes.length}\0`).update(bytes).digest();
}

/**
 * Return git's tree hash of a folder that holds these files, by their paths in it.
 *
 * It is what `git rev-parse <tag>:<folder>` prints, and what GitHub reports.
 * Each file counts as a plain one, git's mode 100644, as all of drawio's web
 * files are. A folder with a link or a program in it has another hash in git.
 */
export function treeHash(files: ReadonlyMap<string, Buffer>): Buffer {
	const hashes = new Map<string, Buffer>();
	const folders = new Map<string, Map<string, Buffer>>();
	for (const [path, bytes] of files) {
		const name = path.slice(0, path.indexOf('/') + 1);
		if (name === '') {
			hashes.set(path, gitHash('blob', bytes));
			continue;
		}
		const inside = folders.get(name) ?? new Map<string, Buffer>();
		folders.set(name, inside.set(path.slice(name.length), bytes));
	}
	for (const [name, inside] of folders) hashes.set(name, treeHash(inside));
	// git sorts the names by their bytes, a folder's with a slash at its end.
	const list = [...hashes]
		.sort(([a], [b]) => Buffer.compare(Buffer.from(a), Buffer.from(b)))
		.flatMap(([name, hash]) => [
			Buffer.from(name.endsWith('/') ? `40000 ${name.slice(0, -1)}\0` : `100644 ${name}\0`),
			hash
		]);
	return gitHash('tree', Buffer.concat(list));
}

/** Whether a path in `src/main/webapp` is a web file's: a plain path, and not of drawio's server. */
export function isWebFile(name: string): boolean {
	if (name.startsWith('WEB-INF/') || name.startsWith('META-INF/')) return false;
	const parts = name.split('/');
	return (
		!name.startsWith('/') && !parts.includes('..') && !parts.includes('') && !name.includes('\\')
	);
}

/** Write the web files among these into `target`. Return how many there were. */
export function writeWebFiles(files: ReadonlyMap<string, Buffer>, target: string): number {
	let count = 0;
	for (const [path, bytes] of files) {
		if (!isWebFile(path)) continue;
		const file = join(target, ...path.split('/'));
		mkdirSync(dirname(file), { recursive: true });
		writeFileSync(file, bytes);
		count += 1;
	}
	return count;
}

/** How old a half that a build left is before the next build removes it: no build takes so long. */
const HALF_LEFT_MS = 60 * 60 * 1000;

/** Remove the halves in the cache that stopped builds left. */
function removeLeftHalves(cache: string): void {
	const now = Date.now();
	for (const name of readdirSync(cache)) {
		if (!name.includes('.partial')) continue;
		const path = join(cache, name);
		try {
			if (now - statSync(path).mtimeMs > HALF_LEFT_MS) {
				rmSync(path, { recursive: true, force: true });
			}
		} catch {
			// Another build removed or moved it meanwhile.
		}
	}
}

/** The file in a cached folder that says it is whole, and holds the hash of the pin. */
const DONE = '.segl-tree';

/** Report whether `folder` holds the whole release with this hash. */
function unpacked(folder: string, tree: string): boolean {
	const done = join(folder, DONE);
	return existsSync(done) && readFileSync(done, 'utf8').trim() === tree;
}

/**
 * Return the folder of the pinned release's web files, fetching and
 * unpacking it first when the cache lacks it.
 *
 * An archive whose `src/main/webapp` has not the pin's hash is refused, and
 * nothing of it is written. Two builds at once may share the cache: each
 * unpacks into a folder of its own, and the one that finishes second keeps
 * the first one's folder.
 */
export async function ensureDrawio(
	pin: DrawioPin,
	cache: string = cacheFolder(),
	download: (url: string) => Promise<Buffer> = fetchBytes
): Promise<string> {
	const folder = join(cache, pin.version);
	if (unpacked(folder, pin.tree)) return folder;
	const url = archiveUrl(pin.version);
	console.log(`drawio: fetching ${url}`);
	const files = editorFiles(await download(url));
	const found = treeHash(files).toString('hex');
	if (found !== pin.tree) {
		throw new Error(
			`drawio ${pin.version}: the hash of ${WEB_FOLDER} is ${found}, not ${pin.tree}`
		);
	}
	mkdirSync(cache, { recursive: true });
	// Unpacked beside its place and then moved, so a stopped build leaves no
	// half in its place. The folder is this build's own, so another build does
	// not unpack into it or take it away.
	removeLeftHalves(cache);
	const partial = mkdtempSync(`${folder}.partial-`);
	try {
		const count = writeWebFiles(files, partial);
		for (const path of SETTINGS_FILES) {
			if (!existsSync(join(partial, path))) {
				throw new Error(`drawio ${pin.version} has no ${path}, which segl replaces`);
			}
		}
		writeFileSync(join(partial, DONE), `${pin.tree}\n`);
		try {
			renameSync(partial, folder);
		} catch {
			// The folder is there. One that another build put in place meanwhile
			// stays. One of another release, or a half, is replaced.
			if (!unpacked(folder, pin.tree)) {
				rmSync(folder, { recursive: true, force: true });
				renameSync(partial, folder);
			}
		}
		console.log(`drawio: ${count} web files of ${pin.version} in ${folder}`);
	} finally {
		rmSync(partial, { recursive: true, force: true });
	}
	return folder;
}

async function fetchBytes(url: string): Promise<Buffer> {
	const response = await fetch(url);
	if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
	return Buffer.from(await response.arrayBuffer());
}

/** Copy drawio's web files into `target`, with segl's settings files over drawio's. */
export function copyDrawio(source: string, target: string, settings: string = SEGL_SETTINGS): void {
	cpSync(source, target, {
		recursive: true,
		filter: (path) => !path.endsWith(`${sep}${DONE}`)
	});
	for (const path of SETTINGS_FILES) cpSync(join(settings, path), join(target, path));
}

/** Return the file a dev-server request under `drawio/` names, or null. */
export function drawioFile(requestPath: string, folders: readonly string[]): string | null {
	let path: string;
	try {
		path = decodeURIComponent(requestPath.split('?')[0] ?? '');
	} catch {
		return null;
	}
	for (const folder of folders) {
		const file = normalize(join(folder, path));
		if (!file.startsWith(folder + sep)) return null;
		if (statSync(file, { throwIfNoEntry: false })?.isFile()) return file;
	}
	return null;
}

const DEV_TYPES: Record<string, string> = {
	'.html': 'text/html; charset=utf-8',
	'.js': 'text/javascript; charset=utf-8',
	'.css': 'text/css; charset=utf-8',
	'.svg': 'image/svg+xml',
	'.png': 'image/png',
	'.gif': 'image/gif',
	'.json': 'application/json',
	'.xml': 'application/xml',
	'.txt': 'text/plain; charset=utf-8'
};

export function drawio(): Plugin {
	let outDir = '';
	let building = false;
	let folder = '';
	return {
		name: 'segl:drawio',
		configResolved(config) {
			outDir = resolve(config.root, config.build.outDir);
			building = config.command === 'build';
		},
		async buildStart() {
			// Vitest runs this config's plugins too: it needs no editor.
			if (process.env['VITEST']) return;
			folder = await ensureDrawio(drawioPin(readFileSync(VERSIONS, 'utf8')));
		},
		configureServer(server) {
			server.middlewares.use('/drawio', (request, response, next) => {
				// segl's settings files first, then drawio's own.
				const file = drawioFile(request.url ?? '', [SEGL_SETTINGS, folder]);
				if (!file || folder === '') return next();
				response.setHeader('Content-Type', DEV_TYPES[extname(file)] ?? 'application/octet-stream');
				createReadStream(file).pipe(response);
			});
		},
		writeBundle() {
			if (!building) return;
			copyDrawio(folder, join(outDir, 'drawio'));
		}
	};
}
