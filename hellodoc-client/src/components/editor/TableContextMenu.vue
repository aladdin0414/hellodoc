<script setup lang="ts">
import { ref, watch, nextTick, onMounted, onBeforeUnmount, computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { Editor } from '@tiptap/core'

const { t } = useI18n()

const props = defineProps<{
    visible: boolean
    x: number
    y: number
    editor?: Editor
}>()

const emit = defineEmits<{
    close: []
}>()

const menuRef = ref<HTMLElement | null>(null)
const adjustedPos = ref({ x: 0, y: 0 })

const updatePosition = async () => {
    if (!props.visible) return
    adjustedPos.value = { x: props.x, y: props.y }
    await nextTick()
    if (!props.visible || !menuRef.value) return
    const rect = menuRef.value.getBoundingClientRect()
    const margin = 8
    adjustedPos.value = {
        x: Math.max(margin, Math.min(props.x, window.innerWidth - rect.width - margin)),
        y: Math.max(margin, Math.min(props.y, window.innerHeight - rect.height - margin)),
    }
}

watch(() => [props.visible, props.x, props.y], updatePosition, { flush: 'post' })

const handleOutsideClick = (event: MouseEvent) => {
    if (!props.visible) return
    const target = event.target as HTMLElement | null
    if (menuRef.value && target && menuRef.value.contains(target)) return
    emit('close')
}

const handleKeydown = (event: KeyboardEvent) => {
    if (props.visible && event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        emit('close')
    }
}

onMounted(() => {
    window.addEventListener('resize', updatePosition)
    window.addEventListener('mousedown', handleOutsideClick, true)
    window.addEventListener('keydown', handleKeydown, true)
})

onBeforeUnmount(() => {
    window.removeEventListener('resize', updatePosition)
    window.removeEventListener('mousedown', handleOutsideClick, true)
    window.removeEventListener('keydown', handleKeydown, true)
})

const canMergeCells = computed(() => !!props.editor?.can().mergeCells())
const canSplitCell = computed(() => !!props.editor?.can().splitCell())
const canDeleteRow = computed(() => !!props.editor?.can().deleteRow())
const canDeleteColumn = computed(() => !!props.editor?.can().deleteColumn())

const runCommand = (action: () => boolean | undefined) => {
    action()
    emit('close')
}
</script>

<template>
    <Teleport to="body">
        <div
            v-if="visible"
            ref="menuRef"
            role="menu"
            class="table-context-menu fixed z-50 min-w-[184px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white/95 dark:bg-[#1e2430]/95 backdrop-blur-md shadow-xl py-1.5 text-xs text-slate-700 dark:text-slate-200 select-none"
            :style="{ left: `${adjustedPos.x}px`, top: `${adjustedPos.y}px` }"
            @contextmenu.prevent
            @mousedown.stop
        >
            <!-- 行操作 -->
            <button
                type="button"
                role="menuitem"
                class="tcm-item"
                @click="runCommand(() => editor?.chain().focus().addRowBefore().run())"
            >
                <svg viewBox="0 0 24 24" class="tcm-icon" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M12 5v6" /><path d="M9 8h6" /><rect x="3" y="14" width="18" height="6" rx="1" />
                </svg>
                <span>{{ t('editor.tableMenu.addRowBefore') }}</span>
            </button>
            <button
                type="button"
                role="menuitem"
                class="tcm-item"
                @click="runCommand(() => editor?.chain().focus().addRowAfter().run())"
            >
                <svg viewBox="0 0 24 24" class="tcm-icon" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <rect x="3" y="4" width="18" height="6" rx="1" /><path d="M12 13v6" /><path d="M9 16h6" />
                </svg>
                <span>{{ t('editor.tableMenu.addRowAfter') }}</span>
            </button>
            <button
                type="button"
                role="menuitem"
                class="tcm-item text-rose-600 dark:text-rose-400"
                :disabled="!canDeleteRow"
                @click="runCommand(() => editor?.chain().focus().deleteRow().run())"
            >
                <svg viewBox="0 0 24 24" class="tcm-icon" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <rect x="3" y="9" width="18" height="6" rx="1" /><path d="M9 12h6" />
                </svg>
                <span>{{ t('editor.tableMenu.deleteRow') }}</span>
            </button>

            <div class="my-1 border-t border-slate-100 dark:border-slate-700/80"></div>

            <!-- 列操作 -->
            <button
                type="button"
                role="menuitem"
                class="tcm-item"
                @click="runCommand(() => editor?.chain().focus().addColumnBefore().run())"
            >
                <svg viewBox="0 0 24 24" class="tcm-icon" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M5 12h6" /><path d="M8 9v6" /><rect x="14" y="3" width="6" height="18" rx="1" />
                </svg>
                <span>{{ t('editor.tableMenu.addColumnBefore') }}</span>
            </button>
            <button
                type="button"
                role="menuitem"
                class="tcm-item"
                @click="runCommand(() => editor?.chain().focus().addColumnAfter().run())"
            >
                <svg viewBox="0 0 24 24" class="tcm-icon" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <rect x="4" y="3" width="6" height="18" rx="1" /><path d="M13 12h6" /><path d="M16 9v6" />
                </svg>
                <span>{{ t('editor.tableMenu.addColumnAfter') }}</span>
            </button>
            <button
                type="button"
                role="menuitem"
                class="tcm-item text-rose-600 dark:text-rose-400"
                :disabled="!canDeleteColumn"
                @click="runCommand(() => editor?.chain().focus().deleteColumn().run())"
            >
                <svg viewBox="0 0 24 24" class="tcm-icon" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <rect x="9" y="3" width="6" height="18" rx="1" /><path d="M12 9v6" />
                </svg>
                <span>{{ t('editor.tableMenu.deleteColumn') }}</span>
            </button>

            <div class="my-1 border-t border-slate-100 dark:border-slate-700/80"></div>

            <!-- 单元格与表头操作 -->
            <button
                v-if="canMergeCells"
                type="button"
                role="menuitem"
                class="tcm-item"
                @click="runCommand(() => editor?.chain().focus().mergeCells().run())"
            >
                <svg viewBox="0 0 24 24" class="tcm-icon" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <rect x="3" y="4" width="18" height="16" rx="2" /><path d="m8 12 4 0" /><path d="m12 8-4 4 4 4" />
                </svg>
                <span>{{ t('editor.tableMenu.mergeCells') }}</span>
            </button>
            <button
                v-if="canSplitCell"
                type="button"
                role="menuitem"
                class="tcm-item"
                @click="runCommand(() => editor?.chain().focus().splitCell().run())"
            >
                <svg viewBox="0 0 24 24" class="tcm-icon" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <rect x="3" y="4" width="18" height="16" rx="2" /><path d="M12 4v16" />
                </svg>
                <span>{{ t('editor.tableMenu.splitCell') }}</span>
            </button>
            <button
                type="button"
                role="menuitem"
                class="tcm-item"
                @click="runCommand(() => editor?.chain().focus().toggleHeaderRow().run())"
            >
                <svg viewBox="0 0 24 24" class="tcm-icon" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <rect x="3" y="4" width="18" height="16" rx="2" /><path d="M3 10h18" />
                </svg>
                <span>{{ t('editor.tableMenu.toggleHeaderRow') }}</span>
            </button>

            <div class="my-1 border-t border-slate-100 dark:border-slate-700/80"></div>

            <!-- 删除表格 -->
            <button
                type="button"
                role="menuitem"
                class="tcm-item text-rose-600 dark:text-rose-400"
                @click="runCommand(() => editor?.chain().focus().deleteTable().run())"
            >
                <svg viewBox="0 0 24 24" class="tcm-icon" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M3 6h18" /><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6" /><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2" />
                </svg>
                <span>{{ t('editor.tableMenu.deleteTable') }}</span>
            </button>
        </div>
    </Teleport>
</template>

<style scoped>
.tcm-item {
    @apply w-full flex items-center gap-2.5 px-3 py-1.5 text-left hover:bg-slate-100 dark:hover:bg-slate-700/70 disabled:opacity-40 disabled:pointer-events-none transition-colors;
}

.tcm-icon {
    width: 14px;
    height: 14px;
    flex-shrink: 0;
}
</style>
