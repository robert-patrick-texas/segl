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
 * One slot: the segl bar, and under it the canvas with that slot's scene,
 * shared live with everyone else on the slot. A slot in Diagram mode has
 * drawio's editor in place of the canvas (D2-039).
 */
import { useCallback, useEffect, useLayoutEffect, useState } from 'react';
import {
	fetchRevisions,
	fetchScene,
	fetchSlots,
	importScene,
	renameSlot,
	restoreRevision,
	type SlotScene
} from './api.ts';
import { editingState } from './bar/notice.ts';
import { SeglBar } from './bar/SeglBar.tsx';
import type { WireElement } from './collab/elements.ts';
import type { FileRef } from './collab/files.ts';
import { useCollab } from './collab/useCollab.ts';
import { storageKey, type AppConfig } from './config.ts';
import { penHolder } from './bar/pen.ts';
import type { DiagramFrameLike } from './diagram/frame.ts';
import { diagramOf } from './diagram/protocol.ts';
import { useDiagram } from './diagram/useDiagram.ts';
import { exportName } from './importing.ts';
import { loadedScene, type Load } from './load.ts';
import { editors, loadEditor } from './editors.ts';
import { browserStorage, isDiagramSlot, writeLastSlot } from './slots.ts';
import { readTheme, writeTheme, type Theme } from './theme.ts';
import type { DisplayName } from './useDisplayName.ts';
import type { Pass } from './usePass.ts';

const NO_TITLES: ReadonlyMap<number, string> = new Map();
const NO_FILES: readonly FileRef[] = [];
const NO_ELEMENTS: readonly WireElement[] = [];

export interface SlotPageProps {
	config: AppConfig;
	slot: number;
	/** This browser's display name. It belongs to the browser, not to a slot. */
	displayName: DisplayName;
	/** This browser's pass, which an access code bought. It belongs to the browser too. */
	editPass: Pass;
}

