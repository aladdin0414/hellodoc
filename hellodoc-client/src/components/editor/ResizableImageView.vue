<script setup lang="ts">
import { ref, computed, watch, nextTick } from 'vue'
import { useI18n } from 'vue-i18n'
import { NodeViewWrapper } from '@tiptap/vue-3'
import {
    isPercentImageWidth,
    normalizeImageAlign,
    normalizeImageWidth,
    type ImageAlign,
    type ImageWidthValue,
} from './resizableImageUtils'

const { t } = useI18n()

const PRESET_WIDTHS = ['25%', '50%', '75%', '100%'] as const

const props = defineProps<{
    node: any
    updateAttributes: (attrs: Record<string, any>) => void
    selected: boolean
    editor?: { isEditable?: boolean; view?: { hasFocus?: () => boolean; focus?: () => void } }
}>()

const wrapperRef = ref<HTMLElement | null>(null)
const imgRef = ref<HTMLImageElement | null>(null)
const isResizing = ref(false)
const isToolbarFocused = ref(false)
const toolbarBelow = ref(false)
const customWidthInput = ref('')
const dragWidthStyle = ref<string | null>(null)
const dragBadgeText = ref('')

const imgSrc = computed(() => props.node.attrs.src || '')
const imgAlt = computed(() => props.node.attrs.alt || '')
const imgTitle = computed(() => props.node.attrs.title || '')
const normalizedWidth = computed<ImageWidthValue>(() => normalizeImageWidth(props.node.attrs.width))
const currentAlign = computed<ImageAlign>(() => normalizeImageAlign(props.node.attrs.align))
const isEditable = computed(() => props.editor?.isEditable !== false)
const showToolbar = computed(() => isEditable.value && (props.selected || isToolbarFocused.value) && !isResizing.value)
const hasExplicitWidth = computed(() => Boolean(dragWidthStyle.value || normalizedWidth.value))

const wrapperStyle = computed(() => {
    if (dragWidthStyle.value) {
        return { width: dragWidthStyle.value }
    }
    const width = normalizedWidth.value
    if (!width) return {}
    if (isPercentImageWidth(width)) {
        return { width }
    }
    return { width: `${width}px` }
})

const alignClass = computed(() => `align-${currentAlign.value}`)

const toolbarPositionClass = computed(() => ({
    'is-below': toolbarBelow.value,
    'pos-left': currentAlign.value === 'left' && normalizedWidth.value !== '100%',
    'pos-right': currentAlign.value === 'right' && normalizedWidth.value !== '100%',
    'pos-center': currentAlign.value === 'center' || normalizedWidth.value === '100%',
}))

const formatWidthForInput = (width: ImageWidthValue) => {
    if (!width) return ''
    return isPercentImageWidth(width) ? width : `${width}px`
}

watch(
    normalizedWidth,
    (val) => {
        if (!isToolbarFocused.value) {
            customWidthInput.value = formatWidthForInput(val)
        }
    },
    { immediate: true },
)

const updateToolbarPlacement = () => {
    const rect = wrapperRef.value?.getBoundingClientRect()
    if (!rect) return
    // 当图片靠近视口顶部时自动翻转到图片下方，避免被顶部工具栏遮挡
    toolbarBelow.value = rect.top < 110
}

watch(
    () => props.selected,
    async (isSelected) => {
        if (isSelected) {
            customWidthInput.value = formatWidthForInput(normalizedWidth.value)
            await nextTick()
            updateToolbarPlacement()
        }
    },
)

const focusEditorIfNeeded = () => {
    if (props.editor?.view?.hasFocus && !props.editor.view.hasFocus()) {
        props.editor.view.focus?.()
    }
}

const applyPresetWidth = (preset: `${number}%`) => {
    if (!isEditable.value) return
    props.updateAttributes({ width: preset })
    customWidthInput.value = preset
    focusEditorIfNeeded()
}

const resetOriginalSize = () => {
    if (!isEditable.value) return
    props.updateAttributes({ width: null })
    customWidthInput.value = ''
    focusEditorIfNeeded()
}

const applyAlign = (align: ImageAlign) => {
    if (!isEditable.value) return
    props.updateAttributes({ align })
    focusEditorIfNeeded()
}

const commitCustomWidth = () => {
    if (!isEditable.value) return
    const raw = customWidthInput.value.trim()
    if (!raw) {
        props.updateAttributes({ width: null })
        customWidthInput.value = ''
        return
    }
    const parsed = normalizeImageWidth(raw)
    if (parsed) {
        props.updateAttributes({ width: parsed })
        customWidthInput.value = formatWidthForInput(parsed)
    } else {
        // 非法输入回退为当前生效值
        customWidthInput.value = formatWidthForInput(normalizedWidth.value)
    }
}

