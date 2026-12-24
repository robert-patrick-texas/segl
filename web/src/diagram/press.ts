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
 * A press in drawio's frame, as the rest of the page hears of it. The frame
 * has a document of its own, so the page's own listeners never hear a press
 * there. As a press starts there with no other press held, the pane fires
 * this event at the frame's element. The segl bar then closes an open list.
 *
 * Its own small module: the bar loads with the page, and drawio's adapter
 * (`frame.ts`) loads only on a diagram slot.
 */
export const FRAME_PRESS = 'segl-framepress';
