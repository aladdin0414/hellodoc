import { Extension, Node, getHTMLFromFragment, mergeAttributes } from '@tiptap/core'
import { Fragment } from '@tiptap/pm/model'
import { sinkListItem } from '@tiptap/pm/schema-list'
import { TextSelection } from '@tiptap/pm/state'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import type { EditorView } from '@tiptap/pm/view'
import { Text } from '@tiptap/extension-text'
import HardBreak from '@tiptap/extension-hard-break'
import { Paragraph } from '@tiptap/extension-paragraph'
import { Heading } from '@tiptap/extension-heading'
import { BulletList, OrderedList } from '@tiptap/extension-list'
import Highlight from '@tiptap/extension-highlight'
import { Table } from '@tiptap/extension-table'
import { InlineMath, BlockMath } from '@tiptap/extension-mathematics'
import { defaultMarkdownSerializer } from 'prosemirror-markdown'
import markdownItMark from 'markdown-it-mark'
import markdownItMath from 'markdown-it-math'
import { chineseBoldPlugin } from '../../../markdown/plugins/chineseBold'

export const ChineseBoldCompatibility = Extension.create({
    name: 'chineseBoldCompatibility',
    addStorage() {
        return { markdown: { parse: { setup: chineseBoldPlugin } } }
    },
})

// Escape literal Markdown and HTML entities so text survives a save/load round trip.
export const PlainTextMarkdownText = Text.extend({
    addStorage() {
        return {
            markdown: {
                serialize(state: any, node: any) {
                    const rawText = (node.text || '')
                        .replace(/&/g, '&amp;')
                        .replace(/</g, '&lt;')
                        .replace(/>/g, '&gt;')
                    state.text(rawText)
                },
            },
        }
    },
})

// 覆盖 hardBreak 节点的 markdown 序列化，避免输出 "\\\n"
export const PlainTextMarkdownHardBreak = HardBreak.extend({
    addStorage() {
        return {
            markdown: {
                serialize(state: any) {
                    state.write('\n')
                },
            },
        }
    },
})

const serializeAlignedBlock = (
    fallbackSerialize: (state: any, node: any, parent?: any, index?: any) => void
) => (state: any, node: any, parent?: any, index?: any) => {
    const textAlign = node?.attrs?.textAlign
    if (!textAlign) {
        fallbackSerialize(state, node, parent, index)
        return
    }

    const html = getHTMLFromFragment(Fragment.from(node), node.type.schema)
    state.write(html)
    state.closeBlock(node)
}

const fallbackParagraphSerialize = defaultMarkdownSerializer.nodes.paragraph
    ?? ((state: any, node: any) => {
        state.renderInline(node)
        state.closeBlock(node)
    })

const fallbackHeadingSerialize = defaultMarkdownSerializer.nodes.heading
    ?? ((state: any, node: any) => {
        state.write(`${'#'.repeat(node.attrs?.level || 1)} `)
        state.renderInline(node)
        state.closeBlock(node)
    })

export const MarkdownParagraph = Paragraph.extend({
    addStorage() {
        return {
            markdown: {
                serialize: serializeAlignedBlock(fallbackParagraphSerialize),
            },
        }
    },
})

export const MarkdownHeading = Heading.extend({
    addStorage() {
        return {
            markdown: {
                serialize: serializeAlignedBlock(fallbackHeadingSerialize),
            },
        }
    },
})

const hasFormattedList = (node: any) => {
    let found = node.type.name === 'orderedList' && !!node.attrs.listFormat
    node.descendants((child: any) => {
        if (child.type.name === 'orderedList' && child.attrs.listFormat) found = true
        return !found
    })
    return found
}

const serializeListAsHtml = (state: any, node: any) => {
    state.write(getHTMLFromFragment(Fragment.from(node), node.type.schema))
    state.closeBlock(node)
}

export const MarkdownBulletList = BulletList.extend({
    addStorage() {
        return {
            markdown: {
                serialize: (state: any, node: any) => {
                    if (hasFormattedList(node)) return serializeListAsHtml(state, node)
                    return state.renderList(node, '  ', () => '- ')
                },
                parse: {},
            },
        }
    },
})

