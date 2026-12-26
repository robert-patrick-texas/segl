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
 * One slot's live connection: the socket, the reconnects, and what goes over
 * it (docs/ARCHITECTURE.md, "Collaboration").
 *
 * The session knows nothing of React or of the editor. The canvas is a
 * `SceneEditor`, and the page hears of changes through `onState`.
 *
 * It keeps no queue of edits. What it keeps is `known`, the copy of each
 * element the server holds. Whatever the canvas holds that beats that copy is
 * what has to be sent: after an edit, and after a reconnect, when the canvas
 * still holds everything drawn while the socket was down. The list starts
 * with the scene the canvas was loaded with, which the server sent, so the
 * loaded scene is never sent back.
 *
 * It also keeps a base: what the newest scene the server sent says the
 * server holds, with that scene's mark. `hello` hands the mark back, and the
 * server's `scene` then holds only what changed since (D2-037). After every
 * `scene`, `known` starts again from the base, and never from what this page
 * sent: a batch the socket lost before the server took it is sent again.
 *
 * It numbers what it sends, and the server answers `saved` with the number of
 * the newest message that is on its disk. Until then the status is `saving`.
 * The files of images go beside the elements: `FileSync` uploads and fetches
 * the bytes, and the session tells the server which file id they are.
 */
import { knownFrom, note, pendingElements, type Known, type WireElement } from './elements.ts';
import { FileSync, type FileEditor, type FileRef, type FileTransport } from './files.ts';
import { Leading, Refusal } from './follow.ts';
import {
	parseWhiteboardMessage,
	selectionOf,
	type ClientMessage,
	type Cursor,
	type ElementSelection,
	type Participant,
	type SceneMessage,
	type View,
	type WhiteboardMessage
} from './protocol.ts';
import { Throttle } from './throttle.ts';

/**
 * What the bar shows (S-013). `live` is a connection with nothing to save
 * yet. `saving` is an edit, or an image's file, that the server has not yet
 * called saved. `saved` is everything this browser sent being on the
 * server's disk.
 */
export type ConnectionStatus = 'connecting' | 'live' | 'saving' | 'saved' | 'disconnected';

/** The socket alone: the three of those that are not about saving. */
type Link = 'connecting' | 'live' | 'disconnected';

/** Another connection on the slot, as the canvas draws it. */
export interface Peer extends Participant {
	cursor: Cursor | null;
}

/**
 * Another connection on a whiteboard, with what it has selected (T20). A
 * diagram slot keeps its selections apart from its peers.
 */
export interface CanvasPeer extends Peer {
	/** The ids of the elements it has selected, or null for none. */
	selection: readonly string[] | null;
}

/** What the session needs of the canvas. `web/src/canvas/editor.ts` implements it. */
export interface SceneEditor extends FileEditor {
	/** The elements of the scene the canvas was loaded with, as the server sent them. */
	loaded(elements: readonly WireElement[]): void;
	/** Every element the canvas holds that is worth sending, deleted ones included. */
	elements(): readonly WireElement[];
	/** Merge elements from the server into the canvas, keeping the newer copy of each. */
	reconcile(remote: readonly WireElement[]): void;
	/** Put this scene in place of the canvas's own: a restore or an import. */
	replace(elements: readonly WireElement[]): void;
	/** Draw the other connections' cursors, and outline what each has selected. */
	showPeers(peers: readonly CanvasPeer[]): void;
	/** Show the editor's own sign that this browser follows someone, or take it away. */
	showFollow(person: Participant | null): void;
	/** Show the area of the scene that the followed browser shows (T18). */
	showView(view: View): void;
}

export interface SessionState {
	status: ConnectionStatus;
	/** This connection's id, while live. */
	connectionId: string | null;
	/** Whether the server lets this connection edit. Null until it has said. */
	viewOnly: boolean | null;
	/** The slot's title as the server last sent it. */
	title: string | null;
	/**
	 * The epoch of the scene on the canvas, once the server has sent its scene.
	 * A restore, by anyone, moves it on.
	 */
	epoch: number | null;
	/** Every connection on the slot, this one included, in the order they joined. */
	participants: readonly Participant[];
	/** The connection whose view this browser follows, or null (T18). */
	following: string | null;
	/** The server refused a follow in the last few seconds: it would close a loop (T19). */
	followRefused: boolean;
	/** The server's version, as the newest `welcome` said, or null when it said none (T19). */
	version: string | null;
}

