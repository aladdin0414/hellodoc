<script setup lang="ts">
import { ref, computed, watch, onMounted, onUnmounted, nextTick } from 'vue'
import { useI18n } from 'vue-i18n'
import BaseDialog from '../shared/BaseDialog.vue'
import type { Editor } from '@tiptap/vue-3'
import type { CalloutType } from './extensions/custom-extensions'

const props = defineProps<{
    editor?: Editor
    isPlainTextMode: boolean
    isPreviewMode: boolean
    pageMode: string
    paperBgColor?: string
    showPaperColorButton?: boolean
    isExportingWord: boolean
    isImportingWord?: boolean
    isExportingMarkdown: boolean
    canExportMarkdown: boolean
    isFindReplaceVisible?: boolean
}>()

const emit = defineEmits<{
    'update:pageMode': [val: string]
    'togglePlainTextMode': []
    'togglePreviewMode': []
    'toggleFindReplace': []
    'exportWord': []
    'importWord': [file: File]
    'exportMarkdown': []
    'uploadImg': [files: File[], callback: (urls: string[]) => void]
    'update:paperBgColor': [val: string]
}>()

const { t } = useI18n()

// 隐藏文件输入：图片 / Word / 通用附件与视频
const fileInputRef = ref<HTMLInputElement | null>(null)
const attachmentInputRef = ref<HTMLInputElement | null>(null)
const wordFileInputRef = ref<HTMLInputElement | null>(null)

// 统一管理 10 个工具栏下拉菜单
type MenuId =
    | 'heading'
    | 'color'
    | 'moreFormat'
    | 'listFormat'
    | 'align'
    | 'table'
    | 'insert'
    | 'paper'
    | 'pageMode'
    | 'io'

const openMenu = ref<MenuId | null>(null)
const activeTriggerEl = ref<HTMLElement | null>(null)
const popoverElRef = ref<HTMLElement | null>(null)
const popoverStyle = ref<{ top: string; left: string }>({ top: '0px', left: '0px' })

const headingTriggerRef = ref<HTMLElement | null>(null)
const colorTriggerRef = ref<HTMLElement | null>(null)
const moreFormatTriggerRef = ref<HTMLElement | null>(null)
const listFormatTriggerRef = ref<HTMLElement | null>(null)
const alignTriggerRef = ref<HTMLElement | null>(null)
const tableTriggerRef = ref<HTMLElement | null>(null)
const insertTriggerRef = ref<HTMLElement | null>(null)
const paperTriggerRef = ref<HTMLElement | null>(null)
const pageModeTriggerRef = ref<HTMLElement | null>(null)
const ioTriggerRef = ref<HTMLElement | null>(null)

const positionPopover = () => {
    const trigger = activeTriggerEl.value
    if (!trigger || !openMenu.value) return
    const rect = trigger.getBoundingClientRect()
    const popW = popoverElRef.value?.offsetWidth || 220
    const popH = popoverElRef.value?.offsetHeight || 220
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - popW - 12))
    let top = rect.bottom + 6
    if (top + popH > window.innerHeight - 12 && rect.top > popH + 12) {
        top = rect.top - popH - 6
    }
    popoverStyle.value = { top: `${top}px`, left: `${left}px` }
}

const toggleMenu = (menu: MenuId, trigger: HTMLElement | null) => {
    if (openMenu.value === menu) {
        closeDropdowns()
        return
    }
    openMenu.value = menu
    activeTriggerEl.value = trigger
    nextTick(() => positionPopover())
}

const closeDropdowns = () => {
    openMenu.value = null
    activeTriggerEl.value = null
}

// 阻止点击工具栏按钮或下拉浮层导致编辑器失焦丢失选区
const preventFocusLoss = (event: MouseEvent) => {
    const target = event.target as HTMLElement | null
    if (!target) return
    const tag = target.tagName
    if (tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT') {
        event.preventDefault()
    }
}

// 预设色板（与原型一致）
const textColorPresets = [
    { value: '#0f172a', label: '#0f172a' },
    { value: '#ef4444', label: '#ef4444' },
    { value: '#f59e0b', label: '#f59e0b' },
    { value: '#10b981', label: '#10b981' },
    { value: '#2563eb', label: '#2563eb' },
    { value: '#8b5cf6', label: '#8b5cf6' },
]

const bgHighlightPresets = [
    { value: 'transparent', label: '' },
    { value: '#fef08a', label: '#fef08a' },
    { value: '#bbf7d0', label: '#bbf7d0' },
    { value: '#bfdbfe', label: '#bfdbfe' },
    { value: '#fecaca', label: '#fecaca' },
    { value: '#e9d5ff', label: '#e9d5ff' },
]

const paperColorPresets = [
    '#ffffff',
    '#fdfbf7',
    '#f3f8f4',
    '#f4f7fb',
    '#fef9ec',
    '#1c222b',
]

const currentTextColor = ref('#ef4444')
const currentBgHighlight = ref('#fef08a')

// 基础编辑命令
const undo = () => props.editor?.chain().focus().undo().run()
const redo = () => props.editor?.chain().focus().redo().run()
const toggleBold = () => props.editor?.chain().focus().toggleBold().run()
const toggleItalic = () => props.editor?.chain().focus().toggleItalic().run()
const toggleUnderline = () => props.editor?.chain().focus().toggleUnderline().run()
const toggleStrike = () => props.editor?.chain().focus().toggleStrike().run()
const toggleCode = () => props.editor?.chain().focus().toggleCode().run()
const toggleSuperscript = () => {
    props.editor?.chain().focus().toggleSuperscript().run()
    closeDropdowns()
}
const toggleSubscript = () => {
    props.editor?.chain().focus().toggleSubscript().run()
    closeDropdowns()
}
const clearFormatting = () => {
    props.editor?.chain().focus().unsetAllMarks().clearNodes().run()
    closeDropdowns()
}

// 颜色与高亮
const applyTextColor = (color: string) => {
    currentTextColor.value = color
    props.editor?.chain().focus().setColor(color).run()
    closeDropdowns()
}

const resetTextColor = () => {
    props.editor?.chain().focus().unsetColor().run()
    closeDropdowns()
}

const applyBgHighlight = (color: string) => {
    currentBgHighlight.value = color
    if (color === 'transparent') {
        props.editor?.chain().focus().unsetHighlight().run()
    } else {
        props.editor?.chain().focus().setHighlight({ color }).run()
    }
    closeDropdowns()
}

const applyCurrentColorAndHighlight = () => {
    const chain = props.editor?.chain().focus().setColor(currentTextColor.value)
    if (!chain) return
    if (currentBgHighlight.value && currentBgHighlight.value !== 'transparent') {
        chain.setHighlight({ color: currentBgHighlight.value })
    }
    chain.run()
}

// 段落与标题
const currentBlockType = computed(() => {
    if (!props.editor) return 'paragraph'
    for (const level of [1, 2, 3, 4, 5, 6] as const) {
        if (props.editor.isActive('heading', { level })) return `h${level}`
    }
    return 'paragraph'
})

const currentBlockLabel = computed(() => {
    if (currentBlockType.value === 'paragraph') return t('editor.toolbar.paragraph')
    return currentBlockType.value.toUpperCase()
})

const setParagraph = () => {
    props.editor?.chain().focus().clearNodes().setParagraph().run()
    closeDropdowns()
}

const setHeading = (level: 1 | 2 | 3 | 4 | 5 | 6) => {
    props.editor?.chain().focus().setHeading({ level }).run()
    closeDropdowns()
}

// 列表与多级编号格式
const toggleBulletList = () => props.editor?.chain().focus().toggleBulletList().run()
const toggleOrderedList = () => props.editor?.chain().focus().toggleOrderedList().run()
const toggleTaskList = () => props.editor?.chain().focus().toggleTaskList().run()

const activeOrderedListFormat = computed<string | null>(() => {
    const editor = props.editor
    if (!editor || !editor.isActive('orderedList')) return null
    const { $from } = editor.state.selection
    for (let depth = 1; depth <= $from.depth; depth++) {
        const node = $from.node(depth)
        if (node.type.name === 'orderedList') {
            return node.attrs.listFormat || null
        }
    }
    return null
})

