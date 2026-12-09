import { test } from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'esbuild'

const result = await build({ entryPoints: ['src/utils/documentTree.ts'], bundle: true, format: 'esm', platform: 'node', write: false })
const {
    sortDocuments,
    estimateInsertOrderNum,
    resolveInlineCreateInsertAfterId,
    partitionFoldersFirst,
    resolveConstrainedDropTarget
} = await import('data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].contents).toString('base64'))

test('tree order puts folders before files, resolves equal values by ID and puts null last', () => {
    const entries = [
        { id: 9, orderNum: null, type: 'folder', name: 'a' },
        { id: 3, orderNum: 10, type: 'folder', name: 'b' },
        { id: 2, orderNum: 10, type: 'file', name: 'z' },
        { id: 1, orderNum: -1, type: 'file', name: 'x' },
    ]
    assert.deepEqual(entries.sort(sortDocuments).map(item => item.id), [3, 9, 1, 2])
})

test('estimateInsertOrderNum places new item after last folder and before first file', () => {
    const docs = [
        { id: 1, name: 'tmp', type: 'folder', parentId: 10, orderNum: 10000 },
        { id: 2, name: 'doc1', type: 'file', parentId: 10, orderNum: 20000 },
    ]
    assert.equal(estimateInsertOrderNum(docs, 10), 15000)

    const onlyFiles = [
        { id: 2, name: 'doc1', type: 'file', parentId: 10, orderNum: 10000 },
    ]
    assert.equal(estimateInsertOrderNum(onlyFiles, 10), 0)

    const onlyFolders = [
        { id: 1, name: 'tmp', type: 'folder', parentId: 10, orderNum: 10000 },
    ]
    assert.equal(estimateInsertOrderNum(onlyFolders, 10), 20000)
})

test('resolveInlineCreateInsertAfterId targets last visible descendant of last sibling folder', () => {
    const docs = [
        { id: 10, name: 'parent', type: 'folder', parentId: null, orderNum: 10000 },
        { id: 11, name: 'tmp', type: 'folder', parentId: 10, orderNum: 10000 },
        { id: 12, name: 'inside-tmp', type: 'file', parentId: 11, orderNum: 10000 },
        { id: 13, name: 'doc1', type: 'file', parentId: 10, orderNum: 20000 },
    ]
    assert.equal(resolveInlineCreateInsertAfterId(docs, new Set([10]), 10), 11)
    assert.equal(resolveInlineCreateInsertAfterId(docs, new Set([10, 11]), 10), 12)
    assert.equal(resolveInlineCreateInsertAfterId(docs, new Set([10]), 11), 11)
    assert.equal(resolveInlineCreateInsertAfterId([docs[3]], new Set(), null), null)
})

test('partitionFoldersFirst keeps folders before files while preserving relative order', () => {
    const items = [
        { id: 1, name: 'f1', type: 'file', parentId: null, orderNum: 1 },
        { id: 2, name: 'd1', type: 'folder', parentId: null, orderNum: 2 },
        { id: 3, name: 'f2', type: 'file', parentId: null, orderNum: 3 },
        { id: 4, name: 'd2', type: 'folder', parentId: null, orderNum: 4 },
    ]
    assert.deepEqual(partitionFoldersFirst(items).map(i => i.id), [2, 4, 1, 3])
})

test('resolveConstrainedDropTarget prevents folder after file and file before folder', () => {
    const docs = [
        { id: 1, name: 'd1', type: 'folder', parentId: null, orderNum: 10000 },
        { id: 2, name: 'd2', type: 'folder', parentId: null, orderNum: 20000 },
        { id: 3, name: 'f1', type: 'file', parentId: null, orderNum: 30000 },
        { id: 4, name: 'f2', type: 'file', parentId: null, orderNum: 40000 },
    ]
    // 拖文件夹 d1 到文档 f2 后面 -> 归位到最后一个文件夹 d2 后面
    const folderToFile = resolveConstrainedDropTarget(docs, 'folder', docs[3], 'after', new Set([1]))
    assert.equal(folderToFile.targetDoc.id, 2)
    assert.equal(folderToFile.position, 'after')

    // 拖文档 f2 到文件夹 d1 前面 -> 归位到第一个文档 f1 前面
    const fileToFolder = resolveConstrainedDropTarget(docs, 'file', docs[0], 'before', new Set([4]))
    assert.equal(fileToFolder.targetDoc.id, 3)
    assert.equal(fileToFolder.position, 'before')
})
