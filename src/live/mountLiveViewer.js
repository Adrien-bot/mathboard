/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

import { createApp } from 'vue'
import LiveViewer from './LiveViewer.vue'
import { MATHBOARD_SERVICES } from '../core/serviceKeys.js'
import { installBoardRendering } from '../board/presentation/boardRendering.js'

/** Mount the read-only live board instead of the editor. No analytics: the key is in the URL. */
export function mountLiveViewer({ link, services, FontAwesomeIcon } = {}) {
  // Same fonts as the editor, so objects (e.g. matrices) lay out like the tutor's board.
  installBoardRendering()
  const app = createApp(LiveViewer, { link })
  app.provide(MATHBOARD_SERVICES, services)
  app.component('font-awesome-icon', FontAwesomeIcon)
  return app.mount('#app')
}