const applyOrderedListFormat = (format: string | null) => {
    const editor = props.editor
    if (!editor) return
    if (!editor.isActive('orderedList')) {
        editor.chain().focus().toggleOrderedList().run()
    }
    const { $from } = editor.state.selection
    for (let depth = 1; depth <= $from.depth; depth++) {
        const node = $from.node(depth)
        if (node.type.name === 'orderedList') {
            editor.view.dispatch(
                editor.state.tr.setNodeMarkup($from.before(depth), undefined, {
                    ...node.attrs,
                    listFormat: format,
                })
            )
            editor.commands.focus()
            break
        }
    }
    closeDropdowns()
}

// 对齐方式
const currentAlign = computed<'left' | 'center' | 'right'>(() => {
    if (props.editor?.isActive({ textAlign: 'center' })) return 'center'
    if (props.editor?.isActive({ textAlign: 'right' })) return 'right'
    return 'left'
})

const setAlign = (dir: 'left' | 'center' | 'right') => {
    props.editor?.chain().focus().setTextAlign(dir).run()
    closeDropdowns()
}

// 高频块
const toggleBlockquote = () => props.editor?.chain().focus().toggleBlockquote().run()
const toggleCodeBlock = () => props.editor?.chain().focus().toggleCodeBlock().run()

// + 插入菜单动作
const insertDivider = () => {
    props.editor?.chain().focus().setHorizontalRule().run()
    closeDropdowns()
}

const insertCallout = (type: CalloutType) => {
    const defaultTextMap: Record<CalloutType, string> = {
        note: t('editor.toolbar.calloutDefaultNote'),
        tip: t('editor.toolbar.calloutDefaultTip'),
        important: t('editor.toolbar.calloutDefaultImportant'),
        warning: t('editor.toolbar.calloutDefaultWarning'),
    }
    props.editor
        ?.chain()
        .focus()
        .insertContent({
            type: 'calloutBlock',
            attrs: { calloutType: type },
            content: [
                {
                    type: 'paragraph',
                    content: [{ type: 'text', text: defaultTextMap[type] }],
                },
            ],
        })
        .run()
    closeDropdowns()
}

const insertDetails = () => {
    props.editor
        ?.chain()
        .focus()
        .insertContent({
            type: 'detailsBlock',
            attrs: { open: true },
            content: [
                {
                    type: 'detailsSummary',
                    content: [{ type: 'text', text: t('editor.toolbar.detailsDefaultSummary') }],
                },
                {
                    type: 'paragraph',
                    content: [{ type: 'text', text: t('editor.toolbar.detailsDefaultBody') }],
                },
            ],
        })
        .run()
    closeDropdowns()
}

const mermaidTemplates: Record<'flow' | 'seq' | 'state', string> = {
    flow: 'flowchart LR\n    A[需求评审] --> B[方案设计]\n    B --> C[研发实现]\n    C --> D[测试发布]',
    seq: 'sequenceDiagram\n    participant Client\n    participant Server\n    Client->>Server: POST /api/docs\n    Server-->>Client: 200 OK',
    state: 'stateDiagram-v2\n    [*] --> Draft\n    Draft --> Review\n    Review --> Published\n    Published --> [*]',
}

const insertMermaid = (kind: 'flow' | 'seq' | 'state') => {
    props.editor
        ?.chain()
        .focus()
        .insertContent({
            type: 'mermaidBlock',
            attrs: { language: 'mermaid' },
            content: [{ type: 'text', text: mermaidTemplates[kind] }],
        })
        .run()
    closeDropdowns()
}

const insertMath = (mode: 'inline' | 'block') => {
    if (mode === 'inline') {
        props.editor
            ?.chain()
            .focus()
            .insertContent({
                type: 'inlineMath',
                attrs: { latex: 'f(x) = \\alpha x^2 + \\beta x + \\gamma' },
            })
            .run()
    } else {
        props.editor
            ?.chain()
            .focus()
            .insertContent({
                type: 'blockMath',
                attrs: { latex: '\\sum_{i=1}^{n} x_i = x_1 + x_2 + \\cdots + x_n' },
            })
            .run()
    }
    closeDropdowns()
}

const triggerAttachmentUpload = () => {
    closeDropdowns()
    attachmentInputRef.value?.click()
}

// 表格 8x8 网格选择
const hoverRows = ref(3)
const hoverCols = ref(3)
const onTableHover = (r: number, c: number) => {
    hoverRows.value = r
    hoverCols.value = c
}
const insertTableWithGrid = () => {
    if (hoverRows.value > 0 && hoverCols.value > 0) {
        props.editor
            ?.chain()
            .focus()
            .insertTable({ rows: hoverRows.value, cols: hoverCols.value, withHeaderRow: true })
            .run()
        closeDropdowns()
    }
}

// 链接编辑弹窗（自动回填已有 URL，并支持一键移除链接）
const showLinkDialog = ref(false)
const linkUrl = ref('')
const isEditingExistingLink = ref(false)

const openLinkDialog = () => {
    closeDropdowns()
    const existingHref = props.editor?.getAttributes('link')?.href || ''
    linkUrl.value = existingHref
    isEditingExistingLink.value = Boolean(existingHref || props.editor?.isActive('link'))
    showLinkDialog.value = true
}

const applyLink = () => {
    const url = linkUrl.value.trim()
    if (url) {
        props.editor?.chain().focus().setLink({ href: url }).run()
    }
    showLinkDialog.value = false
}

const removeLink = () => {
    props.editor?.chain().focus().unsetLink().run()
    showLinkDialog.value = false
}

// 图片与附件/视频上传
const addImage = () => {
    closeDropdowns()
    fileInputRef.value?.click()
}

const uploadSelectedFiles = (event: Event, inputRef: typeof fileInputRef) => {
    const files = (event.target as HTMLInputElement).files
    if (!files || files.length === 0) return

    const fileList = Array.from(files)
    emit('uploadImg', fileList, (urls) => {
        if (urls && urls.length > 0 && props.editor) {
            const nodes: any[] = []
            urls.forEach((url, index) => {
                const file = fileList[index]
                const isImage =
                    file?.type?.startsWith('image/') ||
                    /\.(jpg|jpeg|png|gif|webp|svg|bmp)(\?.*)?$/i.test(url)
                const isVideo =
                    file?.type?.startsWith('video/') ||
                    /\.(mp4|webm|ogg|mov)(\?.*)?$/i.test(url)

                if (isImage) {
                    nodes.push({ type: 'image', attrs: { src: url } })
                } else if (isVideo) {
                    nodes.push({ type: 'markdownVideo', attrs: { src: url, controls: true } })
                } else {
                    const defaultFileText = t('toolbar.file') || 'File'
                    const fileName = file?.name || url.split('/').pop()?.split('?')[0] || defaultFileText
                    nodes.push({
                        type: 'paragraph',
                        content: [
                            {
                                type: 'text',
                                text: fileName,
                                marks: [{ type: 'link', attrs: { href: url, target: '_blank' } }],
                            },
                        ],
                    })
                }
            })
            if (nodes.length > 0) {
                props.editor.chain().focus().insertContent(nodes).run()
            }
        }
        if (inputRef.value) inputRef.value.value = ''
    })
}

const handleFileChange = (event: Event) => uploadSelectedFiles(event, fileInputRef)
const handleAttachmentChange = (event: Event) => uploadSelectedFiles(event, attachmentInputRef)

// 纸张色、页面宽度、导入导出、模式切换
const handlePaperColorChange = (value: string) => {
    emit('update:paperBgColor', value)
    closeDropdowns()
}

const selectPageMode = (mode: 'full' | 'portrait' | 'landscape') => {
    emit('update:pageMode', mode)
    closeDropdowns()
}

const togglePlainTextMode = () => {
    closeDropdowns()
    emit('togglePlainTextMode')
}

const togglePreviewMode = () => {
    closeDropdowns()
    emit('togglePreviewMode')
}

const exportWord = () => {
    closeDropdowns()
    if (props.isExportingWord) return
    emit('exportWord')
}