export const INITIAL_STATE: SessionState = {
	status: 'connecting',
	connectionId: null,
	viewOnly: null,
	title: null,
	epoch: null,
	participants: [],
	following: null,
	followRefused: false,
	version: null
};

/** The part of `WebSocket` the session uses. */
export interface SocketLike {
	onopen: ((event: unknown) => void) | null;
	onmessage: ((event: { data: unknown }) => void) | null;
	onclose: ((event: unknown) => void) | null;
	send(text: string): void;
	close(): void;
}

export interface Hello {
	clientId: string;
	displayName: string | null;
	/** This browser's pass, or `''`. The field's name is from when it carried a token. */
	editToken: string;
}

export interface SessionOptions {
	/** `wss://dev.example.com/board/collab?slot=3`. */
	url: string;
	/** The epoch of the scene the canvas was loaded with. */
	epoch: number;
	/** The elements of that scene, as the server sent them over HTTP. */
	elements: readonly WireElement[];
	editor: SceneEditor;
	/** How the files of images reach the server and come back. */
	transport: FileTransport;
	/** The file list that came with the scene the canvas was loaded with. */
	files?: readonly FileRef[];
	/** The mark that came with that scene, or null. */
	mark?: string | null;
	/** Read when a socket opens, so a reconnect sends the label of that moment. */
	hello(): Hello;
	onState(state: SessionState): void;
	createSocket?(url: string): SocketLike;
}

/** How long after a socket closes the next one is tried: sooner at first. */
export const RETRY_DELAYS_MS = [500, 1000, 2000, 5000];

/** Edits are gathered for this long and sent as one message. */
export const SEND_INTERVAL_MS = 30;

/** At most one cursor message in this time. */
export const CURSOR_INTERVAL_MS = 50;

/** At most one `selection` in this time (T20), as on a diagram slot. */
export const SELECTION_INTERVAL_MS = 200;

/**
 * How long before its pass ends this browser stops taking edits. What it
 * sends in its last moment then still reaches the server in time, and nothing
 * is drawn that the server would refuse.
 */
export const LOCK_EARLY_MS = 1000;

/** The longest wait a browser's timer takes. A longer one would fire at once. */
export const MAX_TIMER_MS = 2 ** 31 - 1;

type Timer = ReturnType<typeof setTimeout>;

/** What the newest scene the server sent says it holds. */
interface Base {
	/** That scene's mark, or null when it had none. */
	mark: string | null;
	/** The copy of each element. */
	stamps: Known;
	/** The slot's file list, by file id. */
	files: Map<string, FileRef>;
}

function baseOf(
	mark: string | null,
	elements: readonly WireElement[],
	files: readonly FileRef[]
): Base {
	return { mark, stamps: knownFrom(elements), files: new Map(files.map((ref) => [ref.id, ref])) };
}

function openWebSocket(url: string): SocketLike {
	// The browser's handlers take an Event, of which the session reads `data`.
	return new WebSocket(url) as unknown as SocketLike;
}

