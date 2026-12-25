<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { FileText, Folder, Copy, Check, Lock, X } from 'lucide-vue-next'
import BaseDialog from '../../shared/BaseDialog.vue'
import { getDocumentInfo } from '../../../api/document'

interface DocLike {
    id: number
    name: string
    type: string
    parentId: number | null
}

interface DocInfoPayload {
    id: number
    name: string
    type: string
    status?: string
    isCover?: boolean
    isEncrypted?: boolean
    version?: number
    viewCount?: number
    charCount?: number | null
    authorId?: number | null
    authorName?: string
    lastEditorName?: string
    createdAt?: string | null
    updatedAt?: string | null
}

const props = defineProps<{
    visible: boolean
    kbId: number
    targetDoc: DocLike | null
    documents: DocLike[]
}>()

const emit = defineEmits<{
    close: []
}>()

const { t, locale } = useI18n()

const loading = ref(false)
const loadError = ref(false)
const info = ref<DocInfoPayload | null>(null)
const copiedId = ref(false)

const isFolder = computed(() => (info.value?.type || props.targetDoc?.type) === 'folder')

// 计算文档所在目录路径
const locationPath = computed(() => {
    if (!props.targetDoc) return t('docInfo.rootDir')
    const byId = new Map<number, DocLike>()
    props.documents.forEach(d => byId.set(d.id, d))
    const segments: string[] = []
    let parentId = props.targetDoc.parentId
    const guard = new Set<number>()
    while (parentId != null && !guard.has(parentId)) {
        guard.add(parentId)
        const parent = byId.get(parentId)
        if (!parent) break
        segments.unshift(parent.name)
        parentId = parent.parentId
    }
    return segments.length > 0 ? segments.join(' / ') : t('docInfo.rootDir')
})

const formatDateTime = (raw?: string | null) => {
    if (!raw) return '—'
    const date = new Date(raw)
    if (Number.isNaN(date.getTime())) return raw
    return date.toLocaleString(locale.value === 'en-US' ? 'en-US' : 'zh-CN', {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false
    })
}

const fetchInfo = async () => {
    if (!props.visible || !props.targetDoc) return
    loading.value = true
    loadError.value = false
    info.value = null
    try {
        const res: any = await getDocumentInfo(props.kbId, props.targetDoc.id)
        info.value = res || null
    } catch {
        loadError.value = true
    } finally {
        loading.value = false
    }
}

watch(
    () => [props.visible, props.targetDoc?.id],
    ([visible]) => {
        if (visible) {
            copiedId.value = false
            fetchInfo()
        }
    },
    { immediate: true }
)

const handleCopyId = async () => {
    const id = info.value?.id ?? props.targetDoc?.id
    if (!id) return
    try {
        await navigator.clipboard.writeText(String(id))
        copiedId.value = true
        setTimeout(() => {
            copiedId.value = false
        }, 1600)
    } catch {
        // 忽略剪贴板权限异常
    }
}
</script>