export const MarkdownOrderedList = OrderedList.extend({
    addAttributes() {
        return {
            ...this.parent?.(),
            listFormat: {
                default: null,
                parseHTML: element => ['decimal', 'paren', 'mixed', 'outline', 'circle'].includes(element.getAttribute('data-list-format') || '')
                    ? element.getAttribute('data-list-format') : null,
                renderHTML: attributes => attributes.listFormat ? { 'data-list-format': attributes.listFormat } : {},
            },
        }
    },
    addStorage() {
        return {
            markdown: {
                serialize(state: any, node: any, parent: any, index: number) {
                    if (hasFormattedList(node)) return serializeListAsHtml(state, node)
                    const start = node.attrs.start || 1
                    const width = String(start + node.childCount - 1).length
                    let adjacent = 0
                    while (index - adjacent > 0 && parent.child(index - adjacent - 1).type === node.type) adjacent++
                    const separator = adjacent % 2 ? ') ' : '. '
                    state.renderList(node, state.repeat(' ', width + 2), (i: number) => {
                        const value = String(start + i)
                        return state.repeat(' ', width - value.length) + value + separator
                    })
                },
                parse: {},
            },
        }
    },
})

export const MarkdownHighlight = Highlight.extend({
    addStorage() {
        return {
            markdown: {
                serialize: {
                    open(_state: any, mark: any) {
                        const color = mark?.attrs?.color
                        if (color) {
                            const safeColor = escapeHtmlAttribute(String(color))
                            return `<mark data-color="${safeColor}" style="background-color: ${safeColor}; color: inherit">`
                        }
                        return '=='
                    },
                    close(_state: any, mark: any) {
                        return mark?.attrs?.color ? '</mark>' : '=='
                    },
                    expelEnclosingWhitespace: true,
                },
                parse: {
                    setup(markdownit: any) {
                        markdownit.use(markdownItMark)
                    },
                },
            },
        }
    },
})

const CALLOUT_MARKDOWN_SETUP_KEY = '__hellodoc_callout_markdown_setup__'
export type CalloutType = 'note' | 'tip' | 'important' | 'warning'

const normalizeCalloutType = (raw: string | null | undefined): CalloutType => {
    const lower = String(raw || '').trim().toLowerCase()
    if (lower === 'tip') return 'tip'
    if (lower === 'important') return 'important'
    if (lower === 'warning' || lower === 'warn' || lower === 'caution') return 'warning'
    return 'note'
}

// 解析标准 GFM Alert 语法 (> [!NOTE] / [!TIP] / [!IMPORTANT] / [!WARNING]) 为 CalloutBlock
const setupCalloutMarkdownParser = (markdownit: any) => {
    if (markdownit[CALLOUT_MARKDOWN_SETUP_KEY]) return

    markdownit.core.ruler.after('block', 'hellodoc_callout', (state: any) => {
        const tokens = state.tokens
        for (let i = 0; i < tokens.length; i++) {
            if (tokens[i].type !== 'blockquote_open') continue
            const openIdx = i
            const targetLevel = tokens[i].level
            let closeIdx = -1
            for (let j = openIdx + 1; j < tokens.length; j++) {
                if (tokens[j].type === 'blockquote_close' && tokens[j].level === targetLevel) {
                    closeIdx = j
                    break
                }
            }
            if (closeIdx === -1 || openIdx + 3 >= closeIdx) continue

            const firstOpen = tokens[openIdx + 1]
            const firstInline = tokens[openIdx + 2]
            const firstClose = tokens[openIdx + 3]
            if (
                firstOpen?.type !== 'paragraph_open' ||
                firstInline?.type !== 'inline' ||
                firstClose?.type !== 'paragraph_close'
            ) {
                continue
            }

            const match = String(firstInline.content || '').match(
                /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\](?:[ \t]*\r?\n([\s\S]*)|[ \t]*)$/i
            )
            if (!match) continue

            const calloutType = normalizeCalloutType(match[1])
            const remainingText = (match[2] ?? '').trimStart()

            tokens[openIdx].type = 'callout_open'
            tokens[openIdx].tag = 'div'
            tokens[openIdx].attrSet('data-callout', calloutType)
            tokens[closeIdx].type = 'callout_close'
            tokens[closeIdx].tag = 'div'

            const hasMoreBlocks = closeIdx - openIdx > 4
            if (!remainingText && hasMoreBlocks) {
                tokens.splice(openIdx + 1, 3)
            } else {
                firstInline.content = remainingText
            }
        }
    })

    markdownit[CALLOUT_MARKDOWN_SETUP_KEY] = true
}