export class CollabSession {
	private readonly options: SessionOptions;
	private readonly files: FileSync;
	private state: SessionState = INITIAL_STATE;
	private link: Link = 'connecting';
	private socket: SocketLike | null = null;
	private stopped = false;
	/** True from `welcome` until the socket closes. */
	private live = false;
	private failures = 0;
	private epoch: number;
	private base: Base;
	private known: Known;
	/** The number of the newest message sent that the server answers with `saved`. */
	private seq = 0;
	/** The newest of those numbers the server has called saved. */
	private savedSeq = 0;
	/** The canvas holds an edit that has still to be sent. */
	private unsent = false;
	/** The server has called something saved on this connection. */
	private savedHere = false;
	private readonly peers = new Map<string, CanvasPeer>();
	private retryTimer: Timer | undefined;
	private sendTimer: Timer | undefined;
	/** Runs out when this connection's pass is about to end. */
	private lockTimer: Timer | undefined;
	private readonly cursors = new Throttle<Cursor | null>(CURSOR_INTERVAL_MS, (cursor) =>
		this.send({ type: 'presence', cursor })
	);
	/** This browser's selection, as the canvas last said. */
	private selected: ElementSelection | null = null;
	private readonly selections = new Throttle<ElementSelection | null>(
		SELECTION_INTERVAL_MS,
		(selection) => this.send({ type: 'selection', selection })
	);
	/** This browser as the one followed: its view goes out while someone follows it. */
	private readonly leading = new Leading((view) => this.send({ type: 'view', view }));
	private readonly refusal = new Refusal((followRefused) => this.setState({ followRefused }));
	private renameWaiting: string | null = null;

	constructor(options: SessionOptions) {
		this.options = options;
		this.epoch = options.epoch;
		this.base = baseOf(options.mark ?? null, options.elements, options.files ?? []);
		// The server holds what it served. Without this, a change the canvas
		// reports before the socket's `scene` arrives would send all of it back.
		this.known = new Map(this.base.stamps);
		options.editor.loaded(options.elements);
		this.files = new FileSync({
			editor: options.editor,
			transport: options.transport,
			// Only once the server has said so: an upload needs a pass.
			mayUpload: () => this.state.viewOnly === false,
			onChange: () => {
				this.announce();
				this.setState();
			}
		});
		// The canvas was loaded over HTTP, and its images wait for their files
		// whether or not the socket ever opens.
		this.files.learn(options.files ?? []);
	}

	/** Open the socket. The session reconnects by itself until `stop`. */
	start(): void {
		this.open();
	}

	stop(): void {
		this.stopped = true;
		this.files.stop();
		this.refusal.stop();
		this.clearTimers();
		clearTimeout(this.retryTimer);
		clearTimeout(this.lockTimer);
		const socket = this.socket;
		this.socket = null;
		this.live = false;
		socket?.close();
	}

	/** The canvas changed. What the server has not seen goes out shortly. */
	localChange(): void {
		if (this.stopped) return;
		// An image may have been placed, or one may have arrived without its file.
		this.files.sync();
		if (!this.mayEdit()) return;
		if (!this.unsent) {
			// Said at once, not when the timer fires: until this edit is on the
			// server's disk, the bar must not go on saying `saved`.
			const pending = pendingElements(this.options.editor.elements(), this.known);
			if (pending.length === 0) return;
			this.unsent = true;
			this.setState();
		}
		if (this.sendTimer !== undefined) return;
		this.sendTimer = setTimeout(() => {
			this.sendTimer = undefined;
			this.sendPending();
		}, SEND_INTERVAL_MS);
	}

	/** This browser's pointer moved over the canvas. */
	cursor(cursor: Cursor | null): void {
		if (!this.live) return;
		this.cursors.push(cursor);
	}

	/**
	 * The person's selection on the canvas changed: the ids of the selected
	 * elements. None, or more than 50, goes as null. A viewer's goes too: it
	 * changes no scene.
	 */
	selection(ids: readonly string[]): void {
		this.selected = selectionOf(ids);
		if (this.live) this.selections.push(this.selected);
	}

	/**
	 * Follow this connection's view, or stop: null (T18). The editor shows
	 * its own sign of the follow. The canvas ends it when the person scrolls,
	 * zooms, or clicks on the canvas, or presses the sign's stop, and tells
	 * `unfollowed`.
	 */
	follow(connectionId: string | null): void {
		if (!this.live || connectionId === this.state.following) return;
		if (connectionId === this.state.connectionId) return;
		if (connectionId !== null && !this.peers.has(connectionId)) return;
		this.send({ type: 'follow', connectionId });
		this.showFollow(connectionId);
	}