<template>
    <BaseDialog
        :show="visible"
        max-width-class="max-w-md"
        panel-class="animate-in fade-in zoom-in-95 duration-150 ring-1 ring-slate-900/5 dark:ring-gray-700"
        @close="emit('close')"
    >
        <!-- 头部 -->
        <div class="px-6 pt-5 pb-4 border-b border-slate-100 dark:border-gray-700/80 flex items-start justify-between gap-3">
            <div class="flex items-center gap-3 min-w-0">
                <div class="w-9 h-9 rounded-lg bg-slate-100 dark:bg-gray-800 text-slate-600 dark:text-gray-300 flex items-center justify-center shrink-0">
                    <Folder v-if="isFolder" :size="18" />
                    <FileText v-else :size="18" />
                </div>
                <div class="min-w-0">
                    <h3 class="text-[15px] font-semibold text-slate-900 dark:text-gray-100 truncate">
                        {{ info?.name || targetDoc?.name || (isFolder ? t('docInfo.folderTitle') : t('docInfo.title')) }}
                    </h3>
                    <div class="mt-0.5 flex items-center gap-2 text-xs text-slate-400 dark:text-gray-500">
                        <span>{{ isFolder ? t('docInfo.folderTitle') : t('docInfo.title') }}</span>
                        <span v-if="!isFolder && info?.status"
                            class="inline-flex items-center px-1.5 py-0.2 rounded text-[11px] font-medium"
                            :class="info.status === 'published'
                                ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300'
                                : 'bg-slate-100 text-slate-600 dark:bg-gray-800 dark:text-gray-400'">
                            {{ info.status === 'published' ? t('docInfo.published') : t('docInfo.draft') }}
                        </span>
                        <span v-if="info?.isEncrypted"
                            class="inline-flex items-center gap-0.5 text-[11px] text-amber-600 dark:text-amber-400">
                            <Lock :size="11" />
                            <span>{{ t('docInfo.encrypted') }}</span>
                        </span>
                    </div>
                </div>
            </div>
            <button @click="emit('close')"
                class="p-1 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 dark:hover:text-gray-200 dark:hover:bg-gray-800 transition-colors"
                :aria-label="t('docInfo.close')">
                <X :size="16" />
            </button>
        </div>

        <!-- 主体 -->
        <div class="px-6 py-4">
            <div v-if="loading" class="space-y-3 py-2">
                <div v-for="i in 5" :key="i" class="flex items-center justify-between gap-4">
                    <div class="h-3.5 w-20 rounded bg-slate-100 dark:bg-gray-800 animate-pulse"></div>
                    <div class="h-3.5 w-40 rounded bg-slate-100 dark:bg-gray-800 animate-pulse"></div>
                </div>
            </div>

            <div v-else-if="loadError" class="py-8 text-center text-sm text-rose-500">
                {{ t('docInfo.loadFailed') }}
            </div>

            <dl v-else-if="info" class="divide-y divide-slate-100 dark:divide-gray-800 text-[13px]">
                <div class="py-2.5 flex items-center justify-between gap-4">
                    <dt class="text-slate-500 dark:text-gray-400 shrink-0">{{ t('docInfo.location') }}</dt>
                    <dd class="text-slate-800 dark:text-gray-200 font-medium text-right truncate" :title="locationPath">
                        {{ locationPath }}
                    </dd>
                </div>

                <div class="py-2.5 flex items-center justify-between gap-4">
                    <dt class="text-slate-500 dark:text-gray-400 shrink-0">{{ t('docInfo.author') }}</dt>
                    <dd class="text-slate-800 dark:text-gray-200 font-medium text-right">
                        {{ info.authorName || t('docInfo.unknown') }}
                    </dd>
                </div>

                <div class="py-2.5 flex items-center justify-between gap-4">
                    <dt class="text-slate-500 dark:text-gray-400 shrink-0">{{ t('docInfo.createdAt') }}</dt>
                    <dd class="text-slate-700 dark:text-gray-300 font-mono text-xs text-right tabular-nums">
                        {{ formatDateTime(info.createdAt) }}
                    </dd>
                </div>

                <div class="py-2.5 flex items-center justify-between gap-4">
                    <dt class="text-slate-500 dark:text-gray-400 shrink-0">{{ t('docInfo.lastEditor') }}</dt>
                    <dd class="text-slate-800 dark:text-gray-200 font-medium text-right">
                        {{ info.lastEditorName || info.authorName || t('docInfo.unknown') }}
                    </dd>
                </div>

                <div class="py-2.5 flex items-center justify-between gap-4">
                    <dt class="text-slate-500 dark:text-gray-400 shrink-0">{{ t('docInfo.updatedAt') }}</dt>
                    <dd class="text-slate-700 dark:text-gray-300 font-mono text-xs text-right tabular-nums">
                        {{ formatDateTime(info.updatedAt) }}
                    </dd>
                </div>

                <template v-if="!isFolder">
                    <div class="py-2.5 flex items-center justify-between gap-4">
                        <dt class="text-slate-500 dark:text-gray-400 shrink-0">{{ t('docInfo.version') }}</dt>
                        <dd class="text-slate-700 dark:text-gray-300 font-mono text-xs text-right">
                            v{{ info.version ?? 0 }}
                        </dd>
                    </div>

                    <div v-if="info.charCount !== null && info.charCount !== undefined"
                        class="py-2.5 flex items-center justify-between gap-4">
                        <dt class="text-slate-500 dark:text-gray-400 shrink-0">{{ t('docInfo.charCount') }}</dt>
                        <dd class="text-slate-700 dark:text-gray-300 font-mono text-xs text-right tabular-nums">
                            {{ t('docInfo.charsUnit', { count: info.charCount.toLocaleString() }) }}
                        </dd>
                    </div>

                    <div class="py-2.5 flex items-center justify-between gap-4">
                        <dt class="text-slate-500 dark:text-gray-400 shrink-0">{{ t('docInfo.viewCount') }}</dt>
                        <dd class="text-slate-700 dark:text-gray-300 font-mono text-xs text-right tabular-nums">
                            {{ (info.viewCount ?? 0).toLocaleString() }}
                        </dd>
                    </div>
                </template>

                <div class="py-2.5 flex items-center justify-between gap-4">
                    <dt class="text-slate-500 dark:text-gray-400 shrink-0">{{ t('docInfo.docId') }}</dt>
                    <dd class="flex items-center gap-1.5 text-slate-700 dark:text-gray-300 font-mono text-xs">
                        <span>#{{ info.id }}</span>
                        <button @click="handleCopyId"
                            class="p-1 rounded hover:bg-slate-100 dark:hover:bg-gray-800 text-slate-400 hover:text-slate-700 dark:hover:text-gray-200 transition-colors"
                            :title="copiedId ? t('docInfo.copied') : t('docInfo.copyId')">
                            <Check v-if="copiedId" :size="13" class="text-emerald-600" />
                            <Copy v-else :size="13" />
                        </button>
                    </dd>
                </div>
            </dl>
        </div>

        <!-- 底部 -->
        <div class="px-6 py-3.5 bg-slate-50/80 dark:bg-[#161b22] flex justify-end border-t border-slate-100 dark:border-gray-700/80">
            <button @click="emit('close')"
                class="px-4 py-1.5 text-sm font-medium text-slate-700 dark:text-gray-200 bg-white dark:bg-gray-800 border border-slate-200 dark:border-gray-700 rounded-lg hover:bg-slate-50 dark:hover:bg-gray-700 transition-colors">
                {{ t('docInfo.close') }}
            </button>
        </div>
    </BaseDialog>
</template>
