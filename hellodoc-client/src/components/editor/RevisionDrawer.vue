<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

const props = defineProps<{
    visible: boolean
    revisions: any[]
    revisionsLoading: boolean
    revisionsPage: number
    hasMoreRevisions: boolean
    currentVersion?: number
}>()

const emit = defineEmits<{
    close: []
    viewDiff: [rev: any]
    loadMore: []
}>()

const { t } = useI18n()
const activeFilter = ref<'all' | 'mcp' | 'manual'>('all')

const isMcpRevision = (rev: any) =>
    rev?.type === 'mcp' || rev?.type === 'MCP' || (typeof rev?.message === 'string' && rev.message.startsWith('MCP:'))

const isAutoRevision = (rev: any) =>
    !isMcpRevision(rev) && ['auto', 'AUTO'].includes(rev?.type)

const getRevisionCategory = (rev: any): 'mcp' | 'auto' | 'manual' => {
    if (isMcpRevision(rev)) return 'mcp'
    if (isAutoRevision(rev)) return 'auto'
    return 'manual'
}

const getRevisionBadgeText = (rev: any) => {
    const cat = getRevisionCategory(rev)
    if (cat === 'mcp') return t('editor.mcpRevisionBadge')
    if (cat === 'auto') return t('editor.autoSave')
    return t('editor.manualCommit')
}

const getRevisionBadgeClass = (rev: any) => {
    const cat = getRevisionCategory(rev)
    if (cat === 'mcp') {
        return 'bg-violet-100 text-violet-700 dark:bg-violet-900/40 dark:text-violet-300 border border-violet-200/70 dark:border-violet-800/60'
    }
    if (cat === 'manual') {
        return 'bg-indigo-50 text-indigo-700 dark:bg-indigo-900/40 dark:text-indigo-300 border border-indigo-200/70 dark:border-indigo-800/60'
    }
    return 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
}

const getRevisionDotClass = (rev: any) => {
    const cat = getRevisionCategory(rev)
    if (cat === 'mcp') return 'bg-violet-500'
    if (cat === 'manual') return 'bg-indigo-500'
    return 'bg-slate-300 dark:bg-slate-600'
}

const getRevisionMessage = (rev: any) => {
    const raw = typeof rev?.message === 'string' ? rev.message.trim() : ''
    if (raw === 'MCP: replace') return t('editor.mcpRevisionReplace')
    if (raw === 'MCP: append') return t('editor.mcpRevisionAppend')
    // 自动保存的默认英文 "Auto save" 与徽章重复，过滤掉避免冗余占位
    if (isAutoRevision(rev) && raw.toLowerCase() === 'auto save') return ''
    return raw
}

const isCurrentRevision = (rev: any, globalIndex: number) => {
    if (typeof props.currentVersion === 'number' && props.currentVersion > 0) {
        return rev?.version === props.currentVersion
    }
    return globalIndex === 0
}