	/** The canvas ended its follow of this connection: the person looked away. */
	unfollowed(connectionId: string): void {
		if (this.state.following !== connectionId) return;
		this.send({ type: 'follow', connectionId: null });
		this.setState({ following: null });
	}

	/** The area of the scene the canvas shows, as it changes. */
	viewChanged(view: View): void {
		this.leading.view(view);
	}

	/**
	 * The person typed a new name. While the socket is not live the name
	 * waits for `welcome`: a `hello` already on its way has the old one.
	 */
	rename(displayName: string): void {
		if (this.stopped) return;
		if (this.live) this.send({ type: 'rename', displayName });
		else this.renameWaiting = displayName;
	}

	/**
	 * Connect again now, with a new `hello`. For a label that arrived after
	 * the socket opened: `rename` would title-case a name from the server's
	 * word file, and `hello` sends it as written. And for a pass that
	 * changed: the server reads it once, in `hello` (D2-027).
	 */
	reconnect(): void {
		if (this.stopped || this.socket === null) return;
		const socket = this.socket;
		this.leave();
		// The next `welcome` says how long the pass of the new `hello` has.
		clearTimeout(this.lockTimer);
		socket.close();
		this.link = 'connecting';
		this.setState({ connectionId: null, participants: [], following: null });
		this.open();
	}

	/** Show the follow of this connection, or of nobody, here and in the editor. */
	private showFollow(connectionId: string | null): void {
		// First: what the canvas says of the follow it ends is read against this.
		this.setState({ following: connectionId });
		const peer = connectionId === null ? undefined : this.peers.get(connectionId);
		this.options.editor.showFollow(
			peer === undefined ? null : { connectionId: peer.connectionId, displayName: peer.displayName }
		);
	}

	private mayEdit(): boolean {
		return this.live && this.state.viewOnly === false;
	}

	/**
	 * Stop taking edits when the pass is about to end, `seconds` from now, or
	 * never for null. The timer is not the socket's: a pass ends whether or
	 * not this browser is connected at that moment.
	 */
	private lockIn(seconds: number | null): void {
		clearTimeout(this.lockTimer);
		this.lockTimer = undefined;
		if (seconds !== null) this.lockAfter(seconds * 1000 - LOCK_EARLY_MS);
	}

	private lockAfter(remaining: number): void {
		if (remaining <= 0) {
			this.lock();
			return;
		}
		// In steps a timer can take: a pass may last longer than 24 days.
		const step = Math.min(remaining, MAX_TIMER_MS);
		this.lockTimer = setTimeout(() => {
			this.lockTimer = undefined;
			this.lockAfter(remaining - step);
		}, step);
	}

	/** The pass is about to end. Send what waits, and be a viewer from here on. */
	private lock(): void {
		// A viewer has nothing to stop: the server may have said so first.
		if (this.state.viewOnly !== false) return;
		this.sendPending();
		this.setState({ viewOnly: true });
	}

	private open(): void {
		clearTimeout(this.retryTimer);
		const create = this.options.createSocket ?? openWebSocket;
		const socket = create(this.options.url);
		this.socket = socket;
		// A socket this session has let go of may still call back. It is ignored.
		socket.onopen = () => {
			if (socket !== this.socket) return;
			const hello = this.options.hello();
			this.send({ type: 'hello', ...hello, mark: this.base.mark });
		};
		socket.onmessage = (event) => {
			if (socket !== this.socket) return;
			const message = parseWhiteboardMessage(event.data);
			if (message !== null) this.receive(message);
		};
		socket.onclose = () => {
			if (socket === this.socket) this.dropped();
		};
	}

	/** Forget the socket and everyone on it. A follow either way ends with it. */
	private leave(): void {
		this.socket = null;
		this.live = false;
		this.clearTimers();
		this.peers.clear();
		this.leading.reset();
		this.options.editor.showPeers([]);
		if (this.state.following !== null) this.options.editor.showFollow(null);
	}