const triggerImportWord = () => {
    closeDropdowns()
    if (props.isImportingWord) return
    wordFileInputRef.value?.click()
}

const handleWordFileChange = (event: Event) => {
    const input = event.target as HTMLInputElement
    const file = input.files?.[0]
    if (file) {
        emit('importWord', file)
    }
    input.value = ''
}

const exportMarkdown = () => {
    closeDropdowns()
    if (props.isExportingMarkdown) return
    emit('exportMarkdown')
}

const isIoBusy = computed(() => Boolean(props.isImportingWord || props.isExportingWord || props.isExportingMarkdown))

const exportElapsedSeconds = ref(0)
let exportTimer: ReturnType<typeof setInterval> | null = null

watch(
    () => props.isExportingWord,
    (isExporting) => {
        if (isExporting) {
            exportElapsedSeconds.value = 0
            exportTimer = setInterval(() => {
                exportElapsedSeconds.value++
            }, 1000)
        } else if (exportTimer) {
            clearInterval(exportTimer)
            exportTimer = null
        }
    }
)

const onGlobalPointerDown = (event: MouseEvent) => {
    if (!openMenu.value) return
    const target = event.target as HTMLElement | null
    if (!target) return
    if (popoverElRef.value?.contains(target)) return
    if (activeTriggerEl.value?.contains(target)) return
    closeDropdowns()
}

const onGlobalKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape' && openMenu.value) {
        closeDropdowns()
    }
}

onMounted(() => {
    window.addEventListener('resize', positionPopover)
    window.addEventListener('scroll', positionPopover, true)
    document.addEventListener('mousedown', onGlobalPointerDown)
    document.addEventListener('keydown', onGlobalKeyDown)
})

onUnmounted(() => {
    if (exportTimer) clearInterval(exportTimer)
    window.removeEventListener('resize', positionPopover)
    window.removeEventListener('scroll', positionPopover, true)
    document.removeEventListener('mousedown', onGlobalPointerDown)
    document.removeEventListener('keydown', onGlobalKeyDown)
})

defineExpose({ closeDropdowns })
</script>