export const CalloutBlock = Node.create({
    name: 'calloutBlock',
    group: 'block',
    content: 'block+',
    defining: true,

    addAttributes() {
        return {
            calloutType: {
                default: 'note',
                parseHTML: (element: HTMLElement) => normalizeCalloutType(element.getAttribute('data-callout')),
                renderHTML: (attributes: Record<string, any>) => ({
                    'data-callout': normalizeCalloutType(attributes.calloutType),
                }),
            },
        }
    },

    parseHTML() {
        return [{ tag: 'div[data-callout]' }]
    },

    renderHTML({ HTMLAttributes }) {
        const type = normalizeCalloutType(HTMLAttributes['data-callout'] || HTMLAttributes.calloutType)
        return [
            'div',
            mergeAttributes(HTMLAttributes, {
                'data-callout': type,
                class: `editor-callout editor-callout--${type}`,
            }),
            0,
        ]
    },

    addStorage() {
        return {
            markdown: {
                serialize(state: any, node: any) {
                    const type = normalizeCalloutType(node.attrs?.calloutType).toUpperCase()
                    state.wrapBlock('> ', null, node, () => {
                        state.write(`[!${type}]\n`)
                        state.renderContent(node)
                    })
                },
                parse: {
                    setup(markdownit: any) {
                        setupCalloutMarkdownParser(markdownit)
                    },
                },
            },
        }
    },
})

export const DetailsSummary = Node.create({
    name: 'detailsSummary',
    content: 'inline*',
    defining: true,
    selectable: false,

    parseHTML() {
        return [{ tag: 'summary' }]
    },

    renderHTML({ HTMLAttributes }) {
        return ['summary', mergeAttributes(HTMLAttributes, { class: 'editor-details-summary' }), 0]
    },
})

export const DetailsBlock = Node.create({
    name: 'detailsBlock',
    group: 'block',
    content: 'detailsSummary block+',
    defining: true,

    addAttributes() {
        return {
            open: {
                default: true,
                parseHTML: (element: HTMLElement) => element.hasAttribute('open') || element.getAttribute('data-open') !== 'false',
                renderHTML: (attributes: Record<string, any>) => (attributes.open !== false ? { open: '' } : {}),
            },
        }
    },

    parseHTML() {
        return [{ tag: 'details' }]
    },

    renderHTML({ HTMLAttributes }) {
        return ['details', mergeAttributes(HTMLAttributes, { class: 'editor-details' }), 0]
    },

    addKeyboardShortcuts() {
        return {
            Enter: () => {
                const { state, view } = this.editor
                const { $from } = state.selection
                if ($from.parent.type.name !== 'detailsSummary') return false
                for (let d = $from.depth; d > 0; d--) {
                    if ($from.node(d).type.name === 'detailsBlock') {
                        const detailsNode = $from.node(d)
                        const detailsPos = $from.before(d)
                        const summaryNode = detailsNode.firstChild
                        if (!summaryNode) return false
                        const afterSummaryPos = detailsPos + 1 + summaryNode.nodeSize
                        const tr = state.tr
                        if (detailsNode.childCount > 1) {
                            tr.setSelection(TextSelection.near(tr.doc.resolve(afterSummaryPos + 1)))
                        } else {
                            const paragraphType = state.schema.nodes.paragraph
                            if (!paragraphType) return false
                            const p = paragraphType.create()
                            tr.insert(afterSummaryPos, p)
                            tr.setSelection(TextSelection.near(tr.doc.resolve(afterSummaryPos + 1)))
                        }
                        view.dispatch(tr.scrollIntoView())
                        return true
                    }
                }
                return false
            },
        }
    },

    addStorage() {
        return {
            markdown: {
                serialize(state: any, node: any) {
                    const openAttr = node.attrs?.open !== false ? ' open' : ''
                    const summaryNode = node.firstChild
                    const summaryHtml = summaryNode
                        ? getHTMLFromFragment(Fragment.from(summaryNode), node.type.schema)
                        : '<summary></summary>'
                    state.write(`<details${openAttr}>\n${summaryHtml}\n\n`)
                    for (let i = 1; i < node.childCount; i++) {
                        state.render(node.child(i), node, i)
                    }
                    state.ensureNewLine()
                    state.write('</details>')
                    state.closeBlock(node)
                },
                parse: {},
            },
        }
    },
})

