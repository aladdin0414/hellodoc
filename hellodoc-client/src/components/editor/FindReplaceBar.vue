<script setup lang="ts">
import { ref, computed, nextTick } from 'vue'
import { useI18n } from 'vue-i18n'

const { t } = useI18n()

const props = defineProps<{
    visible: boolean
    searchTerm: string
    replaceTerm: string
    showReplace: boolean
    caseSensitive: boolean
    wholeWord: boolean
    regex: boolean
    regexError: string | null
    totalMatches: number
    currentIndex: number
    isReadOnly?: boolean
}>()

const emit = defineEmits<{
    'update:searchTerm': [value: string]
    'update:replaceTerm': [value: string]
    'update:showReplace': [value: boolean]
    'toggleCaseSensitive': []
    'toggleWholeWord': []
    'toggleRegex': []
    'next': []
    'previous': []
    'replaceCurrent': []
    'replaceAll': []
    'close': []
}>()

const searchInputRef = ref<HTMLInputElement | null>(null)
const replaceInputRef = ref<HTMLInputElement | null>(null)

const focusSearchInput = async (selectAll = true) => {
    await nextTick()
    const input = searchInputRef.value
    if (!input) return
    input.focus()
    if (selectAll && input.value) {
        input.select()
    }
}

const focusReplaceInput = async () => {
    await nextTick()
    replaceInputRef.value?.focus()
}

defineExpose({
    focusSearchInput,
    focusReplaceInput,
})

const matchCountText = computed(() => {
    if (!props.searchTerm) return ''
    if (props.regexError) return t('editor.findReplace.invalidRegex')
    if (props.totalMatches === 0) return t('editor.findReplace.noResults')
    return `${props.currentIndex + 1} / ${props.totalMatches}`
})

const onSearchKeydown = (e: KeyboardEvent) => {
    if (e.isComposing) return
    if (e.key === 'Enter') {
        e.preventDefault()
        if (e.shiftKey) {
            emit('previous')
        } else {
            emit('next')
        }
    } else if (e.key === 'Escape') {
        e.preventDefault()
        emit('close')
    }
}

const onReplaceKeydown = (e: KeyboardEvent) => {
    if (e.isComposing) return
    if (e.key === 'Enter') {
        e.preventDefault()
        if (!props.isReadOnly && props.totalMatches > 0) {
            emit('replaceCurrent')
        }
    } else if (e.key === 'Escape') {
        e.preventDefault()
        emit('close')
    }
}
</script>