<template>
    <div
        v-if="editor"
        class="visual-toolbar w-full flex flex-nowrap items-center gap-1 overflow-x-auto px-3.5 py-1.5 border-b border-gray-200 dark:border-gray-700 sticky top-0 z-10 bg-white dark:bg-[#161b22]"
        @mousedown="preventFocusLoss"
        @click.stop
        @scroll="closeDropdowns"
    >
        <!-- 隐藏文件选择器 -->
        <input ref="fileInputRef" type="file" class="hidden" accept="image/*" multiple @change="handleFileChange" />
        <input ref="attachmentInputRef" type="file" class="hidden" multiple @change="handleAttachmentChange" />
        <input
            ref="wordFileInputRef"
            type="file"
            accept=".docx,.doc,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/msword"
            class="hidden"
            @change="handleWordFileChange"
        />

        <template v-if="!isPlainTextMode">
            <!-- 组 1：历史（左置） -->
            <div class="toolbar-group">
                <button @click="undo" :title="t('editor.toolbar.undo')" class="toolbar-btn">
                    <svg viewBox="0 0 24 24" class="toolbar-icon toolbar-icon--lean" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7v6h6"/><path d="M21 17a9 9 0 0 0-9-9 9 9 0 0 0-6 2.3L3 13"/></svg>
                </button>
                <button @click="redo" :title="t('editor.toolbar.redo')" class="toolbar-btn">
                    <svg viewBox="0 0 24 24" class="toolbar-icon toolbar-icon--lean" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 7v6h-6"/><path d="M3 17a9 9 0 0 1 9-9 9 9 0 0 1 6 2.3l3 2.7"/></svg>
                </button>
            </div>

            <!-- 组 2：段落与标题下拉 -->
            <div class="toolbar-group">
                <button
                    ref="headingTriggerRef"
                    @click="toggleMenu('heading', headingTriggerRef)"
                    :class="{ 'is-open': openMenu === 'heading' }"
                    :title="t('editor.toolbar.blockType')"
                    class="toolbar-btn toolbar-btn--text"
                >
                    <span class="min-w-[26px] text-left">{{ currentBlockLabel }}</span>
                    <svg class="tb-caret" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="m6 9 6 6 6-6"/></svg>
                </button>
            </div>

            <!-- 组 3：行内格式（含颜色高亮组合下拉、清除格式、更多格式下拉） -->
            <div class="toolbar-group">
                <button @click="toggleBold" :class="{ 'is-active': editor.isActive('bold') }" :title="t('editor.toolbar.bold')" class="toolbar-btn">
                    <svg viewBox="0 0 24 24" class="toolbar-icon" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 4h8a4 4 0 0 1 4 4 4 4 0 0 1-4 4H6z"/><path d="M6 12h9a4 4 0 0 1 4 4 4 4 0 0 1-4 4H6z"/></svg>
                </button>
                <button @click="toggleItalic" :class="{ 'is-active': editor.isActive('italic') }" :title="t('editor.toolbar.italic')" class="toolbar-btn">
                    <svg viewBox="0 0 24 24" class="toolbar-icon toolbar-icon--lean" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="19" x2="10" y1="4" y2="4"/><line x1="14" x2="5" y1="20" y2="20"/><line x1="15" x2="9" y1="4" y2="20"/></svg>
                </button>
                <button @click="toggleUnderline" :class="{ 'is-active': editor.isActive('underline') }" :title="t('editor.toolbar.underline')" class="toolbar-btn">
                    <svg viewBox="0 0 24 24" class="toolbar-icon" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 4v6a6 6 0 0 0 12 0V4"/><line x1="4" x2="20" y1="20" y2="20"/></svg>
                </button>
                <button @click="toggleStrike" :class="{ 'is-active': editor.isActive('strike') }" :title="t('editor.toolbar.strike')" class="toolbar-btn">
                    <svg viewBox="0 0 24 24" class="toolbar-icon" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 4H9a3 3 0 0 0-2.83 4"/><path d="M14 12a4 4 0 0 1 0 8H6"/><line x1="4" x2="20" y1="12" y2="12"/></svg>
                </button>
                <button @click="toggleCode" :class="{ 'is-active': editor.isActive('code') }" :title="t('editor.toolbar.inlineCode')" class="toolbar-btn">
                    <svg viewBox="0 0 24 24" class="toolbar-icon" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/></svg>
                </button>

                <!-- 文字颜色与荧光高亮组合按钮 -->
                <div ref="colorTriggerRef" class="tb-split" :class="{ 'is-open': openMenu === 'color' }">
                    <button
                        @click="applyCurrentColorAndHighlight"
                        :title="t('editor.toolbar.applyCurrentColor')"
                        class="toolbar-btn relative"
                        :class="{ 'is-active': editor.isActive('highlight') || Boolean(editor.getAttributes('textStyle')?.color) }"
                    >
                        <span
                            class="color-letter"
                            :style="{
                                color: currentTextColor,
                                backgroundColor: currentBgHighlight === 'transparent' ? 'transparent' : currentBgHighlight,
                            }"
                        >A</span>
                        <span class="color-bar" :style="{ backgroundColor: currentTextColor }"></span>
                    </button>
                    <button
                        @click="toggleMenu('color', colorTriggerRef)"
                        :title="t('editor.toolbar.textColorAndHighlight')"
                        class="tb-split-caret"
                    >
                        <svg class="tb-caret" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="m6 9 6 6 6-6"/></svg>
                    </button>
                </div>

                <!-- 清除格式 -->
                <button @click="clearFormatting" :title="t('editor.toolbar.clearFormatting')" class="toolbar-btn">
                    <svg viewBox="0 0 24 24" class="toolbar-icon" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m7 21-4.3-4.3c-1-1-1-2.5 0-3.4l9.6-9.6c1-1 2.5-1 3.4 0l5.6 5.6c1 1 1 2.5 0 3.4L13 21"/><path d="M22 21H7"/><path d="m5 11 9 9"/></svg>
                </button>

                <!-- 更多行内格式（上标 / 下标） -->
                <button
                    ref="moreFormatTriggerRef"
                    @click="toggleMenu('moreFormat', moreFormatTriggerRef)"
                    :class="{ 'is-open': openMenu === 'moreFormat', 'is-active': editor.isActive('superscript') || editor.isActive('subscript') }"
                    :title="t('editor.toolbar.moreFormatting')"
                    class="toolbar-btn toolbar-btn--dropdown"
                >
                    <svg viewBox="0 0 24 24" class="toolbar-icon" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="12" r="1"/></svg>
                    <svg class="tb-caret" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="m6 9 6 6 6-6"/></svg>
                </button>
            </div>

            <!-- 组 4：列表与对齐 -->
            <div class="toolbar-group">
                <button @click="toggleBulletList" :class="{ 'is-active': editor.isActive('bulletList') }" :title="t('editor.toolbar.bulletList')" class="toolbar-btn">
                    <svg viewBox="0 0 24 24" class="toolbar-icon" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="8" x2="21" y1="6" y2="6"/><line x1="8" x2="21" y1="12" y2="12"/><line x1="8" x2="21" y1="18" y2="18"/><line x1="3" x2="3.01" y1="6" y2="6"/><line x1="3" x2="3.01" y1="12" y2="12"/><line x1="3" x2="3.01" y1="18" y2="18"/></svg>
                </button>

                <!-- 有序列表 + 多级编号格式组合按钮 -->
                <div ref="listFormatTriggerRef" class="tb-split" :class="{ 'is-open': openMenu === 'listFormat' }">
                    <button @click="toggleOrderedList" :class="{ 'is-active': editor.isActive('orderedList') }" :title="t('editor.toolbar.orderedList')" class="toolbar-btn">
                        <svg viewBox="0 0 24 24" class="toolbar-icon" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="10" x2="21" y1="6" y2="6"/><line x1="10" x2="21" y1="12" y2="12"/><line x1="10" x2="21" y1="18" y2="18"/><path d="M4 6h1v4"/><path d="M4 10h2"/><path d="M6 18H4c0-1 2-2 2-3s-1-1.5-2-1"/></svg>
                    </button>
                    <button @click="toggleMenu('listFormat', listFormatTriggerRef)" :title="t('editor.toolbar.listFormat')" class="tb-split-caret">
                        <svg class="tb-caret" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="m6 9 6 6 6-6"/></svg>
                    </button>
                </div>

                <!-- 任务列表 / Checkbox -->
                <button @click="toggleTaskList" :class="{ 'is-active': editor.isActive('taskList') }" :title="t('editor.toolbar.taskList')" class="toolbar-btn">
                    <svg viewBox="0 0 24 24" class="toolbar-icon" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="6" height="6" rx="1.5"/><path d="m4.5 7 1.2 1.2L8 5.8"/><rect x="3" y="14" width="6" height="6" rx="1.5"/><line x1="13" x2="21" y1="7" y2="7"/><line x1="13" x2="21" y1="17" y2="17"/></svg>
                </button>

                <!-- 对齐方式 3 合 1 下拉 -->
                <button
                    ref="alignTriggerRef"
                    @click="toggleMenu('align', alignTriggerRef)"
                    :class="{ 'is-open': openMenu === 'align', 'is-active': currentAlign !== 'left' }"
                    :title="t('editor.toolbar.alignment')"
                    class="toolbar-btn toolbar-btn--dropdown"
                >
                    <svg v-if="currentAlign === 'center'" viewBox="0 0 24 24" class="toolbar-icon" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="3" y1="6" x2="21" y2="6"/><line x1="6" y1="12" x2="18" y2="12"/><line x1="4" y1="18" x2="20" y2="18"/></svg>
                    <svg v-else-if="currentAlign === 'right'" viewBox="0 0 24 24" class="toolbar-icon" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="3" y1="6" x2="21" y2="6"/><line x1="9" y1="12" x2="21" y2="12"/><line x1="5" y1="18" x2="21" y2="18"/></svg>
                    <svg v-else viewBox="0 0 24 24" class="toolbar-icon" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="15" y2="12"/><line x1="3" y1="18" x2="19" y2="18"/></svg>
                    <svg class="tb-caret" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="m6 9 6 6 6-6"/></svg>
                </button>
            </div>

            <!-- 组 5：高频块与统一 + 插入菜单 -->
            <div class="toolbar-group">
                <button @click="toggleBlockquote" :class="{ 'is-active': editor.isActive('blockquote') }" :title="t('editor.toolbar.blockquote')" class="toolbar-btn">
                    <svg viewBox="0 0 24 24" class="toolbar-icon" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 6H3"/><path d="M21 12H8"/><path d="M21 18H8"/><path d="M3 12v6"/></svg>
                </button>
                <button @click="toggleCodeBlock" :class="{ 'is-active': editor.isActive('codeBlock') }" :title="t('editor.toolbar.codeBlock')" class="toolbar-btn">
                    <svg viewBox="0 0 24 24" class="toolbar-icon toolbar-icon--box" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="18" x="3" y="3" rx="2"/><path d="m10 10-2 2 2 2"/><path d="m14 14 2-2-2-2"/></svg>
                </button>
                <button @click="openLinkDialog" :class="{ 'is-active': editor.isActive('link') }" :title="t('editor.toolbar.insertLink')" class="toolbar-btn">
                    <svg viewBox="0 0 24 24" class="toolbar-icon" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>
                </button>
                <button @click="addImage" :title="t('editor.toolbar.insertImage')" class="toolbar-btn">
                    <svg viewBox="0 0 24 24" class="toolbar-icon toolbar-icon--box" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="18" x="3" y="3" rx="2" ry="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/></svg>
                </button>
                <button
                    ref="tableTriggerRef"
                    @click="toggleMenu('table', tableTriggerRef)"
                    :class="{ 'is-open': openMenu === 'table' }"
                    :title="t('editor.toolbar.insertTable')"
                    class="toolbar-btn toolbar-btn--dropdown"
                >
                    <svg viewBox="0 0 24 24" class="toolbar-icon toolbar-icon--box" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="18" x="3" y="3" rx="2"/><path d="M3 9h18"/><path d="M3 15h18"/><path d="M9 3v18"/><path d="M15 3v18"/></svg>
                    <svg class="tb-caret" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="m6 9 6 6 6-6"/></svg>
                </button>

                <!-- 统一 + 插入下拉菜单 -->
                <button
                    ref="insertTriggerRef"
                    @click="toggleMenu('insert', insertTriggerRef)"
                    :class="{ 'is-open': openMenu === 'insert' }"
                    :title="t('editor.toolbar.insertMoreBlocks')"
                    class="toolbar-btn is-primary"
                >
                    <svg viewBox="0 0 24 24" class="toolbar-icon" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
                    <span>{{ t('editor.toolbar.insertMenu') }}</span>
                    <svg class="tb-caret" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="m6 9 6 6 6-6"/></svg>
                </button>
            </div>
        </template>

        <div class="toolbar-spacer"></div>

        <!-- 组 6：查找、视图与文档操作（右置） -->
        <div class="toolbar-group toolbar-group--last">
            <button
                @click="emit('toggleFindReplace')"
                :class="{ 'is-active': isFindReplaceVisible }"
                :title="t('editor.toolbar.findAndReplace')"
                class="toolbar-btn"
            >
                <svg viewBox="0 0 24 24" class="toolbar-icon" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <circle cx="11" cy="11" r="7"/>
                    <path d="m21 21-4.3-4.3"/>
                </svg>
            </button>

            <button
                v-if="!isPlainTextMode && (showPaperColorButton ?? false)"
                ref="paperTriggerRef"
                @click="toggleMenu('paper', paperTriggerRef)"
                :class="{ 'is-open': openMenu === 'paper', 'is-active': !!paperBgColor && paperBgColor !== '#ffffff' }"
                :title="t('toolbar.paperColor')"
                class="toolbar-btn toolbar-btn--dropdown"
            >
                <svg viewBox="0 0 24 24" class="toolbar-icon toolbar-icon--box" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M12 3a9 9 0 1 0 0 18h1a2 2 0 0 0 0-4h-1a2 2 0 0 1 0-4h2a4 4 0 0 0 4-4 6 6 0 0 0-6-6z" />
                    <circle cx="7.5" cy="10" r="1" />
                    <circle cx="10" cy="7.5" r="1" />
                    <circle cx="14" cy="7.5" r="1" />
                </svg>
                <svg class="tb-caret" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="m6 9 6 6 6-6"/></svg>
            </button>

            <button
                v-if="!isPlainTextMode"
                ref="pageModeTriggerRef"
                @click="toggleMenu('pageMode', pageModeTriggerRef)"
                :class="{ 'is-open': openMenu === 'pageMode', 'is-active': pageMode !== 'full' }"
                :title="t('editor.toolbar.togglePageMode')"
                class="toolbar-btn toolbar-btn--dropdown"
            >
                <svg v-if="pageMode === 'full'" viewBox="0 0 24 24" class="toolbar-icon toolbar-icon--box" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M8 3v3a2 2 0 0 1-2 2H3"/><path d="M21 8h-3a2 2 0 0 1-2-2V3"/><path d="M3 16h3a2 2 0 0 1 2 2v3"/><path d="M16 21v-3a2 2 0 0 1 2-2h3"/>
                </svg>
                <svg v-else-if="pageMode === 'portrait'" viewBox="0 0 24 24" class="toolbar-icon toolbar-icon--box" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M8 3H5a2 2 0 0 0-2 2v3"/><path d="M21 8V5a2 2 0 0 0-2-2h-3"/><path d="M3 16v3a2 2 0 0 0 2 2h3"/><path d="M16 21h3a2 2 0 0 0 2-2v-3"/>
                </svg>
                <svg v-else viewBox="0 0 24 24" class="toolbar-icon toolbar-icon--box rotate-90" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M8 3H5a2 2 0 0 0-2 2v3"/><path d="M21 8V5a2 2 0 0 0-2-2h-3"/><path d="M3 16v3a2 2 0 0 0 2 2h3"/><path d="M16 21h3a2 2 0 0 0 2-2v-3"/>
                </svg>
                <svg class="tb-caret" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="m6 9 6 6 6-6"/></svg>
            </button>

            <button
                v-if="!isPlainTextMode"
                @click="togglePreviewMode"
                :class="{ 'is-active': isPreviewMode }"
                :title="isPreviewMode ? t('editor.toolbar.exitDemoMode') : t('editor.toolbar.demoMode')"
                class="toolbar-btn"
            >
                <svg viewBox="0 0 24 24" class="toolbar-icon toolbar-icon--box" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <rect x="3" y="4" width="18" height="12" rx="2"/>
                    <path d="M8 20h8"/>
                    <path d="M12 16v4"/>
                    <path d="m10 8 5 2-5 2z"/>
                </svg>
            </button>

            <button
                @click="togglePlainTextMode"
                :class="{ 'is-active': isPlainTextMode }"
                :title="t('editor.toolbar.togglePlainTextMode')"
                class="toolbar-btn"
            >
                <svg viewBox="0 0 24 24" class="toolbar-icon toolbar-icon--box" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M19 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2"/>
                    <path d="M9 7l-3 5 3 5"/>
                    <path d="M15 7l3 5-3 5"/>
                </svg>
            </button>

            <!-- 导入 / 导出合并下拉 -->
            <button
                v-if="!isPlainTextMode"
                ref="ioTriggerRef"
                @click="toggleMenu('io', ioTriggerRef)"
                :class="{ 'is-open': openMenu === 'io', 'opacity-70': isIoBusy }"
                :title="t('editor.toolbar.importAndExport')"
                class="toolbar-btn toolbar-btn--dropdown relative"
            >
                <template v-if="isExportingWord">
                    <svg class="toolbar-icon toolbar-icon--box animate-spin" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                        <path d="M21 12a9 9 0 1 1-6.219-8.56" />
                    </svg>
                    <span class="text-[10px] font-mono leading-none">{{ exportElapsedSeconds }}s</span>
                </template>
                <svg v-else-if="isImportingWord || isExportingMarkdown" class="toolbar-icon toolbar-icon--box animate-spin" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M21 12a9 9 0 1 1-6.219-8.56" />
                </svg>
                <svg v-else viewBox="0 0 24 24" class="toolbar-icon toolbar-icon--box" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
                    <path d="M14 2v6h6"/>
                    <path d="M12 18v-6"/>
                    <path d="m9 15 3 3 3-3"/>
                </svg>
                <svg class="tb-caret" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="m6 9 6 6 6-6"/></svg>
            </button>
        </div>
    </div>

    <!-- ==================== 统一 Teleport 下拉浮层 ==================== -->
    <Teleport to="body">
        <div
            v-if="openMenu && editor"
            ref="popoverElRef"
            class="tb-popover"
            :style="popoverStyle"
            @mousedown="preventFocusLoss"
            @click.stop
        >
            <!-- 1. 段落与标题 -->
            <template v-if="openMenu === 'heading'">
                <div class="pop-section-title">{{ t('editor.toolbar.blockType') }}</div>
                <button class="pop-item" :class="{ 'is-active': currentBlockType === 'paragraph' }" @click="setParagraph">
                    <span class="pop-item-left">{{ t('editor.toolbar.paragraph') }}</span>
                    <span class="pop-item-right">
                        <span class="pop-kbd">P</span>
                        <svg class="check-mark" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6"><polyline points="20 6 9 17 4 12"/></svg>
                    </span>
                </button>
                <div class="pop-divider"></div>
                <button
                    v-for="level in ([1, 2, 3, 4, 5, 6] as const)"
                    :key="level"
                    class="pop-item"
                    :class="{ 'is-active': currentBlockType === `h${level}` }"
                    @click="setHeading(level)"
                >
                    <span
                        class="pop-item-left"
                        :style="{
                            fontSize: `${Math.max(12.5, 18 - level * 0.9)}px`,
                            fontWeight: level <= 3 ? 700 : 600,
                        }"
                    >
                        H{{ level }} {{ t(`editor.toolbar.heading${level}`) }}
                    </span>
                    <span class="pop-item-right">
                        <span class="pop-kbd">{{ '#'.repeat(level) }}</span>
                        <svg class="check-mark" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6"><polyline points="20 6 9 17 4 12"/></svg>
                    </span>
                </button>
            </template>

            <!-- 2. 文字颜色与背景高亮 -->
            <template v-else-if="openMenu === 'color'">
                <div class="pop-section-title">
                    <span>{{ t('editor.toolbar.textColor') }}</span>
                    <button class="pop-reset-btn" @click="resetTextColor">{{ t('editor.toolbar.resetColor') }}</button>
                </div>
                <div class="color-grid">
                    <button
                        v-for="item in textColorPresets"
                        :key="item.value"
                        class="color-swatch"
                        :class="{ 'is-active': currentTextColor === item.value }"
                        :style="{ backgroundColor: item.value }"
                        :title="item.label"
                        @click="applyTextColor(item.value)"
                    ></button>
                </div>
                <div class="pop-divider"></div>
                <div class="pop-section-title">
                    <span>{{ t('editor.toolbar.bgHighlight') }}</span>
                    <button class="pop-reset-btn" @click="applyBgHighlight('transparent')">{{ t('editor.toolbar.noHighlight') }}</button>
                </div>
                <div class="color-grid">
                    <button
                        v-for="item in bgHighlightPresets"
                        :key="item.value"
                        class="color-swatch"
                        :class="{ 'is-active': currentBgHighlight === item.value }"
                        :style="{ backgroundColor: item.value === 'transparent' ? 'transparent' : item.value }"
                        :title="item.value === 'transparent' ? t('editor.toolbar.noHighlight') : item.label"
                        @click="applyBgHighlight(item.value)"
                    >
                        <span v-if="item.value === 'transparent'" class="text-[11px] text-slate-400 leading-none">✕</span>
                    </button>
                </div>
            </template>

            <!-- 3. 更多行内格式 -->
            <template v-else-if="openMenu === 'moreFormat'">
                <div class="pop-section-title">{{ t('editor.toolbar.moreFormatting') }}</div>
                <button class="pop-item" :class="{ 'is-active': editor.isActive('superscript') }" @click="toggleSuperscript">
                    <span class="pop-item-left"><b class="w-4 text-center">x²</b> {{ t('editor.toolbar.superscript') }}</span>
                    <svg class="check-mark" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6"><polyline points="20 6 9 17 4 12"/></svg>
                </button>
                <button class="pop-item" :class="{ 'is-active': editor.isActive('subscript') }" @click="toggleSubscript">
                    <span class="pop-item-left"><b class="w-4 text-center">x₂</b> {{ t('editor.toolbar.subscript') }}</span>
                    <svg class="check-mark" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6"><polyline points="20 6 9 17 4 12"/></svg>
                </button>
            </template>

            <!-- 4. 有序列表多级编号格式 -->
            <template v-else-if="openMenu === 'listFormat'">
                <div class="pop-section-title">{{ t('editor.toolbar.listFormat') }}</div>
                <button class="pop-item" :class="{ 'is-active': activeOrderedListFormat === null }" @click="applyOrderedListFormat(null)">
                    <span class="pop-item-left">{{ t('editor.toolbar.listFormatDefaultBullet') }}</span>
                    <svg class="check-mark" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6"><polyline points="20 6 9 17 4 12"/></svg>
                </button>
                <div class="pop-divider"></div>
                <button
                    v-for="opt in [
                        { value: 'decimal', label: '1. / 1.' },
                        { value: 'paren', label: '1. / 1)' },
                        { value: 'circle', label: '1. / ◦' },
                        { value: 'mixed', label: '1. / a. / i.' },
                        { value: 'outline', label: '1. / 1.1 / 1.1.1' },
                    ]"
                    :key="opt.value"
                    class="pop-item"
                    :class="{ 'is-active': activeOrderedListFormat === opt.value }"
                    @click="applyOrderedListFormat(opt.value)"
                >
                    <span class="pop-item-left">{{ opt.label }}</span>
                    <svg class="check-mark" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6"><polyline points="20 6 9 17 4 12"/></svg>
                </button>
            </template>

            <!-- 5. 段落对齐 -->
            <template v-else-if="openMenu === 'align'">
                <div class="pop-section-title">{{ t('editor.toolbar.alignment') }}</div>
                <button class="pop-item" :class="{ 'is-active': currentAlign === 'left' }" @click="setAlign('left')">
                    <span class="pop-item-left">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="15" y2="12"/><line x1="3" y1="18" x2="19" y2="18"/></svg>
                        {{ t('editor.toolbar.alignLeft') }}
                    </span>
                    <svg class="check-mark" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6"><polyline points="20 6 9 17 4 12"/></svg>
                </button>
                <button class="pop-item" :class="{ 'is-active': currentAlign === 'center' }" @click="setAlign('center')">
                    <span class="pop-item-left">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="3" y1="6" x2="21" y2="6"/><line x1="6" y1="12" x2="18" y2="12"/><line x1="4" y1="18" x2="20" y2="18"/></svg>
                        {{ t('editor.toolbar.alignCenter') }}
                    </span>
                    <svg class="check-mark" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6"><polyline points="20 6 9 17 4 12"/></svg>
                </button>
                <button class="pop-item" :class="{ 'is-active': currentAlign === 'right' }" @click="setAlign('right')">
                    <span class="pop-item-left">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="3" y1="6" x2="21" y2="6"/><line x1="9" y1="12" x2="21" y2="12"/><line x1="5" y1="18" x2="21" y2="18"/></svg>
                        {{ t('editor.toolbar.alignRight') }}
                    </span>
                    <svg class="check-mark" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6"><polyline points="20 6 9 17 4 12"/></svg>
                </button>
            </template>

            <!-- 6. 表格网格选择 -->
            <template v-else-if="openMenu === 'table'">
                <div class="pop-section-title">
                    <span>{{ t('editor.toolbar.tableSize') }}</span>
                    <span class="table-dim-badge">{{ hoverRows }} × {{ hoverCols }}</span>
                </div>
                <div class="table-grid">
                    <template v-for="r in 8" :key="r">
                        <div
                            v-for="c in 8"
                            :key="`${r}-${c}`"
                            class="table-cell"
                            :class="{ active: r <= hoverRows && c <= hoverCols }"
                            @mouseenter="onTableHover(r, c)"
                            @click="insertTableWithGrid"
                        ></div>
                    </template>
                </div>
            </template>

            <!-- 7. + 插入统一菜单 -->
            <template v-else-if="openMenu === 'insert'">
                <div class="pop-section-title">{{ t('editor.toolbar.sectionStructure') }}</div>
                <button class="pop-item" @click="insertDivider">
                    <span class="pop-item-left">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="3" y1="12" x2="21" y2="12"/></svg>
                        {{ t('editor.toolbar.horizontalRule') }}
                    </span>
                    <span class="pop-kbd">---</span>
                </button>
                <button class="pop-item" @click="insertCallout('note')">
                    <span class="pop-item-left">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>
                        {{ t('editor.toolbar.callout') }}
                    </span>
                    <span class="pop-kbd">[!NOTE]</span>
                </button>
                <div class="pop-sub-pills">
                    <button class="sub-pill sub-pill--note" @click="insertCallout('note')">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>
                        <span>{{ t('editor.toolbar.calloutNote') }}</span>
                    </button>
                    <button class="sub-pill sub-pill--tip" @click="insertCallout('tip')">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5"/><path d="M9 18h6"/><path d="M10 22h4"/></svg>
                        <span>{{ t('editor.toolbar.calloutTip') }}</span>
                    </button>
                    <button class="sub-pill sub-pill--important" @click="insertCallout('important')">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/></svg>
                        <span>{{ t('editor.toolbar.calloutImportant') }}</span>
                    </button>
                    <button class="sub-pill sub-pill--warning" @click="insertCallout('warning')">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>
                        <span>{{ t('editor.toolbar.calloutWarning') }}</span>
                    </button>
                </div>
                <button class="pop-item" @click="insertDetails">
                    <span class="pop-item-left">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m9 18 6-6-6-6"/></svg>
                        {{ t('editor.toolbar.detailsBlock') }}
                    </span>
                    <span class="pop-kbd">&lt;details&gt;</span>
                </button>

                <div class="pop-divider"></div>
                <div class="pop-section-title">{{ t('editor.toolbar.sectionDiagramMath') }}</div>
                <button class="pop-item" @click="insertMermaid('flow')">
                    <span class="pop-item-left">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="6" height="6" rx="1"/><rect x="15" y="15" width="6" height="6" rx="1"/><path d="M9 6h3a2 2 0 0 1 2 2v8a2 2 0 0 0 2 2"/></svg>
                        {{ t('editor.toolbar.mermaidDiagram') }}
                    </span>
                    <span class="pop-kbd">mermaid</span>
                </button>
                <div class="pop-sub-pills">
                    <button class="sub-pill" @click="insertMermaid('flow')">{{ t('editor.toolbar.mermaidFlowchart') }}</button>
                    <button class="sub-pill" @click="insertMermaid('seq')">{{ t('editor.toolbar.mermaidSequence') }}</button>
                    <button class="sub-pill" @click="insertMermaid('state')">{{ t('editor.toolbar.mermaidState') }}</button>
                </div>
                <button class="pop-item" @click="insertMath('block')">
                    <span class="pop-item-left">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 4H6l6 8-6 8h12"/></svg>
                        {{ t('editor.toolbar.mathFormula') }}
                    </span>
                    <span class="pop-kbd">$$...$$</span>
                </button>
                <div class="pop-sub-pills">
                    <button class="sub-pill" @click="insertMath('inline')">{{ t('editor.toolbar.inlineMath') }}</button>
                    <button class="sub-pill" @click="insertMath('block')">{{ t('editor.toolbar.blockMath') }}</button>
                </div>

                <div class="pop-divider"></div>
                <div class="pop-section-title">{{ t('editor.toolbar.sectionMedia') }}</div>
                <button class="pop-item" @click="triggerAttachmentUpload">
                    <span class="pop-item-left">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48"/></svg>
                        {{ t('editor.toolbar.uploadAttachment') }}
                    </span>
                </button>
            </template>

            <!-- 8. 纸张背景色 -->
            <template v-else-if="openMenu === 'paper'">
                <div class="pop-section-title">{{ t('toolbar.paperColor') }}</div>
                <div class="color-grid">
                    <button
                        v-for="color in paperColorPresets"
                        :key="color"
                        class="color-swatch"
                        :class="{ 'is-active': (paperBgColor || '#ffffff') === color }"
                        :style="{ backgroundColor: color }"
                        :title="color"
                        @click="handlePaperColorChange(color)"
                    ></button>
                </div>
            </template>

            <!-- 9. 页面宽度版式 -->
            <template v-else-if="openMenu === 'pageMode'">
                <div class="pop-section-title">{{ t('editor.toolbar.pageWidthLayout') }}</div>
                <button class="pop-item" :class="{ 'is-active': pageMode === 'full' }" @click="selectPageMode('full')">
                    <span class="pop-item-left">{{ t('editor.toolbar.pageModeFull') }}</span>
                    <svg class="check-mark" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6"><polyline points="20 6 9 17 4 12"/></svg>
                </button>
                <button class="pop-item" :class="{ 'is-active': pageMode === 'portrait' }" @click="selectPageMode('portrait')">
                    <span class="pop-item-left">{{ t('editor.toolbar.pageModePortrait') }}</span>
                    <svg class="check-mark" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6"><polyline points="20 6 9 17 4 12"/></svg>
                </button>
                <button class="pop-item" :class="{ 'is-active': pageMode === 'landscape' }" @click="selectPageMode('landscape')">
                    <span class="pop-item-left">{{ t('editor.toolbar.pageModeLandscape') }}</span>
                    <svg class="check-mark" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6"><polyline points="20 6 9 17 4 12"/></svg>
                </button>
            </template>

            <!-- 10. 导入与导出 -->
            <template v-else-if="openMenu === 'io'">
                <div class="pop-section-title">{{ t('editor.toolbar.importAndExport') }}</div>
                <button class="pop-item" :disabled="isImportingWord" @click="triggerImportWord">
                    <span class="pop-item-left">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>
                        {{ isImportingWord ? t('editor.toolbar.importingWord') : t('editor.toolbar.importWord') }}
                    </span>
                    <span class="pop-kbd">.docx</span>
                </button>
                <div class="pop-divider"></div>
                <button class="pop-item" :disabled="isExportingWord" @click="exportWord">
                    <span class="pop-item-left">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
                        {{ isExportingWord ? t('editor.toolbar.exportingWord') : t('editor.toolbar.exportWord') }}
                    </span>
                    <span class="pop-kbd">.docx</span>
                </button>
                <button v-if="canExportMarkdown" class="pop-item" :disabled="isExportingMarkdown" @click="exportMarkdown">
                    <span class="pop-item-left">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/></svg>
                        {{ isExportingMarkdown ? t('editor.toolbar.exportingMarkdown') : t('editor.toolbar.exportMarkdown') }}
                    </span>
                    <span class="pop-kbd">.md</span>
                </button>
            </template>
        </div>
    </Teleport>

    <!-- 链接编辑弹窗（含移除链接） -->
    <BaseDialog :show="showLinkDialog" @close="showLinkDialog = false">
        <form class="p-6 space-y-4" @submit.prevent="applyLink">
            <label for="editor-link-url" class="block text-lg font-bold text-gray-900 dark:text-gray-100">{{ t('editor.toolbar.inputLinkUrl') }}</label>
            <input
                id="editor-link-url"
                v-model="linkUrl"
                type="text"
                required
                placeholder="https://..."
                class="w-full rounded-lg border border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-700 px-4 py-2 dark:text-white focus:ring-2 focus:ring-blue-500"
            />
            <div class="flex items-center justify-between gap-3">
                <button
                    v-if="isEditingExistingLink"
                    type="button"
                    @click="removeLink"
                    class="px-3 py-2 text-sm font-medium text-red-500 hover:bg-red-50 dark:hover:bg-red-900/20 rounded-lg transition-colors"
                >
                    {{ t('editor.toolbar.removeLink') }}
                </button>
                <span v-else></span>
                <div class="flex items-center gap-2">
                    <button type="button" @click="showLinkDialog = false" class="px-4 py-2 text-gray-600 dark:text-gray-300">{{ t('nav.cancel') }}</button>
                    <button type="submit" class="rounded-xl bg-blue-600 px-4 py-2 text-white">{{ t('common.confirm') }}</button>
                </div>
            </div>
        </form>
    </BaseDialog>