const MATH_MARKDOWN_SETUP_KEY = '__hellodoc_math_markdown_setup__'

const escapeHtmlAttribute = (value: string) => value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')

const setupMathMarkdownParser = (markdownit: any) => {
    if (markdownit[MATH_MARKDOWN_SETUP_KEY]) return

    markdownit.use(markdownItMath, {
        inlineOpen: '$',
        inlineClose: '$',
        blockOpen: '$$',
        blockClose: '$$',
        inlineRenderer: (latex: string) => `<span data-type="inline-math" data-latex="${escapeHtmlAttribute(latex)}"></span>`,
        blockRenderer: (latex: string) => `<div data-type="block-math" data-latex="${escapeHtmlAttribute(latex)}"></div>`,
    })

    markdownit[MATH_MARKDOWN_SETUP_KEY] = true
}

const parseBooleanAttribute = (value: string | null) => {
    if (value === null) return false
    const normalized = value.trim().toLowerCase()
    return normalized === '' || normalized === 'true' || normalized === '1' || normalized === 'controls'
}

export const MarkdownInlineMath = InlineMath.extend({
    addStorage() {
        return {
            markdown: {
                serialize(state: any, node: any) {
                    const latex = String(node?.attrs?.latex || '')
                    state.write(`$${latex}$`)
                },
                parse: {
                    setup(markdownit: any) {
                        setupMathMarkdownParser(markdownit)
                    },
                },
            },
        }
    },
})

export const MarkdownBlockMath = BlockMath.extend({
    addStorage() {
        return {
            markdown: {
                serialize(state: any, node: any) {
                    const latex = String(node?.attrs?.latex || '')
                    state.write('$$')
                    state.ensureNewLine()
                    state.write(latex)
                    state.ensureNewLine()
                    state.write('$$')
                    state.closeBlock(node)
                },
                parse: {
                    setup(markdownit: any) {
                        setupMathMarkdownParser(markdownit)
                    },
                },
            },
        }
    },
})

