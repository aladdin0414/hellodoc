import { mergeAttributes } from '@tiptap/core'
import { Image } from '@tiptap/extension-image'
import { VueNodeViewRenderer } from '@tiptap/vue-3'
import ResizableImageView from './ResizableImageView.vue'
import {
    buildImageInlineStyle,
    normalizeImageAlign,
    normalizeImageWidth,
    parseAlignFromStyle,
    serializeResizableImageMarkdown,
} from './resizableImageUtils'

// 扩展默认 Image 扩展，增加 width（支持像素与百分比）、align 属性和自定义 NodeView
export const ResizableImage = Image.extend({
    addAttributes() {
        return {
            ...this.parent?.(),
            width: {
                default: null,
                parseHTML: (element: HTMLElement) => {
                    const width = element.getAttribute('width') || element.style.width
                    return normalizeImageWidth(width)
                },
                renderHTML: (attributes: Record<string, any>) => {
                    const width = normalizeImageWidth(attributes.width)
                    if (!width) return {}
                    return { width: String(width) }
                },
            },
            align: {
                default: 'left',
                parseHTML: (element: HTMLElement) => {
                    const dataAlign = element.getAttribute('data-align')
                    if (dataAlign) return normalizeImageAlign(dataAlign)
                    const styleAlign = parseAlignFromStyle(element.getAttribute('style'))
                    return styleAlign || 'left'
                },
                renderHTML: (attributes: Record<string, any>) => {
                    const align = normalizeImageAlign(attributes.align)
                    if (align === 'left') return {}
                    return { 'data-align': align }
                },
            },
        }
    },

    renderHTML({ HTMLAttributes }) {
        const width = normalizeImageWidth(HTMLAttributes.width)
        const align = normalizeImageAlign(HTMLAttributes['data-align'])
        const inlineStyle = buildImageInlineStyle(width, align)
        const attrs = mergeAttributes(
            this.options.HTMLAttributes,
            HTMLAttributes,
            inlineStyle ? { style: inlineStyle } : {},
        )
        return ['img', attrs]
    },

    addNodeView() {
        return VueNodeViewRenderer(ResizableImageView as any)
    },

    addStorage() {
        return {
            markdown: {
                serialize(state: any, node: any) {
                    state.write(serializeResizableImageMarkdown(node?.attrs || {}))
                },
            },
        }
    },
})