	private dropped(): void {
		this.leave();
		this.link = 'disconnected';
		this.setState({ connectionId: null, participants: [], following: null });
		const delay = RETRY_DELAYS_MS[Math.min(this.failures, RETRY_DELAYS_MS.length - 1)];
		this.failures += 1;
		this.retryTimer = setTimeout(() => this.open(), delay);
	}

	private clearTimers(): void {
		clearTimeout(this.sendTimer);
		this.sendTimer = undefined;
		this.cursors.cancel();
		this.selections.cancel();
	}

	private send(message: ClientMessage): void {
		try {
			this.socket?.send(JSON.stringify(message));
		} catch {
			// The socket is going. Its close event starts the reconnect.
		}
	}

	/**
	 * Send the elements the server has not seen. With `ask`, send even when
	 * there are none: the empty batch is a question, which the server answers
	 * with `saved` once everything it holds is on its disk.
	 */
	private sendPending(ask = false): void {
		if (!this.mayEdit()) return;
		const pending = pendingElements(this.options.editor.elements(), this.known);
		this.unsent = false;
		if (pending.length > 0 || ask) {
			this.seq += 1;
			this.send({ type: 'elements', epoch: this.epoch, elements: pending, seq: this.seq });
			note(this.known, pending);
		}
		this.setState();
	}

	/** Tell the server which file ids the uploaded bytes are. */
	private announce(): void {
		if (!this.mayEdit()) return;
		const refs = this.files.unannounced();
		if (refs.length === 0) return;
		this.seq += 1;
		this.send({ type: 'files', epoch: this.epoch, files: refs, seq: this.seq });
		this.files.announced(refs);
	}

	/** Whether this browser holds something the server has not called saved. */
	private unsaved(): boolean {
		return this.unsent || this.seq > this.savedSeq || this.files.busy();
	}

	private status(): ConnectionStatus {
		if (this.link !== 'live') return this.link;
		if (this.state.viewOnly !== false) return 'live';
		if (this.unsaved()) return 'saving';
		return this.savedHere ? 'saved' : 'live';
	}

	private receive(message: WhiteboardMessage): void {
		switch (message.type) {
			case 'welcome':
				this.live = true;
				this.link = 'live';
				this.savedHere = false;
				this.failures = 0;
				this.peers.clear();
				for (const person of message.participants) {
					this.peers.set(person.connectionId, { ...person, cursor: null, selection: null });
				}
				this.setState({
					connectionId: message.connectionId,
					viewOnly: message.viewOnly,
					title: message.title,
					participants: message.participants,
					version: message.version
				});
				this.showPeers();
				if (this.renameWaiting !== null) {
					this.send({ type: 'rename', displayName: this.renameWaiting });
					this.renameWaiting = null;
				}
				this.lockIn(message.editEndsIn);
				// A new connection has no selection at the server: this browser's goes again.
				if (this.selected !== null) this.selections.push(this.selected);
				break;
			case 'scene':
				if (this.live) this.takeScene(message);
				break;
			case 'files':
				// The files other browsers added. The canvas fetches what it lacks.
				if (this.live && message.epoch === this.epoch) this.files.learn(message.files);
				break;
			case 'saved':
				if (!this.live) break;
				this.savedSeq = Math.max(this.savedSeq, message.seq);
				this.savedHere = true;
				this.setState();
				break;
			case 'elements':
				// From another epoch: the scene of the new one is on its way.
				if (!this.live || message.epoch !== this.epoch) break;
				this.options.editor.reconcile(message.elements);
				note(this.known, message.elements);
				// Where this browser's copy won, the server has yet to get it.
				this.localChange();
				break;
			case 'slot':
				this.setState({ title: message.title });
				break;
			case 'presence': {
				if (!this.live) break;
				const { type: _type, ...peer } = message;
				const before = this.peers.get(peer.connectionId);
				this.peers.set(peer.connectionId, { ...peer, selection: before?.selection ?? null });
				// A cursor alone changes nothing the bar shows.
				if (before?.displayName !== peer.displayName) {
					this.setState({ participants: this.participants() });
				}
				this.showPeers();
				break;
			}
			case 'selection': {
				const peer = this.peers.get(message.connectionId);
				// The server sends a connection's presence before its selection.
				if (peer === undefined) break;
				const selection = message.selection?.elementIds ?? null;
				this.peers.set(message.connectionId, { ...peer, selection });
				this.showPeers();
				break;
			}
			case 'presence-end':
				// Its selection goes with it.
				if (this.peers.delete(message.connectionId)) {
					this.setState({ participants: this.participants() });
					this.showPeers();
				}
				// The server ended the follow when its leader left.
				if (this.state.following === message.connectionId) this.showFollow(null);
				break;
			case 'followers':
				this.leading.followers(message.count);
				break;
			case 'view':
				if (message.connectionId === this.state.following) {
					this.options.editor.showView(message.view);
				}
				break;
			case 'error':
				// The server dropped an edit: this browser is a viewer after all.
				if (message.error === 'view_only') {
					this.setState({ viewOnly: true });
					break;
				}
				// The one to follow left before the server heard, or follows this
				// browser. The server kept the follow there was: this one ends it too.
				if (message.error === 'cannot_follow') {
					this.send({ type: 'follow', connectionId: null });
					// The bar says why, when a follow this browser asked for ended.
					if (this.state.following !== null) {
						this.showFollow(null);
						this.refusal.refused();
					}
					break;
				}
				console.warn(`segl: ${message.error}: ${message.message}`);
				// The bytes of a file this browser named are not on the server.
				if (message.error === 'unknown_file') this.files.lost();
				break;
		}
	}

