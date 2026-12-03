import { Extension } from '@tiptap/core'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import {
    buildSearchRegex,
    findMatchesInText,
    resolveReplacementText,
    type SearchOptions,
} from '../findReplaceUtils'

export interface SearchMatch {
    from: number
    to: number
}

export interface SearchAndReplaceStorage {
    searchTerm: string
    replaceTerm: string
    caseSensitive: boolean
    wholeWord: boolean
    regex: boolean
    regexError: string | null
    results: SearchMatch[]
    currentIndex: number
}

declare module '@tiptap/core' {
    interface Commands<ReturnType> {
        searchAndReplace: {
            setSearchTerm: (searchTerm: string) => ReturnType
            setReplaceTerm: (replaceTerm: string) => ReturnType
            setSearchOptions: (options: Partial<SearchOptions>) => ReturnType
            nextSearchResult: () => ReturnType
            previousSearchResult: () => ReturnType
            replaceCurrent: () => ReturnType
            replaceAll: () => ReturnType
            clearSearch: () => ReturnType
        }
    }
}

export const searchAndReplacePluginKey = new PluginKey('searchAndReplace')

/**
 * 在单个文本块（textblock）内部建立字符偏移量到 ProseMirror 文档位置的映射。
 * 这样可以跨越加粗、斜体、链接等 inline marks 进行连续文本匹配，
 * 同时对 inline atom 节点（如行内公式、硬换行）以占位符隔断，防止误匹配跨节点拼接字符。
 */
function searchTextblock(
    node: ProseMirrorNode,
    blockStartPos: number,
    regex: RegExp
): SearchMatch[] {
    let text = ''
    const posMap: number[] = []

    node.forEach((child, offset) => {
        const childDocPos = blockStartPos + 1 + offset
        if (child.isText && child.text) {
            for (let i = 0; i < child.text.length; i += 1) {
                text += child.text[i]
                posMap.push(childDocPos + i)
            }
        } else if (child.isLeaf) {
            // 使用不可见占位符保留节点边界，避免把公式/换行两侧文字拼在一起
            text += '\uFFFC'
            posMap.push(childDocPos)
        }
    })

    if (!text) return []

    const textMatches = findMatchesInText(text, regex)
    const results: SearchMatch[] = []

    for (const m of textMatches) {
        if (m.start < posMap.length && m.end - 1 < posMap.length) {
            const from = posMap[m.start]
            const endPos = posMap[m.end - 1]
            if (from !== undefined && endPos !== undefined) {
                const to = endPos + 1
                if (from < to) {
                    results.push({ from, to })
                }
            }
        }
    }

    return results
}

function collectSearchResults(
    doc: ProseMirrorNode,
    searchTerm: string,
    options: SearchOptions
): { results: SearchMatch[]; regexError: string | null } {
    const { regex, error } = buildSearchRegex(searchTerm, options)
    if (error || !regex) {
        return { results: [], regexError: error }
    }

    const results: SearchMatch[] = []
    doc.descendants((node, pos) => {
        if (node.isTextblock) {
            const blockMatches = searchTextblock(node, pos, regex)
            if (blockMatches.length > 0) {
                results.push(...blockMatches)
            }
            return false
        }
        return true
    })

    return { results, regexError: null }
}

function buildDecorations(
    doc: ProseMirrorNode,
    results: SearchMatch[],
    currentIndex: number
): DecorationSet {
    if (results.length === 0) {
        return DecorationSet.empty
    }

    const decorations: Decoration[] = []
    for (let i = 0; i < results.length; i += 1) {
        const match = results[i]
        if (!match) continue
        const className =
            i === currentIndex ? 'search-result search-result-current' : 'search-result'
        decorations.push(Decoration.inline(match.from, match.to, { class: className }))
    }

    return DecorationSet.create(doc, decorations)
}

function refreshSearchState(doc: ProseMirrorNode, storage: SearchAndReplaceStorage, keepIndex = false) {
    const { results, regexError } = collectSearchResults(doc, storage.searchTerm, {
        caseSensitive: storage.caseSensitive,
        wholeWord: storage.wholeWord,
        regex: storage.regex,
    })
    storage.results = results
    storage.regexError = regexError

    if (results.length === 0) {
        storage.currentIndex = -1
    } else if (keepIndex && storage.currentIndex >= 0) {
        storage.currentIndex = Math.min(storage.currentIndex, results.length - 1)
    } else {
        storage.currentIndex = 0
    }
}