export function SlotPage({ config, slot, displayName, editPass }: SlotPageProps) {
	const pass = editPass.pass;
	const [titles, setTitles] = useState(NO_TITLES);
	const [load, setLoad] = useState<Load<SlotScene>>({ state: 'loading' });
	const [attempt, setAttempt] = useState(0);
	// Null on the way to another slot too, while `load` is still the old slot's.
	const scene = loadedScene(load, slot);
	const isDiagram = isDiagramSlot(slot);
	const board = isDiagram ? null : scene;
	const collab = useCollab({
		config,
		slot,
		epoch: board === null ? null : board.epoch,
		elements: board === null ? NO_ELEMENTS : board.elements,
		files: board === null ? NO_FILES : board.files,
		mark: board === null ? null : board.mark,
		name: displayName.name,
		pass
	});
	const [frame, setFrame] = useState<DiagramFrameLike | null>(null);
	const diagramHead = isDiagram ? scene : null;
	const diagram = useDiagram({
		config,
		slot,
		epoch: diagramHead === null ? null : diagramHead.epoch,
		xml: diagramHead === null ? null : diagramOf(diagramHead.scene),
		mark: diagramHead === null ? null : diagramHead.mark,
		name: displayName.name,
		pass,
		frame: isDiagram ? frame : null
	});
	// Here with the slot's data, which waits for them.
	const { Canvas, DiagramPane } = editors;
	// What the bar shows of the slot's room, a whiteboard's or the diagram's.
	const room = isDiagram ? diagram.state : collab.state;
	// Until the server has said, a browser may edit unless a code is needed.
	const viewOnly = room.viewOnly ?? config.editRequired;

	useEffect(() => {
		writeLastSlot(browserStorage(), storageKey(config, 'lastSlot'), slot);
	}, [config, slot]);

	useEffect(() => {
		const abort = new AbortController();
		setLoad({ state: 'loading' });
		Promise.all([
			// The names do not wait for the editor.
			fetchSlots(config, abort.signal).then((slots) =>
				setTitles(new Map(slots.map((entry) => [entry.number, entry.title])))
			),
			fetchScene(config, slot, abort.signal),
			loadEditor(slot)
		])
			.then(([, loaded]) => {
				// The person moved on. An abort ends a fetch, and not an import, so
				// the editor of the slot they left can still arrive.
				if (abort.signal.aborted) return;
				setLoad({ state: 'ready', slot, scene: loaded });
			})
			.catch((error: unknown) => {
				if (abort.signal.aborted) return;
				const message = error instanceof Error ? error.message : String(error);
				setLoad({ state: 'failed', message });
			});
		return () => abort.abort();
	}, [config, slot, attempt]);

	// One theme for the nine slots, the person's own (S-026).
	const [theme, setTheme] = useState(() =>
		readTheme(browserStorage(), storageKey(config, 'theme'))
	);
	const pickTheme = useCallback(
		(picked: Theme) => {
			setTheme(picked);
			writeTheme(browserStorage(), storageKey(config, 'theme'), picked);
		},
		[config]
	);

	// app.css paints the page behind the editors, which shows while a slot or an
	// editor loads. In a layout effect, so that this page never paints it light
	// first. On a reload, the browser can paint one empty frame before any script.
	useLayoutEffect(() => {
		const { dataset } = document.documentElement;
		dataset['theme'] = theme;
		return () => {
			delete dataset['theme'];
		};
	}, [theme]);

	const setTitle = useCallback((number: number, title: string) => {
		setTitles((before) =>
			before.get(number) === title ? before : new Map(before).set(number, title)
		);
	}, []);

	// The room's title: in `welcome`, and again whenever someone changes it.
	const roomTitle = room.title;
	useEffect(() => {
		if (roomTitle !== null) setTitle(slot, roomTitle);
	}, [roomTitle, slot, setTitle]);

	const retitle = useCallback(
		async (title: string) => {
			const stored = await renameSlot(config, slot, title, pass);
			setTitle(stored.number, stored.title);
		},
		[config, slot, pass, setTitle]
	);

	const loadHistory = useCallback(
		(signal: AbortSignal) => fetchRevisions(config, slot, signal),
		[config, slot]
	);

	// The canvas is not touched here. The server sends the restored scene to
	// every browser on the slot, this one among them, over the socket. On
	// a diagram slot the request names this page's connection, for the pen.
	const name = displayName.name;
	const connectionId = room.connectionId;
	const restore = useCallback(
		async (revision: number) => {
			await restoreRevision(config, slot, revision, name, pass, connectionId);
		},
		[config, slot, name, pass, connectionId]
	);

	// The exported file that waits for the second press, with the slot it was
	// offered on: chosen in the bar, or dropped on the canvas.
	const [offered, setOffered] = useState<{ slot: number; file: File } | null>(null);
	const importFile = offered !== null && offered.slot === slot ? offered.file : null;
	const chooseImport = useCallback(
		(file: File | null) => setOffered(file === null ? null : { slot, file }),
		[slot]
	);

	// As a restore: the canvas is not touched here, and the scene arrives
	// over the socket.
	const importFrom = useCallback(
		async (file: File) => {
			await importScene(config, slot, file, name, pass, connectionId);
		},
		[config, slot, name, pass, connectionId]
	);

	const title = titles.get(slot);
	useEffect(() => {
		document.title = title ? `${title} · segl` : 'segl';
	}, [title]);

	return (
		<div className="segl">
			<SeglBar
				slot={slot}
				titles={titles}
				editing={editingState({
					editRequired: config.editRequired,
					viewOnly: room.viewOnly,
					hasPass: pass !== ''
				})}
				version={__SEGL_VERSION__}
				serverVersion={room.version}
				displayName={displayName.name}
				onRename={displayName.rename}
				status={room.status}
				participants={room.participants}
				self={room.connectionId}
				following={room.following}
				onFollow={isDiagram ? diagram.onFollow : collab.onFollow}
				followRefused={room.followRefused}
				canEdit={!viewOnly}
				onRetitle={retitle}
				epoch={room.epoch}
				onLoadHistory={loadHistory}
				onRestore={restore}
				importFile={importFile}
				onChooseImport={chooseImport}
				onImport={importFrom}
				diagram={
					isDiagram
						? {
								holder: penHolder(diagram.state.pen, diagram.state.participants),
								mine:
									diagram.state.pen !== null && diagram.state.pen === diagram.state.connectionId,
								freed: diagram.state.penFreed,
								onPen: diagram.onPen
							}
						: undefined
				}
			/>
			<main className="segl__canvas">
				{diagramHead !== null && DiagramPane !== undefined && (
					<DiagramPane
						key={slot}
						drawioUrl={config.drawioUrl}
						onFrame={setFrame}
						onEdit={diagram.onEdit}
						watcher={diagram.watcher}
						theme={theme}
						onTheme={pickTheme}
					/>
				)}
				{board !== null && Canvas !== undefined && (
					<Canvas
						key={slot}
						document={board.scene}
						exportName={exportName(title, slot)}
						viewOnly={viewOnly}
						embedSites={config.embedSites}
						theme={theme}
						onTheme={pickTheme}
						onSceneFile={chooseImport}
						onEditor={collab.onEditor}
						onChange={collab.onChange}
						onCursor={collab.onCursor}
						onSelection={collab.onSelection}
						onView={collab.onView}
						onUnfollow={collab.onUnfollow}
					/>
				)}
				{scene === null && load.state !== 'failed' && (
					<p className="segl__status">Loading slot {slot}…</p>
				)}
				{load.state === 'failed' && (
					<p className="segl__status" role="alert">
						segl could not load slot {slot}: {load.message}
						<button type="button" onClick={() => setAttempt((count) => count + 1)}>
							Try again
						</button>
					</p>
				)}
			</main>
		</div>
	);
}