export const MarkdownVideo = Node.create({
    name: 'markdownVideo',
    group: 'block',
    atom: true,
    selectable: true,
    draggable: true,

    addAttributes() {
        return {
            src: {
                default: null,
                parseHTML: (element: HTMLElement) => {
                    const src = element.getAttribute('src')
                    if (src) return src
                    return element.querySelector('source')?.getAttribute('src') || null
                },
            },
            controls: {
                default: true,
                parseHTML: (element: HTMLElement) => parseBooleanAttribute(element.getAttribute('controls')),
            },
            autoplay: {
                default: false,
                parseHTML: (element: HTMLElement) => parseBooleanAttribute(element.getAttribute('autoplay')),
            },
            loop: {
                default: false,
                parseHTML: (element: HTMLElement) => parseBooleanAttribute(element.getAttribute('loop')),
            },
            muted: {
                default: false,
                parseHTML: (element: HTMLElement) => parseBooleanAttribute(element.getAttribute('muted')),
            },
            poster: {
                default: null,
                parseHTML: (element: HTMLElement) => element.getAttribute('poster'),
            },
            width: {
                default: null,
                parseHTML: (element: HTMLElement) => element.getAttribute('width'),
            },
            height: {
                default: null,
                parseHTML: (element: HTMLElement) => element.getAttribute('height'),
            },
        }
    },

    parseHTML() {
        return [
            {
                tag: 'video',
            },
        ]
    },

    renderHTML({ HTMLAttributes }) {
        const normalizedAttrs: Record<string, string> = {}

        Object.entries(HTMLAttributes).forEach(([key, value]) => {
            if (value === null || value === undefined || value === false || value === '') return
            if (value === true) {
                normalizedAttrs[key] = ''
                return
            }
            normalizedAttrs[key] = String(value)
        })

        return ['video', mergeAttributes(normalizedAttrs)]
    },

    addStorage() {
        return {
            markdown: {
                serialize(state: any, node: any) {
                    const attrs = node?.attrs || {}
                    const attrMap: Record<string, string | boolean | null | undefined> = {
                        src: attrs.src,
                        controls: attrs.controls,
                        autoplay: attrs.autoplay,
                        loop: attrs.loop,
                        muted: attrs.muted,
                        poster: attrs.poster,
                        width: attrs.width,
                        height: attrs.height,
                    }

                    const attrText = Object.entries(attrMap)
                        .filter(([, value]) => value !== null && value !== undefined && value !== false && value !== '')
                        .map(([key, value]) => {
                            if (value === true) return key
                            return `${key}="${escapeHtmlAttribute(String(value))}"`
                        })
                        .join(' ')

                    state.write(`<video${attrText ? ` ${attrText}` : ''}></video>`)
                    state.closeBlock(node)
                },
            },
        }
    },
})

function hasSpan(node: any) {
    return node.attrs.colspan > 1 || node.attrs.rowspan > 1;
}

function isMarkdownSerializable(node: any) {
    const rows: any[] = [];
    node.forEach((row: any) => rows.push(row));
    if (rows.length === 0) return true;

    const firstRow = rows[0];
    const bodyRows = rows.slice(1);

    const isComplex = (n: any) => {
        if (n.childCount > 1) return true;
        if (n.firstChild && n.firstChild.type.name !== 'paragraph') return true;
        let unsafe = false;
        n.descendants((child: any) => {
            if (child.type.name === 'hardBreak' || (child.isText && child.marks.some((mark: any) => mark.type.name === 'code') && child.text?.includes('|'))) unsafe = true;
            return !unsafe;
        });
        return unsafe;
    };

    const hasCustomWidth = (n: any) => n.attrs.colwidth && n.attrs.colwidth.some((w: number) => w > 0);

    // 第一行必须全是 header，无 span，无复杂内容，无自定义宽度
    for (let i = 0; i < firstRow.childCount; i++) {
        const cell = firstRow.child(i);
        if (cell.type.name !== 'tableHeader' || hasSpan(cell) || isComplex(cell) || hasCustomWidth(cell)) {
            return false;
        }
    }

    // 后续行必须全是 cell，无 span，无复杂内容，无自定义宽度
    for (const row of bodyRows) {
        for (let i = 0; i < row.childCount; i++) {
            const cell = row.child(i);
            if (cell.type.name !== 'tableCell' || hasSpan(cell) || isComplex(cell) || hasCustomWidth(cell)) {
                return false;
            }
        }
    }

    return true;
}