<template>
    <div
        v-if="visible"
        class="find-replace-bar absolute top-2 right-4 z-20 w-[372px] max-w-[calc(100vw-2rem)] rounded-xl border border-slate-200 dark:border-slate-700 bg-white/95 dark:bg-[#1e2430]/95 backdrop-blur-md shadow-lg px-2.5 py-2 text-xs select-none"
        @click.stop
        @mousedown.stop
    >
        <!-- 查找行 -->
        <div class="flex items-center gap-1.5">
            <!-- 展开/收起替换行按钮 -->
            <button
                v-if="!isReadOnly"
                type="button"
                class="fr-icon-btn shrink-0"
                :title="showReplace ? t('editor.findReplace.collapseReplace') : t('editor.findReplace.expandReplace')"
                @click="emit('update:showReplace', !showReplace)"
            >
                <svg
                    viewBox="0 0 24 24"
                    class="w-3.5 h-3.5 transition-transform duration-150"
                    :class="{ 'rotate-90': showReplace }"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="2"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                >
                    <path d="m9 18 6-6-6-6" />
                </svg>
            </button>

            <!-- 查找输入框容器 -->
            <div
                class="flex-1 min-w-0 flex items-center gap-1 rounded-lg border bg-slate-50 dark:bg-[#131720] px-2 py-1 transition-colors"
                :class="regexError
                    ? 'border-rose-400 dark:border-rose-500'
                    : 'border-slate-200 dark:border-slate-700 focus-within:border-indigo-500 dark:focus-within:border-indigo-400'"
            >
                <input
                    ref="searchInputRef"
                    type="text"
                    :value="searchTerm"
                    :placeholder="t('editor.findReplace.findPlaceholder')"
                    class="flex-1 min-w-0 bg-transparent text-xs text-slate-800 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500 outline-none"
                    @input="emit('update:searchTerm', ($event.target as HTMLInputElement).value)"
                    @keydown="onSearchKeydown"
                />

                <!-- 选项切换按钮 -->
                <div class="flex items-center gap-0.5 shrink-0">
                    <button
                        type="button"
                        class="fr-opt-btn"
                        :class="{ 'is-active': caseSensitive }"
                        :title="t('editor.findReplace.caseSensitive')"
                        @click="emit('toggleCaseSensitive')"
                    >
                        Aa
                    </button>
                    <button
                        type="button"
                        class="fr-opt-btn"
                        :class="{ 'is-active': wholeWord }"
                        :title="t('editor.findReplace.wholeWord')"
                        @click="emit('toggleWholeWord')"
                    >
                        <span class="underline decoration-1 underline-offset-2">ab</span>
                    </button>
                    <button
                        type="button"
                        class="fr-opt-btn font-mono"
                        :class="{ 'is-active': regex }"
                        :title="t('editor.findReplace.regex')"
                        @click="emit('toggleRegex')"
                    >
                        .*
                    </button>
                </div>
            </div>

            <!-- 匹配计数 -->
            <span
                v-if="searchTerm"
                class="shrink-0 min-w-[44px] text-right font-mono text-[11px] tabular-nums"
                :class="regexError || totalMatches === 0 ? 'text-rose-500 dark:text-rose-400' : 'text-slate-500 dark:text-slate-400'"
                :title="regexError || undefined"
            >
                {{ matchCountText }}
            </span>

            <!-- 上一个 / 下一个 / 关闭 -->
            <div class="flex items-center gap-0.5 shrink-0">
                <button
                    type="button"
                    class="fr-icon-btn"
                    :disabled="totalMatches === 0"
                    :title="t('editor.findReplace.previous')"
                    @click="emit('previous')"
                >
                    <svg viewBox="0 0 24 24" class="w-3.5 h-3.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                        <path d="m18 15-6-6-6 6" />
                    </svg>
                </button>
                <button
                    type="button"
                    class="fr-icon-btn"
                    :disabled="totalMatches === 0"
                    :title="t('editor.findReplace.next')"
                    @click="emit('next')"
                >
                    <svg viewBox="0 0 24 24" class="w-3.5 h-3.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                        <path d="m6 9 6 6 6-6" />
                    </svg>
                </button>
                <button
                    type="button"
                    class="fr-icon-btn"
                    :title="t('editor.findReplace.close')"
                    @click="emit('close')"
                >
                    <svg viewBox="0 0 24 24" class="w-3.5 h-3.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                        <path d="M18 6 6 18" />
                        <path d="m6 6 12 12" />
                    </svg>
                </button>
            </div>
        </div>

        <!-- 替换行 -->
        <div v-if="showReplace && !isReadOnly" class="flex items-center gap-1.5 mt-1.5 pl-6">
            <div class="flex-1 min-w-0 flex items-center rounded-lg border border-slate-200 dark:border-slate-700 focus-within:border-indigo-500 dark:focus-within:border-indigo-400 bg-slate-50 dark:bg-[#131720] px-2 py-1 transition-colors">
                <input
                    ref="replaceInputRef"
                    type="text"
                    :value="replaceTerm"
                    :placeholder="t('editor.findReplace.replacePlaceholder')"
                    class="flex-1 min-w-0 bg-transparent text-xs text-slate-800 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500 outline-none"
                    @input="emit('update:replaceTerm', ($event.target as HTMLInputElement).value)"
                    @keydown="onReplaceKeydown"
                />
            </div>

            <button
                type="button"
                class="fr-action-btn"
                :disabled="totalMatches === 0 || !!regexError"
                :title="t('editor.findReplace.replaceOne')"
                @click="emit('replaceCurrent')"
            >
                {{ t('editor.findReplace.replaceOne') }}
            </button>
            <button
                type="button"
                class="fr-action-btn"
                :disabled="totalMatches === 0 || !!regexError"
                :title="t('editor.findReplace.replaceAll')"
                @click="emit('replaceAll')"
            >
                {{ t('editor.findReplace.replaceAll') }}
            </button>
        </div>
    </div>
</template>

<style scoped>
.fr-icon-btn {
    @apply w-6 h-6 inline-flex items-center justify-center rounded-md text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-700/70 hover:text-slate-700 dark:hover:text-slate-200 disabled:opacity-35 disabled:pointer-events-none transition-colors;
}

.fr-opt-btn {
    @apply px-1.5 h-5 inline-flex items-center justify-center rounded text-[11px] font-semibold text-slate-500 dark:text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-700/70 transition-colors;
}

.fr-opt-btn.is-active {
    @apply bg-indigo-100 text-indigo-700 dark:bg-indigo-900/50 dark:text-indigo-300;
}

.fr-action-btn {
    @apply px-2 h-7 inline-flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-40 disabled:pointer-events-none transition-colors shrink-0;
}
</style>
