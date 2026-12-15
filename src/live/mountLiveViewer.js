/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

import { createApp } from 'vue'
import LiveViewer from './LiveViewer.vue'
import { MATHBOARD_SERVICES } from '../core/serviceKeys.js'
import { installMatrixFonts } from '../matrices/matrixFonts.js'

/** Mount the read-only live board instead of the editor. No analytics: the key is in the URL. */
export function mountLiveViewer({ link, services, FontAwesomeIcon } = {}) {
  // Matrix cells are measured with the KaTeX faces; without them the layout
  // would differ from the tutor's board.
  installMatrixFonts()
  const app = createApp(LiveViewer, { link })
  app.provide(MATHBOARD_SERVICES, services)
  app.component('font-awesome-icon', FontAwesomeIcon)
  return app.mount('#app')
}