export const SmartMarkdownTable = Table.extend({
    addStorage() {
        return {
            markdown: {
                serialize(state: any, node: any) {
                    if (!isMarkdownSerializable(node)) {
                        const html = getHTMLFromFragment(Fragment.from(node), node.type.schema);
                        state.write(html);
                        state.ensureNewLine();
                        state.closeBlock(node);
                        return;
                    }

                    state.inTable = true;
                    node.forEach((row: any, _p: any, i: number) => {
                        state.write('| ');
                        row.forEach((col: any, _p: any, j: number) => {
                            if (j) {
                                state.write(' | ');
                            }
                            const cellContent = col.firstChild;
                            if (cellContent && cellContent.textContent.trim()) {
                                state.renderInline(cellContent);
                            }
                        });
                        state.write(' |');
                        state.ensureNewLine();
                        if (i === 0) {
                            const delimiterRow = Array.from({ length: row.childCount })
                                .map(() => '---')
                                .join(' | ');
                            state.write(`| ${delimiterRow} |`);
                            state.ensureNewLine();
                        }
                    });
                    state.closeBlock(node);
                    state.inTable = false;
                },
            },
        };
    },
    addProseMirrorPlugins() {
        const parentPlugins = this.parent?.() ?? [];
        const cellMinWidth = this.options.cellMinWidth || 25;
        const syncTableColWidths = (view: EditorView) => {
            view.state.doc.descendants((node, pos) => {
                if (node.type.name !== 'table') return true;
                const dom = view.nodeDOM(pos) as HTMLElement | null;
                if (!dom) return false;
                const tableEl = dom.tagName === 'TABLE' ? dom : dom.querySelector('table');
                const colgroup = tableEl?.querySelector('colgroup');
                const firstRow = node.firstChild;
                if (!colgroup || !firstRow) return false;

                const cols = Array.from(colgroup.children) as HTMLElement[];
                let colIndex = 0;
                for (let i = 0; i < firstRow.childCount; i += 1) {
                    const cell = firstRow.child(i);
                    const colspan = Number(cell.attrs.colspan) || 1;
                    const colwidth = Array.isArray(cell.attrs.colwidth) ? cell.attrs.colwidth : null;
                    for (let j = 0; j < colspan; j += 1, colIndex += 1) {
                        const colEl = cols[colIndex];
                        if (!colEl) continue;
                        const w = colwidth?.[j];
                        if (w && w > 0) {
                            const targetWidth = `${Math.max(w, cellMinWidth)}px`;
                            if (colEl.style.width !== targetWidth) {
                                colEl.style.width = targetWidth;
                            }
                        } else if (colEl.style.width) {
                            // 清除 @tiptap/extension-table 在撤销 colwidth 后遗留的 <col style="width: ...">
                            colEl.style.width = '';
                            colEl.style.minWidth = `${cellMinWidth}px`;
                        }
                    }
                }
                return false;
            });
        };

        return [
            ...parentPlugins,
            new Plugin({
                key: new PluginKey('smartTableFocusDecoration'),
                props: {
                    decorations(state) {
                        const { $from } = state.selection;
                        const decorations: Decoration[] = [];
                        let activeCellPos: number | null = null;
                        let activeCellSize = 0;

                        for (let depth = $from.depth; depth > 0; depth -= 1) {
                            const node = $from.node(depth);
                            if (
                                activeCellPos === null &&
                                (node.type.name === 'tableCell' || node.type.name === 'tableHeader')
                            ) {
                                activeCellPos = $from.before(depth);
                                activeCellSize = node.nodeSize;
                            }
                            if (node.type.name === 'table') {
                                const tablePos = $from.before(depth);
                                decorations.push(
                                    Decoration.node(tablePos, tablePos + node.nodeSize, {
                                        class: 'is-table-focused',
                                    })
                                );
                                if (activeCellPos !== null) {
                                    decorations.push(
                                        Decoration.node(activeCellPos, activeCellPos + activeCellSize, {
                                            class: 'is-active-cell',
                                        })
                                    );
                                }
                                return DecorationSet.create(state.doc, decorations);
                            }
                        }
                        return DecorationSet.empty;
                    },
                },
            }),
            new Plugin({
                key: new PluginKey('smartTableColWidthSync'),
                view() {
                    let pendingFocusRestore = false;
                    return {
                        update(view, prevState) {
                            if (!prevState.doc.eq(view.state.doc)) {
                                syncTableColWidths(view);
                            }
                            const prevResize = prevState.plugins
                                .find(p => (p as any).key?.startsWith('tableColumnResizing'))
                                ?.getState(prevState) as { dragging?: unknown } | undefined;
                            const currResize = view.state.plugins
                                .find(p => (p as any).key?.startsWith('tableColumnResizing'))
                                ?.getState(view.state) as { dragging?: unknown } | undefined;

                            // 拖拽结束松开鼠标后恢复编辑器焦点，确保紧接着按 Ctrl/Cmd+Z 可直接撤销
                            if (prevResize?.dragging && !currResize?.dragging) {
                                pendingFocusRestore = true;
                            }
                            if (pendingFocusRestore) {
                                pendingFocusRestore = false;
                                const activeTag = document.activeElement?.tagName;
                                const isExternalInput =
                                    activeTag === 'INPUT' || activeTag === 'TEXTAREA' || activeTag === 'SELECT';
                                if (!isExternalInput && !view.hasFocus()) {
                                    view.focus();
                                }
                            }
                        },
                    };
                },
            }),
        ];
    },
});