const onCustomWidthKeydown = (event: KeyboardEvent) => {
    event.stopPropagation()
    if (event.key === 'Enter') {
        event.preventDefault()
        commitCustomWidth()
        ;(event.target as HTMLInputElement | null)?.blur()
        focusEditorIfNeeded()
    } else if (event.key === 'Escape') {
        event.preventDefault()
        customWidthInput.value = formatWidthForInput(normalizedWidth.value)
        ;(event.target as HTMLInputElement | null)?.blur()
        focusEditorIfNeeded()
    }
}

const onCustomWidthFocus = (event: FocusEvent) => {
    isToolbarFocused.value = true
    const input = event.target as HTMLInputElement | null
    input?.select()
}

const onCustomWidthBlur = () => {
    isToolbarFocused.value = false
    commitCustomWidth()
}

const beginDragResize = (event: MouseEvent, direction: 'left' | 'right') => {
    if (!isEditable.value) return
    event.preventDefault()
    event.stopPropagation()
    isResizing.value = true

    const startX = event.clientX
    const startWidth = wrapperRef.value?.offsetWidth || imgRef.value?.offsetWidth || 200
    const containerWidth = wrapperRef.value?.parentElement?.clientWidth || 0
    // 居中对齐时向单侧拖拽，视觉上两侧对称变化，系数按 2 计算手感更跟手
    const deltaMultiplier = currentAlign.value === 'center' ? 2 : 1
    let snappedFull = false
    let latestWidth = startWidth

    dragWidthStyle.value = `${Math.round(startWidth)}px`
    dragBadgeText.value = `${Math.round(startWidth)}px`

    const onMouseMove = (e: MouseEvent) => {
        const rawDelta = direction === 'right' ? e.clientX - startX : startX - e.clientX
        const candidateWidth = Math.max(50, Math.round(startWidth + rawDelta * deltaMultiplier))
        if (containerWidth > 0 && candidateWidth >= containerWidth * 0.96) {
            snappedFull = true
            latestWidth = containerWidth
            dragWidthStyle.value = '100%'
            dragBadgeText.value = '100%'
        } else {
            snappedFull = false
            latestWidth = containerWidth > 0 ? Math.min(candidateWidth, containerWidth) : candidateWidth
            dragWidthStyle.value = `${latestWidth}px`
            dragBadgeText.value = `${latestWidth}px`
        }
    }

    const onMouseUp = () => {
        isResizing.value = false
        document.removeEventListener('mousemove', onMouseMove)
        document.removeEventListener('mouseup', onMouseUp)

        const finalAttr: ImageWidthValue = snappedFull ? '100%' : Math.max(50, Math.round(latestWidth))
        dragWidthStyle.value = null
        dragBadgeText.value = ''
        props.updateAttributes({ width: finalAttr })
        customWidthInput.value = formatWidthForInput(finalAttr)
        focusEditorIfNeeded()
    }

    document.addEventListener('mousemove', onMouseMove)
    document.addEventListener('mouseup', onMouseUp)
}

const startResize = (event: MouseEvent) => beginDragResize(event, 'right')
const startResizeLeft = (event: MouseEvent) => beginDragResize(event, 'left')
</script>