export const SearchAndReplace = Extension.create<Record<string, never>, SearchAndReplaceStorage>({
    name: 'searchAndReplace',

    addStorage() {
        return {
            searchTerm: '',
            replaceTerm: '',
            caseSensitive: false,
            wholeWord: false,
            regex: false,
            regexError: null,
            results: [],
            currentIndex: -1,
        }
    },

    addCommands() {
        return {
            setSearchTerm:
                (searchTerm: string) =>
                ({ state, dispatch }) => {
                    this.storage.searchTerm = searchTerm
                    refreshSearchState(state.doc, this.storage, false)
                    if (dispatch) {
                        dispatch(state.tr.setMeta(searchAndReplacePluginKey, { updated: true }))
                    }
                    return true
                },

            setReplaceTerm:
                (replaceTerm: string) =>
                () => {
                    this.storage.replaceTerm = replaceTerm
                    return true
                },

            setSearchOptions:
                (options: Partial<SearchOptions>) =>
                ({ state, dispatch }) => {
                    if (typeof options.caseSensitive === 'boolean') {
                        this.storage.caseSensitive = options.caseSensitive
                    }
                    if (typeof options.wholeWord === 'boolean') {
                        this.storage.wholeWord = options.wholeWord
                    }
                    if (typeof options.regex === 'boolean') {
                        this.storage.regex = options.regex
                    }
                    refreshSearchState(state.doc, this.storage, false)
                    if (dispatch) {
                        dispatch(state.tr.setMeta(searchAndReplacePluginKey, { updated: true }))
                    }
                    return true
                },

            nextSearchResult:
                () =>
                ({ state, dispatch }) => {
                    const { results } = this.storage
                    if (results.length === 0) return false
                    this.storage.currentIndex = (this.storage.currentIndex + 1) % results.length
                    if (dispatch) {
                        dispatch(state.tr.setMeta(searchAndReplacePluginKey, { navigate: true }))
                    }
                    return true
                },

            previousSearchResult:
                () =>
                ({ state, dispatch }) => {
                    const { results } = this.storage
                    if (results.length === 0) return false
                    this.storage.currentIndex =
                        (this.storage.currentIndex - 1 + results.length) % results.length
                    if (dispatch) {
                        dispatch(state.tr.setMeta(searchAndReplacePluginKey, { navigate: true }))
                    }
                    return true
                },

            replaceCurrent:
                () =>
                ({ state, dispatch }) => {
                    const { results, currentIndex, replaceTerm, searchTerm, caseSensitive, wholeWord, regex: isRegex } =
                        this.storage
                    if (results.length === 0 || currentIndex < 0 || currentIndex >= results.length) {
                        return false
                    }

                    const target = results[currentIndex]
                    if (!target) return false
                    const { regex } = buildSearchRegex(searchTerm, {
                        caseSensitive,
                        wholeWord,
                        regex: isRegex,
                    })
                    const matchedSlice = state.doc.textBetween(target.from, target.to, '\n', '\uFFFC')
                    const replacement = resolveReplacementText(matchedSlice, replaceTerm, regex, isRegex)

                    if (dispatch) {
                        const tr = state.tr.insertText(replacement, target.from, target.to)
                        tr.setMeta(searchAndReplacePluginKey, { replaced: true })
                        dispatch(tr)
                    }
                    return true
                },

            replaceAll:
                () =>
                ({ state, dispatch }) => {
                    const { results, replaceTerm, searchTerm, caseSensitive, wholeWord, regex: isRegex } =
                        this.storage
                    if (results.length === 0) return false

                    const { regex } = buildSearchRegex(searchTerm, {
                        caseSensitive,
                        wholeWord,
                        regex: isRegex,
                    })

                    if (dispatch) {
                        const tr = state.tr
                        // 从后往前替换，避免前序替换导致后续位置偏移
                        for (let i = results.length - 1; i >= 0; i -= 1) {
                            const match = results[i]
                            if (!match) continue
                            const matchedSlice = state.doc.textBetween(match.from, match.to, '\n', '\uFFFC')
                            const replacement = resolveReplacementText(
                                matchedSlice,
                                replaceTerm,
                                regex,
                                isRegex
                            )
                            tr.insertText(replacement, match.from, match.to)
                        }
                        tr.setMeta(searchAndReplacePluginKey, { replacedAll: true })
                        dispatch(tr)
                    }
                    return true
                },

            clearSearch:
                () =>
                ({ state, dispatch }) => {
                    this.storage.searchTerm = ''
                    this.storage.regexError = null
                    this.storage.results = []
                    this.storage.currentIndex = -1
                    if (dispatch) {
                        dispatch(state.tr.setMeta(searchAndReplacePluginKey, { cleared: true }))
                    }
                    return true
                },
        }
    },

    addProseMirrorPlugins() {
        const storage = this.storage

        return [
            new Plugin({
                key: searchAndReplacePluginKey,
                state: {
                    init: () => DecorationSet.empty,
                    apply(tr, oldDecorations) {
                        const meta = tr.getMeta(searchAndReplacePluginKey)
                        if (tr.docChanged) {
                            refreshSearchState(tr.doc, storage, true)
                            return buildDecorations(tr.doc, storage.results, storage.currentIndex)
                        }
                        if (meta) {
                            return buildDecorations(tr.doc, storage.results, storage.currentIndex)
                        }
                        return oldDecorations
                    },
                },
                props: {
                    decorations(state) {
                        return this.getState(state)
                    },
                },
            }),
        ]
    },
})