// 有序列表（未指定多级编号格式）缩进生成下一级列表时，默认转为无序列表
const sinkListItemWithBulletDefault = (editor: any) => {
    return editor.commands.command(({ state, dispatch }: { state: any; dispatch: any }) => {
        const listItemType = state.schema.nodes.listItem
        const bulletListType = state.schema.nodes.bulletList
        if (!listItemType) return false

        const { $from } = state.selection
        let listItemDepth = -1
        for (let d = $from.depth; d > 0; d--) {
            if ($from.node(d).type === listItemType) {
                listItemDepth = d
                break
            }
        }

        let prevItemPos = -1
        if (listItemDepth >= 2 && bulletListType) {
            const parentListDepth = listItemDepth - 1
            const parentList = $from.node(parentListDepth)
            const itemIndex = $from.index(parentListDepth)
            if (parentList.type.name === 'orderedList' && !parentList.attrs.listFormat && itemIndex > 0) {
                const prevItem = parentList.child(itemIndex - 1)
                const prevLastChild = prevItem.lastChild
                const hasSubList =
                    prevLastChild?.type.name === 'orderedList' || prevLastChild?.type.name === 'bulletList'
                if (!hasSubList) {
                    prevItemPos = $from.posAtIndex(itemIndex - 1, parentListDepth)
                }
            }
        }

        const sinkCommand = sinkListItem(listItemType)
        if (prevItemPos < 0 || !dispatch) {
            return sinkCommand(state, dispatch)
        }

        return sinkCommand(state, (tr) => {
            const prevItem = tr.doc.nodeAt(prevItemPos)
            const lastChild = prevItem?.lastChild
            if (prevItem && lastChild?.type.name === 'orderedList') {
                const subListPos = prevItemPos + prevItem.nodeSize - 1 - lastChild.nodeSize
                tr.setNodeMarkup(subListPos, bulletListType, {})
            }
            dispatch(tr)
        })
    })
}

export const TabIndentExtension = Extension.create({
    name: 'tabIndent',
    addKeyboardShortcuts() {
        return {
            Tab: () => {
                if (this.editor.isActive('table') || this.editor.isActive('codeBlock')) return false
                if (this.editor.isActive('taskItem')) return this.editor.commands.sinkListItem('taskItem')
                if (this.editor.isActive('listItem')) return sinkListItemWithBulletDefault(this.editor)
                // Leave selections intact and allow keyboard navigation out of the editor.
                if (!this.editor.state.selection.empty) return false
                return this.editor.commands.insertContent({ type: 'text', text: '    ' })
            },
            'Shift-Tab': () => {
                if (this.editor.isActive('table') || this.editor.isActive('codeBlock')) return false
                if (this.editor.isActive('taskItem')) return this.editor.commands.liftListItem('taskItem')
                if (this.editor.isActive('listItem')) return this.editor.commands.liftListItem('listItem')
                return false
            },
        }
    },
})
