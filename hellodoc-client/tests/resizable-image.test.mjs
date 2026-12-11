import { test } from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'esbuild'

const result = await build({
    entryPoints: ['src/components/editor/resizableImageUtils.ts'],
    bundle: true,
    format: 'esm',
    platform: 'node',
    write: false,
})

const {
    normalizeImageWidth,
    normalizeImageAlign,
    parseAlignFromStyle,
    buildImageInlineStyle,
    serializeResizableImageMarkdown,
} = await import('data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].contents).toString('base64'))

test('normalizeImageWidth 支持像素、百分比与边界收敛', () => {
    assert.equal(normalizeImageWidth('100%'), '100%')
    assert.equal(normalizeImageWidth('50%'), '50%')
    assert.equal(normalizeImageWidth('120%'), '100%')
    assert.equal(normalizeImageWidth('5%'), '10%')
    assert.equal(normalizeImageWidth(640), 640)
    assert.equal(normalizeImageWidth('640px'), 640)
    assert.equal(normalizeImageWidth('640'), 640)
    assert.equal(normalizeImageWidth(20), 50)
    assert.equal(normalizeImageWidth(''), null)
    assert.equal(normalizeImageWidth('invalid'), null)
    assert.equal(normalizeImageWidth(null), null)
})

test('normalizeImageAlign 与 parseAlignFromStyle 正确识别左中右对齐', () => {
    assert.equal(normalizeImageAlign('center'), 'center')
    assert.equal(normalizeImageAlign('RIGHT'), 'right')
    assert.equal(normalizeImageAlign('unknown'), 'left')
    assert.equal(parseAlignFromStyle('display: block; margin-left: auto; margin-right: auto;'), 'center')
    assert.equal(parseAlignFromStyle('display: block; margin-left: auto; margin-right: 0;'), 'right')
    assert.equal(parseAlignFromStyle('width: 100%'), null)
})

test('serializeResizableImageMarkdown 在原始尺寸且左对齐时输出标准 Markdown', () => {
    assert.equal(
        serializeResizableImageMarkdown({ src: '/img/a.png', alt: '架构图', title: '说明', width: null, align: 'left' }),
        '![架构图](/img/a.png "说明")',
    )
})

test('serializeResizableImageMarkdown 支持百分比铺满与对齐持久化', () => {
    assert.equal(
        serializeResizableImageMarkdown({ src: '/img/a.png', alt: '架构图', width: '100%', align: 'left' }),
        '<img src="/img/a.png" alt="架构图" width="100%" style="width: 100%" />',
    )
    assert.equal(
        serializeResizableImageMarkdown({ src: '/img/a.png', alt: '架构图', width: '50%', align: 'center' }),
        '<img src="/img/a.png" alt="架构图" width="50%" data-align="center" style="width: 50%; display: block; margin-left: auto; margin-right: auto" />',
    )
    assert.equal(
        serializeResizableImageMarkdown({ src: '/img/a.png', alt: '架构图', width: 480, align: 'right' }),
        '<img src="/img/a.png" alt="架构图" width="480" data-align="right" style="display: block; margin-left: auto; margin-right: 0" />',
    )
})

test('buildImageInlineStyle 生成合法内联样式', () => {
    assert.equal(buildImageInlineStyle(null, 'left'), '')
    assert.equal(buildImageInlineStyle('75%', 'left'), 'width: 75%')
    assert.equal(buildImageInlineStyle(null, 'center'), 'display: block; margin-left: auto; margin-right: auto')
})