</template>

<style scoped>
.visual-toolbar {
    scrollbar-width: thin;
    scrollbar-color: #cbd5e1 transparent;
    overscroll-behavior-x: contain;
    user-select: none;
}

.toolbar-group {
    display: flex;
    align-items: center;
    flex-shrink: 0;
    gap: 2px;
    padding: 0 7px;
    border-right: 1px solid #f1f5f9;
}

.dark .toolbar-group {
    border-right-color: #21262d;
}

.toolbar-group:first-of-type {
    padding-left: 0;
}

.toolbar-group--last {
    border-right: none;
    padding-right: 0;
}

.toolbar-spacer {
    flex: 1;
    min-width: 8px;
}

.toolbar-btn {
    height: 30px;
    min-width: 30px;
    padding: 0 6px;
    border: none;
    border-radius: 6px;
    background: transparent;
    color: #64748b;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 4px;
    cursor: pointer;
    font-size: 12px;
    font-weight: 600;
    line-height: 1;
    white-space: nowrap;
    transition: background-color 0.15s ease, color 0.15s ease, box-shadow 0.15s ease;
}

.dark .toolbar-btn {
    color: #8b949e;
}

.toolbar-btn:hover {
    background: #f1f5f9;
    color: #0f172a;
}

.dark .toolbar-btn:hover {
    background: #262e3a;
    color: #e6edf3;
}

