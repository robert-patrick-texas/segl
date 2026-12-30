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
 * Diagram mode's pane: drawio's editor in a frame, under the segl bar
 * (D2-039). segl serves drawio from its own origin, under its own root, so
 * the frame works at a host root and under any path a proxy strips.
 */
import { useEffect, useRef, useState } from 'react';
import type { Theme } from '../theme.ts';
import {
	DiagramFrame,
	drawioAddress,
	type DiagramEdit,
	type DiagramFrameLike,
	type FrameWatcher
} from './frame.ts';
import { FRAME_PRESS } from './press.ts';
import './diagram.css';

export interface DiagramPaneProps {
	/** Where drawio is. */
	drawioUrl: URL;
	/** Takes the frame's adapter once mounted, and null when it goes. */
	onFrame: (frame: DiagramFrameLike | null) => void;
	/** Takes the person's edits. */
	onEdit: (edit: DiagramEdit) => void;
	/** Takes where the person looks and points (T18), and what they select (T19). */
	watcher: FrameWatcher;
	/** The theme drawio opens in. */
	theme: Theme;
	/** Takes the theme the person picks in drawio. */
	onTheme: (theme: Theme) => void;
}

export default function DiagramPane({
	drawioUrl,
	onFrame,
	onEdit,
	watcher,
	theme,
	onTheme
}: DiagramPaneProps) {
	// Read once: another address would load drawio again, and lose a label
	// being typed. drawio has already changed when it says what was picked.
	const [address] = useState(() => drawioAddress(drawioUrl, theme));
	const element = useRef<HTMLIFrameElement>(null);
	const edits = useRef(onEdit);
	const watching = useRef(watcher);
	const themes = useRef(onTheme);

	useEffect(() => {
		edits.current = onEdit;
	}, [onEdit]);

	useEffect(() => {
		watching.current = watcher;
	}, [watcher]);

	useEffect(() => {
		themes.current = onTheme;
	}, [onTheme]);

	useEffect(() => {
		const iframe = element.current;
		if (iframe === null) return;
		const frame = new DiagramFrame({
			target: () => iframe.contentWindow,
			origin: window.location.origin,
			onEdit: (edit) => edits.current(edit),
			onView: (view) => watching.current.onView(view),
			onPointer: (cursor) => watching.current.onPointer(cursor),
			onLooked: () => watching.current.onLooked(),
			onSelection: (selection) => watching.current.onSelection(selection),
			onPress: () => iframe.dispatchEvent(new Event(FRAME_PRESS, { bubbles: true })),
			onTheme: (picked) => themes.current(picked)
		});
		const listen = (event: MessageEvent) => frame.handle(event);
		window.addEventListener('message', listen);
		// On the element and not in a state: the frame shows before the page
		// posts the first load, and drawio takes the focus after that load.
		void frame.ready.then(() => (iframe.dataset['ready'] = ''));
		onFrame(frame);
		return () => {
			window.removeEventListener('message', listen);
			onFrame(null);
		};
	}, [onFrame]);

	return (
		<>
			<iframe ref={element} className="segl-diagram" title="Diagram mode" src={address} />
			<p className="segl__status">Loading the editor…</p>
		</>
	);
}
