/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/
import { validateBoardDocument } from './schema.js'
import { downloadTextFile } from '../../platform/downloadFile.js'

export function downloadBoardDocument(document) {
  validateBoardDocument(document)
  const name = document.title.normalize('NFKC')
    .replace(/[\\/:*?"<>|]/g, '-')
    .split('').map(char => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127 ? '-' : char).join('')
    .trim().replace(/[. ]+$/g, '').slice(0, 80) || 'board'
  downloadTextFile(JSON.stringify(document, null, 2) + '\n', name + '.mathboard')
}