.toolbar-btn.is-active,
.toolbar-btn.is-open {
    background: #eff6ff;
    color: #2563eb;
}

.dark .toolbar-btn.is-active,
.dark .toolbar-btn.is-open {
    background: rgba(59, 130, 246, 0.18);
    color: #60a5fa;
}

.toolbar-btn.is-open {
    box-shadow: inset 0 0 0 1px rgba(37, 99, 235, 0.28);
}

.toolbar-btn.is-primary {
    background: rgba(37, 99, 235, 0.1);
    color: #2563eb;
    padding: 0 9px;
}

.dark .toolbar-btn.is-primary {
    background: rgba(96, 165, 250, 0.16);
    color: #60a5fa;
}

.toolbar-btn.is-primary:hover,
.toolbar-btn.is-primary.is-open {
    background: #2563eb;
    color: #ffffff;
    box-shadow: none;
}

.toolbar-icon {
    width: 16px;
    height: 16px;
    flex-shrink: 0;
    display: block;
    transform-origin: center center;
    transition: transform 0.15s ease;
}

.toolbar-icon--box {
    transform: scale(0.92);
}

.toolbar-icon--lean {
    transform: scale(1.06);
}

.tb-caret {
    width: 11px;
    height: 11px;
    flex-shrink: 0;
    opacity: 0.75;
    transition: transform 0.18s cubic-bezier(0.16, 1, 0.3, 1), opacity 0.15s ease;
}

