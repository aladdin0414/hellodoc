<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { Diff } from 'vue-diff'
import 'vue-diff/dist/index.css'
import BaseDialog from '../shared/BaseDialog.vue'

const props = defineProps<{
    visible: boolean
    selectedRevision: any
    diffLoading: boolean
    diffCompareData: { prev: string; current: string }
    isDark: boolean
    currentVersion?: number
    customTitle?: string
    confirmText?: string
}>()

const emit = defineEmits<{
    close: []
    restore: []
}>()

const { t } = useI18n()
const diffMode = ref<'split' | 'unified'>('split')

const isMcpRevision = computed(() => {
    const rev = props.selectedRevision
    return rev?.type === 'mcp' || rev?.type === 'MCP' || (typeof rev?.message === 'string' && rev.message.startsWith('MCP:'))
})

const isAutoRevision = computed(() => {
    const rev = props.selectedRevision
    return !isMcpRevision.value && ['auto', 'AUTO'].includes(rev?.type)
})

const revisionBadgeText = computed(() => {
    if (isMcpRevision.value) return t('editor.mcpRevisionBadge')
    if (isAutoRevision.value) return t('editor.autoSave')
    return t('editor.manualCommit')
})

const revisionBadgeClass = computed(() => {
    if (isMcpRevision.value) {
        return 'bg-violet-100 text-violet-700 dark:bg-violet-900/40 dark:text-violet-300'
    }
    if (!isAutoRevision.value) {
        return 'bg-indigo-50 text-indigo-700 dark:bg-indigo-900/40 dark:text-indigo-300'
    }
    return 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
})

// 轻量行级增删统计（以频率计数近似，避免大文档 LCS 阻塞主线程）
const diffStats = computed(() => {
    if (props.diffLoading) return { added: 0, removed: 0 }
    const prevLines = (props.diffCompareData.prev || '').split('\n')
    const currLines = (props.diffCompareData.current || '').split('\n')
    const prevCounts = new Map<string, number>()
    for (const line of prevLines) {
        prevCounts.set(line, (prevCounts.get(line) || 0) + 1)
    }
    let matched = 0
    for (const line of currLines) {
        const left = prevCounts.get(line) || 0
        if (left > 0) {
            prevCounts.set(line, left - 1)
            matched += 1
        }
    }
    return {
        added: Math.max(0, currLines.length - matched),
        removed: Math.max(0, prevLines.length - matched)
    }
})
</script>

<template>
    <BaseDialog :show="visible" z-index-class="z-[300]" max-width-class="max-w-none"
        panel-class="w-11/12 h-5/6 flex flex-col animate-in fade-in zoom-in duration-200 dark:bg-[#161b22] overflow-hidden border border-slate-200 dark:border-gray-800" @close="emit('close')">
        <!-- 方案 A 精修头部 -->
        <div
            class="px-5 py-3.5 border-b border-slate-200/80 dark:border-gray-800 flex flex-wrap items-center justify-between gap-3 shrink-0 bg-slate-50/80 dark:bg-[#161b22]">
            <div class="flex items-center gap-3 min-w-0 flex-wrap">
                <h3 v-if="customTitle" class="text-sm font-bold text-slate-900 dark:text-gray-100 truncate">
                    {{ customTitle }}
                </h3>
                <div v-else class="flex items-center gap-2 text-xs flex-wrap">
                    <span class="font-bold font-mono px-2 py-0.5 rounded-md" :class="revisionBadgeClass">
                        V{{ selectedRevision?.version }} · {{ revisionBadgeText }}
                    </span>
                    <span class="text-slate-400">→</span>
                    <span class="font-bold font-mono px-2 py-0.5 rounded-md bg-slate-200/70 text-slate-700 dark:bg-gray-800 dark:text-gray-200">
                        {{ t('editor.diffCurrentLabel') }}<template v-if="currentVersion"> (V{{ currentVersion }})</template>
                    </span>
                </div>

                <div v-if="!diffLoading" class="hidden sm:flex items-center gap-2 text-[11px] font-mono">
                    <span class="text-emerald-600 dark:text-emerald-400 font-semibold">
                        {{ t('editor.diffLinesAdded', { count: diffStats.added }) }}
                    </span>
                    <span class="text-rose-500 dark:text-rose-400 font-semibold">
                        {{ t('editor.diffLinesRemoved', { count: diffStats.removed }) }}
                    </span>
                </div>

                <span v-if="diffLoading" class="inline-flex items-center text-xs text-indigo-500 font-medium">
                    <svg class="animate-spin mr-1.5 h-3.5 w-3.5" fill="none" viewBox="0 0 24 24">
                        <circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4" />
                        <path class="opacity-75" fill="currentColor"
                            d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
                    </svg>
                    {{ t('common.loading') }}
                </span>
            </div>

            <div class="flex items-center gap-2.5">
                <!-- 双栏 / 单栏分段切换 -->
                <div class="grid grid-cols-2 p-0.5 rounded-xl bg-slate-200/60 dark:bg-[#0d1117] border border-slate-200/60 dark:border-gray-800">
                    <button type="button" @click="diffMode = 'split'"
                        class="px-2.5 py-1 rounded-lg text-[11px] transition-all"
                        :class="diffMode === 'split'
                            ? 'bg-white dark:bg-[#1e242c] text-slate-900 dark:text-white font-bold shadow-sm'
                            : 'text-slate-500 dark:text-gray-400 font-semibold hover:text-slate-800 dark:hover:text-gray-200'">
                        {{ t('editor.diffModeSplit') }}
                    </button>
                    <button type="button" @click="diffMode = 'unified'"
                        class="px-2.5 py-1 rounded-lg text-[11px] transition-all"
                        :class="diffMode === 'unified'
                            ? 'bg-white dark:bg-[#1e242c] text-slate-900 dark:text-white font-bold shadow-sm'
                            : 'text-slate-500 dark:text-gray-400 font-semibold hover:text-slate-800 dark:hover:text-gray-200'">
                        {{ t('editor.diffModeUnified') }}
                    </button>
                </div>

                <button @click="emit('restore')"
                    class="px-3.5 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs rounded-xl shadow-sm transition-colors">
                    {{ confirmText || (selectedRevision?.version ? t('editor.diffRestoreVersion', { version: selectedRevision.version }) : t('editor.restoreToRevision')) }}
                </button>
                <button @click="emit('close')"
                    class="p-1.5 text-slate-400 hover:text-slate-600 hover:bg-slate-200/60 dark:hover:bg-gray-800 rounded-lg transition-colors">
                    <svg class="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
                    </svg>
                </button>
            </div>
        </div>

        <!-- Diff 主体容器 -->
        <div class="flex-1 overflow-auto bg-white dark:bg-[#0d1117] scrollbar-subtle">
            <template v-if="!diffLoading">
                <Diff :mode="diffMode" :theme="isDark ? 'dark' : 'light'" :prev="diffCompareData.prev"
                    :current="diffCompareData.current" language="markdown"
                    class="hellodoc-diff-view" />
            </template>
        </div>
    </BaseDialog>
</template>

<style scoped>
.hellodoc-diff-view {
    border: none !important;
    border-radius: 0 !important;
}
.hellodoc-diff-view :deep(.vue-diff-viewer),
.hellodoc-diff-view :deep(.vue-diff-row),
.hellodoc-diff-view :deep(pre),
.hellodoc-diff-view :deep(code) {
    font-size: 12px !important;
    line-height: 1.5 !important;
    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace !important;
}
</style>
