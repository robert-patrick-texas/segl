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
 * The menu button after the name in the segl bar, no larger than a slot
 * button. For now it holds About: a small panel that names segl's version.
 * Its icon is three lines at every width.
 */
import { useEffect, useId, useRef, useState } from 'react';
import { useShiftIntoView } from './inView.ts';
import { useDismiss } from './useDismiss.ts';

export function MenuControl({ version }: { version: string }) {
	const [open, setOpen] = useState(false);
	const wrapper = useRef<HTMLDivElement>(null);
	const button = useRef<HTMLButtonElement>(null);
	const panelBox = useRef<HTMLDivElement>(null);
	const panel = useId();

	useDismiss(open, wrapper, () => {
		// Escape from inside the menu gives the focus back to its button.
		if (wrapper.current?.contains(document.activeElement)) button.current?.focus();
		setOpen(false);
	});
	// On slot 9, useDismiss closes About on a press in drawio's frame. The focus can
	// also move into that frame with no press: by Tab, or as drawio focuses its window
	// after each load. The page's window then loses the focus, and About closes. A turn
	// to another window keeps it open.
	useEffect(() => {
		if (!open) return;
		const onBlur = () => {
			if (document.activeElement instanceof HTMLIFrameElement) setOpen(false);
		};
		window.addEventListener('blur', onBlur);
		return () => window.removeEventListener('blur', onBlur);
	}, [open]);
	// Under the button where there is room, and further left where there is not.
	const shift = useShiftIntoView(open, wrapper, panelBox);

	return (
		<div ref={wrapper} className="segl-bar__menu">
			<button
				ref={button}
				type="button"
				className="segl-bar__menu-button"
				aria-label="Menu"
				aria-expanded={open}
				aria-controls={open ? panel : undefined}
				title="Menu"
				onClick={() => setOpen((shown) => !shown)}
			>
				<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
					<path
						d="M2.5 4h11M2.5 8h11M2.5 12h11"
						stroke="currentColor"
						strokeWidth="1.6"
						strokeLinecap="round"
						fill="none"
					/>
				</svg>
			</button>
			{open && (
				<div
					ref={panelBox}
					id={panel}
					className="segl-bar__about"
					style={shift === 0 ? undefined : { left: -shift }}
					role="group"
					aria-label="About"
					// A keyboard reaches the panel with Tab, after the button.
					tabIndex={0}
				>
					{`segl v${version}`}
				</div>
			)}
		</div>
	);
}