.toolbar-btn.is-open .tb-caret,
.tb-split.is-open .tb-caret {
    transform: rotate(180deg);
    opacity: 1;
}

/* 组合按钮（主按钮 + 右侧下拉箭头） */
.tb-split {
    display: inline-flex;
    align-items: center;
    border-radius: 6px;
    transition: background-color 0.15s ease, box-shadow 0.15s ease;
}

.tb-split:hover {
    background: #f1f5f9;
}

.dark .tb-split:hover {
    background: #262e3a;
}

.tb-split.is-open {
    background: #eff6ff;
    box-shadow: inset 0 0 0 1px rgba(37, 99, 235, 0.28);
}

.dark .tb-split.is-open {
    background: rgba(59, 130, 246, 0.18);
}

.tb-split .toolbar-btn {
    border-radius: 6px 0 0 6px;
}

.tb-split .tb-split-caret {
    height: 30px;
    width: 17px;
    padding: 0;
    border: none;
    border-left: 1px solid transparent;
    border-radius: 0 6px 6px 0;
    background: transparent;
    color: #64748b;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    transition: background-color 0.15s ease, color 0.15s ease;
}

.dark .tb-split .tb-split-caret {
    color: #8b949e;
}

.tb-split:hover .tb-split-caret {
    border-left-color: #e2e8f0;
}