<template>
    <NodeViewWrapper as="div" class="resizable-image-node" :class="alignClass">
        <div
            ref="wrapperRef"
            class="resizable-image-wrapper"
            :class="{
                'is-selected': selected,
                'is-resizing': isResizing,
                'has-explicit-width': hasExplicitWidth,
            }"
            :style="wrapperStyle"
        >
            <img
                ref="imgRef"
                :src="imgSrc"
                :alt="imgAlt"
                :title="imgTitle"
                draggable="false"
            />

            <!-- 选中态悬浮快捷工具栏 -->
            <div
                v-if="showToolbar"
                class="image-floating-toolbar"
                :class="toolbarPositionClass"
                contenteditable="false"
                @mousedown.stop
                @click.stop
            >
                <div class="toolbar-group">
                    <button
                        v-for="preset in PRESET_WIDTHS"
                        :key="preset"
                        type="button"
                        class="toolbar-btn preset-btn"
                        :class="{ 'is-active': normalizedWidth === preset }"
                        :title="preset === '100%'
                            ? t('editor.toolbar.imageToolbar.fullWidth')
                            : t('editor.toolbar.imageToolbar.presetWidth', { size: preset })"
                        @click="applyPresetWidth(preset)"
                    >{{ preset }}</button>
                </div>

                <span class="toolbar-divider"></span>

                <div class="toolbar-group">
                    <input
                        v-model="customWidthInput"
                        type="text"
                        class="width-input"
                        :placeholder="t('editor.toolbar.imageToolbar.customWidthPlaceholder')"
                        :title="t('editor.toolbar.imageToolbar.customWidthTitle')"
                        @focus="onCustomWidthFocus"
                        @blur="onCustomWidthBlur"
                        @keydown="onCustomWidthKeydown"
                    />
                </div>

                <span class="toolbar-divider"></span>

                <div class="toolbar-group">
                    <button
                        type="button"
                        class="toolbar-btn icon-btn"
                        :class="{ 'is-active': currentAlign === 'left' }"
                        :title="t('editor.toolbar.alignLeft')"
                        @click="applyAlign('left')"
                    >
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
                            <line x1="3" y1="6" x2="21" y2="6" />
                            <line x1="3" y1="12" x2="15" y2="12" />
                            <line x1="3" y1="18" x2="19" y2="18" />
                        </svg>
                    </button>
                    <button
                        type="button"
                        class="toolbar-btn icon-btn"
                        :class="{ 'is-active': currentAlign === 'center' }"
                        :title="t('editor.toolbar.alignCenter')"
                        @click="applyAlign('center')"
                    >
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
                            <line x1="3" y1="6" x2="21" y2="6" />
                            <line x1="6" y1="12" x2="18" y2="12" />
                            <line x1="4" y1="18" x2="20" y2="18" />
                        </svg>
                    </button>
                    <button
                        type="button"
                        class="toolbar-btn icon-btn"
                        :class="{ 'is-active': currentAlign === 'right' }"
                        :title="t('editor.toolbar.alignRight')"
                        @click="applyAlign('right')"
                    >
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
                            <line x1="3" y1="6" x2="21" y2="6" />
                            <line x1="9" y1="12" x2="21" y2="12" />
                            <line x1="5" y1="18" x2="21" y2="18" />
                        </svg>
                    </button>
                </div>

                <span class="toolbar-divider"></span>

                <button
                    type="button"
                    class="toolbar-btn reset-btn"
                    :class="{ 'is-active': normalizedWidth === null }"
                    :title="t('editor.toolbar.imageToolbar.originalSizeTitle')"
                    @click="resetOriginalSize"
                >{{ t('editor.toolbar.imageToolbar.originalSize') }}</button>
            </div>

            <!-- 拖拽中的实时宽度提示 -->
            <div v-if="isResizing && dragBadgeText" class="resize-size-badge" contenteditable="false">
                {{ dragBadgeText }}
            </div>

            <template v-if="isEditable && (selected || isResizing)">
                <div class="resize-handle handle-tl" @mousedown="startResizeLeft"></div>
                <div class="resize-handle handle-tr" @mousedown="startResize"></div>
                <div class="resize-handle handle-bl" @mousedown="startResizeLeft"></div>
                <div class="resize-handle handle-br" @mousedown="startResize"></div>
            </template>
        </div>
    </NodeViewWrapper>
</template>

<style scoped>
.resizable-image-node {
    display: flex;
    width: 100%;
    margin: 1.25em 0;
    line-height: 0;
}

.resizable-image-node.align-left {
    justify-content: flex-start;
}

.resizable-image-node.align-center {
    justify-content: center;
}

.resizable-image-node.align-right {
    justify-content: flex-end;
}

.resizable-image-wrapper {
    position: relative;
    display: inline-block;
    max-width: 100%;
    line-height: 0;
    vertical-align: bottom;
    margin-top: 0;
    margin-bottom: 0;
}

/* 关键修复：覆盖 prose 默认给 img 加的 margin */
.resizable-image-wrapper img {
    display: block;
    max-width: 100%;
    height: auto;
    border-radius: 4px;
    margin: 0 !important;
    padding: 0 !important;
    background: transparent;
    user-select: none;
    -webkit-user-select: none;
    -webkit-user-drag: none;
    backface-visibility: hidden;
    transform: translateZ(0);
    will-change: width;
    transition: box-shadow 0.15s ease;
}

.resizable-image-wrapper.has-explicit-width img {
    width: 100%;
}

.resizable-image-wrapper.is-selected img {
    box-shadow: 0 0 0 2px #3b82f6;
}

.resizable-image-wrapper.is-resizing img {
    box-shadow: 0 0 0 2px #3b82f6;
    opacity: 1;
}

/* 悬浮快捷工具栏 */
.image-floating-toolbar {
    position: absolute;
    bottom: calc(100% + 10px);
    z-index: 30;
    display: inline-flex;
    flex-wrap: nowrap;
    align-items: center;
    gap: 4px;
    width: max-content;
    max-width: none;
    padding: 4px 6px;
    border-radius: 10px;
    background: rgba(255, 255, 255, 0.96);
    border: 1px solid rgba(226, 232, 240, 0.95);
    box-shadow: 0 8px 24px rgba(15, 23, 42, 0.12), 0 2px 6px rgba(15, 23, 42, 0.06);
    backdrop-filter: blur(10px);
    -webkit-backdrop-filter: blur(10px);
    white-space: nowrap !important;
    word-break: keep-all;
    line-height: 1;
    user-select: none;
}

