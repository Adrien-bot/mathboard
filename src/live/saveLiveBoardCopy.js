/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

import { copyBoardDocumentWithFreshIds } from '../share/copyBoardDocument.js'
import { createBoardRecord } from '../storage/local/IndexedDbBoardRepository.js'
import { createLocalBoardRepository } from '../platform/desktopBoardBackup.js'

/**
 * Store the live board as a new, independent board in this browser's library.
 * It becomes the most recently updated board, so opening MathBoard in a new tab
 * shows it first.
 */
export async function saveLiveBoardCopy(document, { repository = createLocalBoardRepository() } = {}) {
  const copy = copyBoardDocumentWithFreshIds(document)
  const title = `${copy.title || 'Live board'} (copy)`.slice(0, 120)
  return repository.create(createBoardRecord({ title, document: { ...copy, title } }))
}
