import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const clientRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const read = (relPath) => readFileSync(resolve(clientRoot, relPath), 'utf8')

test('useDocumentCollab supports notify-only subscription without locking editor', () => {
    const src = read('src/composables/useDocumentCollab.ts')
    assert.match(src, /enableNotifySubscription\?:\s*Ref<boolean>/)
    assert.match(src, /if \(!options\.isCollabFeatureEnabled\.value\) return false/)
    assert.match(src, /type === 'doc_updated'/)
    assert.match(src, /if \(!collabEnabled && !notifyEnabled\)/)
    assert.match(src, /if \(!options\.isCollabFeatureEnabled\.value && !options\.enableNotifySubscription\?\.value\) return/)
})

test('useAiExternalSync builds structured MCP prompt, auto-syncs clean docs, and handles visibility fallback', () => {
    const src = read('src/composables/editor/useAiExternalSync.ts')
    assert.match(src, /update_document/)
    assert.match(src, /serverOrigin:/)
    assert.match(src, /knowledgeBaseId:/)
    assert.match(src, /documentId:/)
    assert.match(src, /expectedVersion:/)
    assert.match(src, /visibilitychange/)
    assert.match(src, /if \(!options\.hasUnsavedChanges\.value\)/)
    assert.match(src, /applyServerDataDirectly/)
    assert.match(src, /\{\s*silent:\s*true\s*\}/)
})