.dark .tb-split:hover .tb-split-caret {
    border-left-color: #30363d;
}

.tb-split .tb-split-caret:hover,
.tb-split.is-open .tb-split-caret {
    background: rgba(37, 99, 235, 0.12);
    color: #2563eb;
}

.dark .tb-split.is-open .tb-split-caret {
    color: #60a5fa;
}

.color-letter {
    font-size: 13px;
    font-weight: 800;
    line-height: 1;
    padding: 2px 4px;
    border-radius: 3px;
}

.color-bar {
    position: absolute;
    bottom: 3px;
    left: 6px;
    right: 6px;
    height: 2.5px;
    border-radius: 2px;
}
</style>

<style>
/* Teleport 到 body 的统一下拉菜单样式（与原型完全一致） */
.tb-popover {
    position: fixed;
    z-index: 200;
    min-width: 196px;
    padding: 6px;
    border-radius: 10px;
    background: #ffffff;
    border: 1px solid #e2e8f0;
    box-shadow: 0 12px 32px -6px rgba(15, 23, 42, 0.16), 0 4px 12px -4px rgba(15, 23, 42, 0.08);
    user-select: none;
    animation: tbPopIn 0.14s cubic-bezier(0.16, 1, 0.3, 1);
}

.dark .tb-popover {
    background: #161b22;
    border-color: #30363d;
    box-shadow: 0 16px 40px -6px rgba(0, 0, 0, 0.6), 0 4px 14px -2px rgba(0, 0, 0, 0.45);
}

@keyframes tbPopIn {
    from {
        opacity: 0;
        transform: translateY(-5px) scale(0.97);
    }
    to {
        opacity: 1;
        transform: translateY(0) scale(1);
    }
}

.tb-popover .pop-section-title {
    font-size: 11px;
    font-weight: 600;
    color: #94a3b8;
    padding: 5px 10px 4px;
    letter-spacing: 0.02em;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
}

.tb-popover .pop-reset-btn {
    border: none;
    background: transparent;
    color: #2563eb;
    font-size: 11px;
    font-weight: 500;
    cursor: pointer;
    padding: 1px 5px;
    border-radius: 4px;
}

.dark .tb-popover .pop-reset-btn {
    color: #60a5fa;
}

.tb-popover .pop-reset-btn:hover {
    background: #eff6ff;
}

.dark .tb-popover .pop-reset-btn:hover {
    background: rgba(59, 130, 246, 0.18);
}

.tb-popover .pop-item {
    width: 100%;
    border: none;
    background: transparent;
    color: #334155;
    padding: 7px 10px;
    border-radius: 7px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    font-size: 13px;
    cursor: pointer;
    text-align: left;
    transition: background-color 0.12s ease, color 0.12s ease;
}

.dark .tb-popover .pop-item {
    color: #c9d1d9;
}

.tb-popover .pop-item:hover:not(:disabled) {
    background: #f1f5f9;
    color: #0f172a;
}

.dark .tb-popover .pop-item:hover:not(:disabled) {
    background: #262e3a;
    color: #e6edf3;
}

.tb-popover .pop-item:disabled {
    opacity: 0.5;
    cursor: not-allowed;
}

.tb-popover .pop-item.is-active {
    background: #eff6ff;
    color: #2563eb;
    font-weight: 600;
}

.dark .tb-popover .pop-item.is-active {
    background: rgba(59, 130, 246, 0.18);
    color: #60a5fa;
}

.tb-popover .pop-item-left {
    display: flex;
    align-items: center;
    gap: 9px;
    min-width: 0;
}

.tb-popover .pop-item-left svg {
    width: 15px;
    height: 15px;
    color: #64748b;
    flex-shrink: 0;
}

.tb-popover .pop-item:hover .pop-item-left svg,
.tb-popover .pop-item.is-active .pop-item-left svg {
    color: #2563eb;
}

.dark .tb-popover .pop-item:hover .pop-item-left svg,
.dark .tb-popover .pop-item.is-active .pop-item-left svg {
    color: #60a5fa;
}

.tb-popover .pop-item-right {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
}

.tb-popover .check-mark {
    width: 14px;
    height: 14px;
    color: #2563eb;
    opacity: 0;
    flex-shrink: 0;
}

.dark .tb-popover .check-mark {
    color: #60a5fa;
}

.tb-popover .pop-item.is-active .check-mark {
    opacity: 1;
}

.tb-popover .pop-kbd {
    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    font-size: 11px;
    color: #94a3b8;
    background: #f8fafc;
    padding: 1px 5px;
    border-radius: 4px;
    border: 1px solid #f1f5f9;
}

.dark .tb-popover .pop-kbd {
    background: #1c222b;
    border-color: #21262d;
    color: #6e7681;
}

.tb-popover .pop-divider {
    height: 1px;
    background: #f1f5f9;
    margin: 5px 4px;
}

.dark .tb-popover .pop-divider {
    background: #21262d;
}

.tb-popover .pop-sub-pills {
    display: flex;
    gap: 4px;
    padding: 2px 10px 6px 32px;
    flex-wrap: wrap;
}

.tb-popover .sub-pill {
    border: 1px solid #e2e8f0;
    background: #f8fafc;
    color: #334155;
    font-size: 11px;
    font-weight: 500;
    padding: 3px 8px;
    border-radius: 999px;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    transition: all 0.12s ease;
}

.tb-popover .sub-pill svg {
    width: 12px;
    height: 12px;
    flex-shrink: 0;
}

.tb-popover .sub-pill--note svg { color: #2563eb; }
.tb-popover .sub-pill--tip svg { color: #10b981; }
.tb-popover .sub-pill--important svg { color: #8b5cf6; }
.tb-popover .sub-pill--warning svg { color: #f59e0b; }

.dark .tb-popover .sub-pill {
    border-color: #30363d;
    background: #1c222b;
    color: #c9d1d9;
}

.tb-popover .sub-pill:hover {
    border-color: #2563eb;
    color: #2563eb;
    background: #eff6ff;
}

.dark .tb-popover .sub-pill:hover {
    border-color: #60a5fa;
    color: #60a5fa;
    background: rgba(59, 130, 246, 0.18);
}

.tb-popover .color-grid {
    display: grid;
    grid-template-columns: repeat(6, 26px);
    gap: 6px;
    padding: 4px 8px 6px;
}

.tb-popover .color-swatch {
    width: 26px;
    height: 26px;
    border-radius: 6px;
    border: 1px solid #cbd5e1;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    transition: transform 0.12s ease;
}

.dark .tb-popover .color-swatch {
    border-color: #4b5563;
}

.tb-popover .color-swatch:hover {
    transform: scale(1.12);
}

.tb-popover .color-swatch.is-active {
    outline: 2px solid #2563eb;
    outline-offset: 1px;
}

.dark .tb-popover .color-swatch.is-active {
    outline-color: #60a5fa;
}

.tb-popover .table-dim-badge {
    color: #2563eb;
    background: #eff6ff;
    padding: 1px 6px;
    border-radius: 4px;
}

.dark .tb-popover .table-dim-badge {
    color: #60a5fa;
    background: rgba(59, 130, 246, 0.18);
}

.tb-popover .table-grid {
    display: grid;
    grid-template-columns: repeat(8, 19px);
    gap: 4px;
    padding: 6px 8px;
}

.tb-popover .table-cell {
    width: 19px;
    height: 19px;
    border-radius: 3px;
    border: 1px solid #e2e8f0;
    background: #f8fafc;
    cursor: pointer;
    transition: all 0.08s ease;
}

.dark .tb-popover .table-cell {
    border-color: #30363d;
    background: #1c222b;
}

.tb-popover .table-cell.active {
    background: #2563eb;
    border-color: #2563eb;
    transform: scale(1.05);
}
</style>