.image-floating-toolbar.is-below {
    bottom: auto;
    top: calc(100% + 10px);
}

.image-floating-toolbar.pos-center {
    left: 50%;
    transform: translateX(-50%);
}

.image-floating-toolbar.pos-left {
    left: 0;
}

.image-floating-toolbar.pos-right {
    right: 0;
}

.toolbar-group {
    display: inline-flex;
    align-items: center;
    gap: 2px;
}

.toolbar-divider {
    width: 1px;
    height: 16px;
    margin: 0 2px;
    background: rgba(148, 163, 184, 0.35);
    flex-shrink: 0;
}

.toolbar-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    width: auto;
    height: 26px;
    padding: 0 7px;
    border: none;
    border-radius: 6px;
    background: transparent;
    color: #475569;
    font-size: 12px;
    font-weight: 500;
    white-space: nowrap !important;
    word-break: keep-all;
    line-height: 1;
    cursor: pointer;
    transition: background-color 0.15s ease, color 0.15s ease;
}

.toolbar-btn:hover {
    background: rgba(148, 163, 184, 0.16);
    color: #0f172a;
}

.toolbar-btn.is-active {
    background: rgba(59, 130, 246, 0.14);
    color: #2563eb;
    font-weight: 600;
}

.toolbar-btn.icon-btn {
    width: 26px;
    padding: 0;
}

.toolbar-btn.icon-btn svg {
    width: 14px;
    height: 14px;
}

.width-input {
    width: 78px;
    height: 26px;
    padding: 0 7px;
    border: 1px solid rgba(203, 213, 225, 0.9);
    border-radius: 6px;
    background: rgba(248, 250, 252, 0.9);
    color: #1e293b;
    font-size: 12px;
    line-height: 24px;
    outline: none;
    transition: border-color 0.15s ease, background-color 0.15s ease, box-shadow 0.15s ease;
}

.width-input::placeholder {
    color: #94a3b8;
    font-size: 11px;
}

.width-input:focus {
    border-color: #3b82f6;
    background: #ffffff;
    box-shadow: 0 0 0 2px rgba(59, 130, 246, 0.15);
}

.resize-size-badge {
    position: absolute;
    right: 8px;
    bottom: 8px;
    z-index: 20;
    padding: 4px 8px;
    border-radius: 6px;
    background: rgba(15, 23, 42, 0.8);
    color: #f8fafc;
    font-size: 12px;
    font-weight: 500;
    line-height: 1.2;
    pointer-events: none;
}

.resize-handle {
    position: absolute;
    width: 8px;
    height: 8px;
    background: #3b82f6;
    border: 1.5px solid #fff;
    border-radius: 1px;
    z-index: 10;
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.25);
}

.handle-tl { top: -4px; left: -4px; cursor: nwse-resize; }
.handle-tr { top: -4px; right: -4px; cursor: nesw-resize; }
.handle-bl { bottom: -4px; left: -4px; cursor: nesw-resize; }
.handle-br { bottom: -4px; right: -4px; cursor: nwse-resize; }

.resize-handle:hover {
    background: #2563eb;
    transform: scale(1.3);
}
</style>

<style>
.dark .image-floating-toolbar {
    background: rgba(30, 41, 59, 0.96);
    border-color: rgba(71, 85, 105, 0.8);
    box-shadow: 0 10px 28px rgba(0, 0, 0, 0.42);
}

.dark .image-floating-toolbar .toolbar-divider {
    background: rgba(148, 163, 184, 0.25);
}

.dark .image-floating-toolbar .toolbar-btn {
    color: #cbd5e1;
}

.dark .image-floating-toolbar .toolbar-btn:hover {
    background: rgba(148, 163, 184, 0.16);
    color: #f8fafc;
}

.dark .image-floating-toolbar .toolbar-btn.is-active {
    background: rgba(59, 130, 246, 0.25);
    color: #60a5fa;
}

.dark .image-floating-toolbar .width-input {
    border-color: rgba(71, 85, 105, 0.9);
    background: rgba(15, 23, 42, 0.72);
    color: #e2e8f0;
}

.dark .image-floating-toolbar .width-input:focus {
    border-color: #60a5fa;
    background: rgba(15, 23, 42, 0.95);
    box-shadow: 0 0 0 2px rgba(96, 165, 250, 0.22);
}
</style>
