export type ImageAlign = 'left' | 'center' | 'right'
export type ImageWidthValue = number | `${number}%` | null

const MIN_PIXEL_WIDTH = 50
const MIN_PERCENT_WIDTH = 10
const MAX_PERCENT_WIDTH = 100

/**
 * 规范化图片宽度值：支持百分比（如 "100%"、"50%"）和像素值（如 600、"600px"）。
 * 空字符串或非法输入返回 null（代表原始尺寸）。
 */
export function normalizeImageWidth(raw: unknown): ImageWidthValue {
    if (raw === null || raw === undefined) return null

    if (typeof raw === 'number') {
        if (!Number.isFinite(raw) || raw <= 0) return null
        return Math.max(MIN_PIXEL_WIDTH, Math.round(raw))
    }

    const text = String(raw).trim()
    if (!text) return null

    const percentMatch = text.match(/^(\d+(?:\.\d+)?)\s*%$/)
    if (percentMatch) {
        const parsed = Math.round(Number(percentMatch[1]))
        if (!Number.isFinite(parsed) || parsed <= 0) return null
        const clamped = Math.min(MAX_PERCENT_WIDTH, Math.max(MIN_PERCENT_WIDTH, parsed))
        return `${clamped}%`
    }

    const pxMatch = text.match(/^(\d+(?:\.\d+)?)\s*(?:px)?$/i)
    if (pxMatch) {
        const parsed = Math.round(Number(pxMatch[1]))
        if (!Number.isFinite(parsed) || parsed <= 0) return null
        return Math.max(MIN_PIXEL_WIDTH, parsed)
    }

    return null
}

/**
 * 规范化图片对齐方式，默认或非法值统一回退为 'left'。
 */
export function normalizeImageAlign(raw: unknown): ImageAlign {
    if (typeof raw !== 'string') return 'left'
    const normalized = raw.trim().toLowerCase()
    if (normalized === 'center' || normalized === 'right' || normalized === 'left') {
        return normalized
    }
    return 'left'
}

/**
 * 判断宽度是否为百分比字符串。
 */
export function isPercentImageWidth(width: ImageWidthValue): width is `${number}%` {
    return typeof width === 'string' && width.endsWith('%')
}

/**
 * 从 style 属性中解析对齐方式，兼容外部导入的 HTML 图片。
 */
export function parseAlignFromStyle(styleText: string | null | undefined): ImageAlign | null {
    if (!styleText) return null
    const lower = styleText.toLowerCase()
    const hasAutoLeft = /margin-left\s*:\s*auto/.test(lower)
    const hasAutoRight = /margin-right\s*:\s*auto/.test(lower)
    if (hasAutoLeft && hasAutoRight) return 'center'
    if (hasAutoLeft && /margin-right\s*:\s*0/.test(lower)) return 'right'
    if (/margin\s*:\s*[^;]*\bauto\b/.test(lower)) return 'center'
    return null
}

/**
 * 生成用于 HTML 渲染/序列化的内联 style，确保预览页与导出场景下宽高与对齐一致。
 */
export function buildImageInlineStyle(width: ImageWidthValue, align: ImageAlign): string {
    const parts: string[] = []
    if (isPercentImageWidth(width)) {
        parts.push(`width: ${width}`)
    }
    if (align === 'center') {
        parts.push('display: block', 'margin-left: auto', 'margin-right: auto')
    } else if (align === 'right') {
        parts.push('display: block', 'margin-left: auto', 'margin-right: 0')
    }
    return parts.join('; ')
}

/**
 * 将图片节点属性序列化为 Markdown 或 HTML。
 * 当 width 为空且为默认左对齐时，输出标准 Markdown 图片语法；否则输出带属性的 HTML <img>。
 */
export function serializeResizableImageMarkdown(attrs: {
    src?: string
    alt?: string
    title?: string
    width?: unknown
    align?: unknown
}): string {
    const src = attrs.src || ''
    const alt = attrs.alt || ''
    const title = attrs.title || ''
    const width = normalizeImageWidth(attrs.width)
    const align = normalizeImageAlign(attrs.align)

    const escapeAttr = (value: string) =>
        String(value)
            .replace(/&/g, '&amp;')
            .replace(/"/g, '&quot;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')

    if (width || align !== 'left') {
        const attrParts: string[] = [
            `src="${escapeAttr(src)}"`,
            `alt="${escapeAttr(alt)}"`,
        ]
        if (title) {
            attrParts.push(`title="${escapeAttr(title)}"`)
        }
        if (width) {
            attrParts.push(`width="${escapeAttr(String(width))}"`)
        }
        if (align !== 'left') {
            attrParts.push(`data-align="${align}"`)
        }
        const inlineStyle = buildImageInlineStyle(width, align)
        if (inlineStyle) {
            attrParts.push(`style="${escapeAttr(inlineStyle)}"`)
        }
        return `<img ${attrParts.join(' ')} />`
    }

    const escapedAlt = String(alt).replace(/\]/g, '\\]')
    const escapedSrc = String(src).replace(/\)/g, '\\)')
    const escapedTitle = String(title).replace(/"/g, '\\"')
    return `![${escapedAlt}](${escapedSrc}${title ? ` "${escapedTitle}"` : ''})`
}