const formatDateGroupLabel = (dateInput: string | number | Date) => {
    const d = new Date(dateInput)
    if (Number.isNaN(d.getTime())) return ''
    const now = new Date()
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
    const startOfTarget = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
    const diffDays = Math.round((startOfToday - startOfTarget) / 86400000)
    if (diffDays === 0) return t('editor.revisionToday')
    if (diffDays === 1) return t('editor.revisionYesterday')
    return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`
}

const formatTimeOnly = (dateInput: string | number | Date) => {
    const d = new Date(dateInput)
    if (Number.isNaN(d.getTime())) return ''
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })
}

// 基于完整列表计算字数变化差值，确保筛选后差值依然准确
const deltaByRevisionId = computed(() => {
    const map = new Map<any, number>()
    const list = props.revisions || []
    for (let i = 0; i < list.length - 1; i++) {
        const curr = list[i]
        const prev = list[i + 1]
        if (typeof curr?.wordCount === 'number' && typeof prev?.wordCount === 'number') {
            map.set(curr.id, curr.wordCount - prev.wordCount)
        }
    }
    return map
})

const formatDelta = (revId: any) => {
    const delta = deltaByRevisionId.value.get(revId)
    if (typeof delta !== 'number') return ''
    if (delta > 0) return `+${delta}`
    return `${delta}`
}

const filteredRevisions = computed(() => {
    const list = props.revisions || []
    if (activeFilter.value === 'all') return list
    if (activeFilter.value === 'mcp') return list.filter(isMcpRevision)
    return list.filter(r => getRevisionCategory(r) === 'manual')
})

const groupedRevisions = computed(() => {
    const groups: Array<{ dateLabel: string; items: Array<{ rev: any; globalIndex: number }> }> = []
    const indexById = new Map<any, number>()
    ;(props.revisions || []).forEach((r, idx) => indexById.set(r.id, idx))

    for (const rev of filteredRevisions.value) {
        const dateLabel = formatDateGroupLabel(rev.createdAt)
        let group = groups.find(g => g.dateLabel === dateLabel)
        if (!group) {
            group = { dateLabel, items: [] }
            groups.push(group)
        }
        group.items.push({ rev, globalIndex: indexById.get(rev.id) ?? -1 })
    }
    return groups
})
</script>

<template>
    <div v-if="visible" class="fixed inset-0 z-[250] overflow-hidden" role="dialog" aria-modal="true" @click="emit('close')">
        <div class="absolute inset-0 bg-slate-900/15 backdrop-blur-sm transition-opacity" aria-hidden="true"></div>
        <div class="fixed inset-y-0 right-0 flex max-w-full pl-10">
            <div @click.stop
                class="pointer-events-auto w-screen max-w-md transform transition ease-in-out duration-500 sm:duration-700">
                <div class="flex h-full flex-col bg-white dark:bg-[#161b22] shadow-2xl border-l border-slate-200 dark:border-gray-800">
                    <!-- 头部与分段筛选 -->
                    <div class="bg-slate-50/80 dark:bg-[#161b22] px-4 pt-5 pb-3.5 sm:px-5 border-b border-slate-200/80 dark:border-gray-800 space-y-3 shrink-0">
                        <div class="flex items-start justify-between">
                            <div>
                                <h2 class="text-base font-bold text-slate-900 dark:text-gray-100">{{ t('editor.revisions') }}</h2>
                                <p class="mt-0.5 text-xs text-slate-500 dark:text-gray-400">{{ t('editor.revisionDesc') }}</p>
                            </div>
                            <button type="button" @click="emit('close')"
                                class="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-200/60 dark:hover:bg-gray-800 transition-colors">
                                <span class="sr-only">{{ t('common.close') }}</span>
                                <svg class="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke-width="1.5" stroke="currentColor">
                                    <path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12" />
                                </svg>
                            </button>
                        </div>

                        <!-- 分段胶囊筛选 -->
                        <div class="grid grid-cols-3 p-1 rounded-xl bg-slate-100 dark:bg-[#0d1117] border border-slate-200/60 dark:border-gray-800">
                            <button type="button" @click="activeFilter = 'all'"
                                class="py-1 px-2 rounded-lg text-xs transition-all"
                                :class="activeFilter === 'all'
                                    ? 'bg-white dark:bg-[#1e242c] text-slate-900 dark:text-white font-bold shadow-sm'
                                    : 'text-slate-500 dark:text-gray-400 font-semibold hover:text-slate-800 dark:hover:text-gray-200'">
                                {{ t('editor.revisionFilterAll') }}
                            </button>
                            <button type="button" @click="activeFilter = 'mcp'"
                                class="py-1 px-2 rounded-lg text-xs transition-all"
                                :class="activeFilter === 'mcp'
                                    ? 'bg-white dark:bg-[#1e242c] text-violet-700 dark:text-violet-300 font-bold shadow-sm'
                                    : 'text-slate-500 dark:text-gray-400 font-semibold hover:text-slate-800 dark:hover:text-gray-200'">
                                {{ t('editor.revisionFilterMcp') }}
                            </button>
                            <button type="button" @click="activeFilter = 'manual'"
                                class="py-1 px-2 rounded-lg text-xs transition-all"
                                :class="activeFilter === 'manual'
                                    ? 'bg-white dark:bg-[#1e242c] text-slate-900 dark:text-white font-bold shadow-sm'
                                    : 'text-slate-500 dark:text-gray-400 font-semibold hover:text-slate-800 dark:hover:text-gray-200'">
                                {{ t('editor.revisionFilterManual') }}
                            </button>
                        </div>
                    </div>

                    <!-- 时间轴卡片列表 -->
                    <div class="relative flex-1 px-4 py-4 sm:px-5 overflow-y-auto scrollbar-subtle">
                        <div v-if="revisionsLoading && revisionsPage === 0" class="flex justify-center py-12">
                            <svg class="animate-spin h-7 w-7 text-indigo-600" fill="none" viewBox="0 0 24 24">
                                <circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4" />
                                <path class="opacity-75" fill="currentColor"
                                    d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
                            </svg>
                        </div>

                        <div v-else-if="revisions.length === 0" class="text-center py-12">
                            <p class="text-slate-500 dark:text-gray-400 text-sm">{{ t('editor.noRevisions') }}</p>
                        </div>

                        <div v-else-if="groupedRevisions.length === 0" class="text-center py-12 space-y-3">
                            <p class="text-slate-500 dark:text-gray-400 text-xs">{{ t('editor.revisionEmptyFiltered') }}</p>
                            <button v-if="hasMoreRevisions" @click="emit('loadMore')" :disabled="revisionsLoading"
                                class="text-xs font-bold text-indigo-600 dark:text-indigo-400 hover:underline disabled:opacity-50">
                                {{ revisionsLoading ? t('editor.loadingMore') : t('editor.loadMore') }}
                            </button>
                        </div>

                        <div v-else class="space-y-5 pb-4">
                            <div v-for="group in groupedRevisions" :key="group.dateLabel" class="space-y-2.5">
                                <div class="text-[11px] font-bold text-slate-400 dark:text-gray-500 uppercase tracking-wider px-1">
                                    {{ group.dateLabel }}
                                </div>
                                <div class="relative pl-4 border-l-2 border-slate-100 dark:border-gray-800 space-y-2.5">
                                    <div v-for="{ rev, globalIndex } in group.items" :key="rev.id"
                                        class="group relative p-3 rounded-xl border transition-all"
                                        :class="isCurrentRevision(rev, globalIndex)
                                            ? 'border-indigo-200 dark:border-indigo-800/70 bg-indigo-50/30 dark:bg-indigo-950/20'
                                            : 'border-slate-200/75 dark:border-gray-800 hover:border-slate-300 dark:hover:border-gray-700 bg-white dark:bg-[#161b22]'">
                                        <span class="absolute -left-[21px] top-4 h-2.5 w-2.5 rounded-full ring-4 ring-white dark:ring-[#161b22]"
                                            :class="getRevisionDotClass(rev)"></span>

                                        <div class="flex items-center justify-between gap-2">
                                            <div class="flex items-center gap-1.5 min-w-0 flex-wrap">
                                                <span class="text-xs font-bold font-mono text-slate-900 dark:text-gray-100">
                                                    V{{ rev.version }}
                                                </span>
                                                <span class="px-1.5 py-0.5 rounded text-[10px] font-semibold"
                                                    :class="getRevisionBadgeClass(rev)">
                                                    {{ getRevisionBadgeText(rev) }}
                                                </span>
                                                <span v-if="isCurrentRevision(rev, globalIndex)"
                                                    class="px-1.5 py-0.5 rounded text-[10px] font-bold bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">
                                                    {{ t('editor.revisionCurrent') }}
                                                </span>
                                            </div>
                                            <span class="text-[11px] text-slate-400 font-mono shrink-0">
                                                {{ formatTimeOnly(rev.createdAt) }}
                                            </span>
                                        </div>

                                        <p v-if="getRevisionMessage(rev)" class="mt-1.5 text-xs text-slate-600 dark:text-gray-300 leading-relaxed">
                                            {{ getRevisionMessage(rev) }}
                                        </p>

                                        <div class="mt-2 flex items-center justify-between gap-2 text-[11px]">
                                            <span class="text-slate-400 truncate">
                                                {{ rev.authorName || t('editor.system') }}
                                                <template v-if="typeof rev.wordCount === 'number'">
                                                    · {{ t('editor.revisionWords', { count: rev.wordCount }) }}
                                                    <span v-if="formatDelta(rev.id)"
                                                        :class="deltaByRevisionId.get(rev.id)! >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-500 dark:text-rose-400'">
                                                        ({{ formatDelta(rev.id) }})
                                                    </span>
                                                </template>
                                            </span>
                                            <button @click="emit('viewDiff', rev)"
                                                class="shrink-0 font-semibold text-indigo-600 dark:text-indigo-400 hover:underline">
                                                {{ t('editor.viewChanges') }}
                                            </button>
                                        </div>
                                    </div>
                                </div>
                            </div>

                            <div v-if="hasMoreRevisions" class="pt-3 text-center">
                                <button @click="emit('loadMore')" :disabled="revisionsLoading"
                                    class="text-xs font-bold text-indigo-600 dark:text-indigo-400 hover:text-indigo-500 disabled:opacity-50">
                                    {{ revisionsLoading ? t('editor.loadingMore') : t('editor.loadMore') }}
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    </div>
</template>
