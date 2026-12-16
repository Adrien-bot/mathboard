/*
MathBoard

Copyright (C) 2026 Giacomo Bartoloni

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as published by
the Free Software Foundation, either version 3 of the License, or
(at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program.  If not, see <http://www.gnu.org/licenses/>.
*/

import { DESKTOP_FORK_SITE, DESKTOP_SITE_ORIGIN, FORK_RELEASES_URL } from './siteOrigin.js'

const PUBLIC_SITE_PAGES = new Set(['/resources/', '/download/', '/privacy-policy.html', '/terms-of-service.html'])

/**
 * Resolve explicitly supported site pages for opening outside the desktop WebView.
 * Fork desktop builds open the fork's own site, and its GitHub releases for downloads.
 */
export function publicSitePageUrl(path, { forkSite = DESKTOP_FORK_SITE, origin = DESKTOP_SITE_ORIGIN } = {}) {
  if (!PUBLIC_SITE_PAGES.has(path)) {
    throw new TypeError(`Unsupported public site page: ${path}`)
  }
  if (forkSite && path === '/download/') return FORK_RELEASES_URL
  return `${origin}${path}`
}