	private takeScene({ epoch, elements, files, whole, mark }: SceneMessage): void {
		if (!whole && epoch !== this.epoch) {
			// Changes to a scene this page does not hold. It asks for the whole one.
			this.base.mark = null;
			this.reconnect();
			return;
		}
		if (whole) {
			this.base = baseOf(mark, elements, files);
		} else {
			// The server's copies of what changed since the base's mark.
			for (const { id, version, versionNonce } of elements) {
				this.base.stamps.set(id, { version, versionNonce });
			}
			for (const ref of files) this.base.files.set(ref.id, ref);
			this.base.mark = mark;
		}
		if (epoch === this.epoch) {
			// The same scene, further on. Nothing this browser holds is thrown away.
			this.options.editor.reconcile(elements);
		} else {
			// Another scene: a restore or an import happened. What was sent for
			// the old one has nothing left to wait for.
			this.options.editor.replace(elements);
			this.epoch = epoch;
			this.savedSeq = this.seq;
		}
		// What the server holds, and not what this page sent it: a batch the
		// last socket lost is sent again.
		this.known = new Map(this.base.stamps);
		// Now, not shortly: these are the edits made while the socket was down.
		clearTimeout(this.sendTimer);
		this.sendTimer = undefined;
		// A message the last socket never heard `saved` for is asked about again.
		this.sendPending(this.seq > this.savedSeq);
		// The server's list for this scene. What this browser uploaded and the
		// list lacks is named again, and what the canvas lacks is fetched.
		this.files.reset([...this.base.files.values()]);
		this.announce();
		// Said only when it moved: an open history list reads it again then.
		this.setState(this.state.epoch === this.epoch ? {} : { epoch: this.epoch });
	}

	private participants(): Participant[] {
		return Array.from(this.peers.values(), ({ connectionId, displayName }) => ({
			connectionId,
			displayName
		}));
	}

	private showPeers(): void {
		const me = this.state.connectionId;
		this.options.editor.showPeers(
			Array.from(this.peers.values()).filter((peer) => peer.connectionId !== me)
		);
	}

	/** Apply a change, work out the status, and tell the page if anything is new. */
	private setState(change: Partial<Omit<SessionState, 'status'>> = {}): void {
		const before = this.state;
		// First without the status: it depends on `viewOnly`, which may be changing.
		this.state = { ...before, ...change };
		const status = this.status();
		if (Object.keys(change).length === 0 && status === before.status) return;
		this.state = { ...this.state, status };
		this.options.onState(this.state);
	}
}
