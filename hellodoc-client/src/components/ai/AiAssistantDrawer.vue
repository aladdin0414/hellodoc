<script setup lang="ts">
import { ref, computed, nextTick, watch, onBeforeUnmount } from 'vue'
import { useI18n } from 'vue-i18n'
import 'katex/dist/katex.min.css'
import { message } from '../../utils/message'
import { useAiModels } from '../../composables/useAiModels'
import { getAiModelStatus } from '../../api/aiModel'
import { aiCompletionStream, loadAiConversation, saveAiConversation, type AiChatMessage } from '../../api/ai'
import { renderMarkdownToHtml, formatChineseMarkdown } from '../../utils/markdown'

const props = defineProps<{
  visible: boolean
  documentContext?: string
  docId?: number
  kbId?: number
  docVersion?: number
  isEncrypted?: boolean
  isReadOnly?: boolean
  copyingForAi?: boolean
  waitingForAiSync?: boolean
  aiIntentInput?: string
}>()

const emit = defineEmits<{
  (e: 'update:visible', val: boolean): void
  (e: 'insert-to-doc', content: string, docId?: number): void
  (e: 'update:ai-intent-input', val: string): void
  (e: 'copy-for-ai'): void
}>()

// 默认选中「外部 AI / MCP」Tab
const activeTab = ref<'mcp' | 'chat'>('mcp')
const currentOrigin = typeof window !== 'undefined' ? window.location.origin : ''
const localIntent = computed({
  get: () => props.aiIntentInput ?? '',
  set: (val: string) => emit('update:ai-intent-input', val)
})
const appendPresetIntent = (presetText: string) => {
  const trimmed = localIntent.value.trim()
  localIntent.value = trimmed ? `${trimmed}\n${presetText}` : presetText
}

const { t } = useI18n()
const { activeModels, currentModelId, fetchActiveModels, selectModel, selectedModel, loading, loadError } = useAiModels()
const fallbackConfigured = ref<boolean | null>(null)
const checkingFallback = ref(false)
const fallbackError = ref(false)
const modelState = computed(() => {
  if (loading.value || checkingFallback.value) return 'loading'
  if (loadError.value || fallbackError.value) return 'error'
  if (activeModels.value.length > 0 && selectedModel.value) return 'ready'
  if (fallbackConfigured.value === true) return 'fallback'
  if (fallbackConfigured.value === false) return 'empty'
  return 'loading'
})
const canSend = computed(() => !!props.docId && !historyLoading.value && !historyLoadFailed.value && (modelState.value === 'ready' || modelState.value === 'fallback'))
const statusText = computed(() => {
  if (modelState.value === 'loading') return t('aiDrawer.loadingModels')
  if (modelState.value === 'error') return t('aiDrawer.modelsLoadError')
  if (modelState.value === 'fallback') return t('aiDrawer.usingDefaultConfig')
  return t('aiDrawer.noModel')
})
let modelLoadSequence = 0
const refreshModels = async () => {
  const sequence = ++modelLoadSequence
  checkingFallback.value = true
  fallbackError.value = false
  fallbackConfigured.value = null
  await fetchActiveModels(true)
  if (sequence !== modelLoadSequence) return
  if (!loadError.value && activeModels.value.length === 0) {
    try {
      const status = await getAiModelStatus()
      if (sequence === modelLoadSequence) fallbackConfigured.value = status.defaultConfigured
    } catch {
      if (sequence === modelLoadSequence) fallbackError.value = true
    }
  }
  if (sequence === modelLoadSequence) checkingFallback.value = false
}

interface ChatMessage {
  id: string
  role: 'user' | 'assistant'
  content: string
  modelName?: string
  loading?: boolean
  status?: 'complete' | 'stopped' | 'error'
}

const messages = ref<ChatMessage[]>([])
const historyLoading = ref(false)
const historyLoadFailed = ref(false)
let historySequence = 0
let saveQueue: Promise<void> = Promise.resolve()
const persist = (docId = props.docId) => {
  if (!docId || historyLoading.value || historyLoadFailed.value) return
  const snapshot = messages.value.map(({ loading, ...entry }) => ({ ...entry, ...(entry.role === 'assistant' && !entry.status ? { status: 'stopped' as const } : {}) }))
  saveQueue = saveQueue.catch(() => {}).then(() => saveAiConversation(docId, snapshot)).catch(() => {
    message.error(t('aiDrawer.historySaveFailed'))
  })
}
const loadHistory = async () => {
  const docId = props.docId
  const sequence = ++historySequence
  if (!docId) return
  historyLoading.value = true
  historyLoadFailed.value = false
  try {
    await saveQueue
    const saved = await loadAiConversation(docId)
    if (sequence !== historySequence) return
    messages.value = saved
    messageSequence = Math.max(0, ...saved.map(m => Number(m.id) || 0))
    await scrollToBottom()
  } catch {
    if (sequence === historySequence) {
      historyLoadFailed.value = true
      message.error(t('aiDrawer.historyLoadFailed'))
    }
  } finally {
    if (sequence === historySequence) historyLoading.value = false
  }
}

const inputPrompt = ref('')
const isGenerating = ref(false)
const messagesContainerRef = ref<HTMLDivElement | null>(null)
let activeRequest: AbortController | null = null
let messageSequence = 0
const stopGeneration = (docId = props.docId) => {
  if (!activeRequest) return
  const pending = [...messages.value].reverse().find(m => m.role === 'assistant' && m.loading !== undefined && !m.status)
  if (pending) {
    pending.status = 'stopped'
    pending.loading = false
    if (!pending.content) pending.content = t('aiDrawer.stopped')
  }
  persist(docId)
  activeRequest.abort()
}
const resetConversation = (oldDocId?: number) => {
  stopGeneration(oldDocId)
  activeRequest = null
  isGenerating.value = false
  messages.value = []
  inputPrompt.value = ''
}
onBeforeUnmount(() => stopGeneration())
watch(() => props.docId, (_newDocId, oldDocId) => { resetConversation(oldDocId); void loadHistory() }, { flush: 'sync' })

// 快捷开场白提问建议
const quickSuggestions = computed(() => [1, 2, 3, 4].map(n => t(`aiDrawer.suggestion${n}`)))

// 滚动到底部
const scrollToBottom = async () => {
  await nextTick()
  if (messagesContainerRef.value) {
    messagesContainerRef.value.scrollTop = messagesContainerRef.value.scrollHeight
  }
}

const handleClose = () => {
  stopGeneration()
  emit('update:visible', false)
}

const clearHistory = () => {
  if (isGenerating.value || historyLoading.value || historyLoadFailed.value) return
  messages.value = []
  persist()
}

// 发送消息
const handleSend = async () => {
  const prompt = inputPrompt.value.trim()
  if (!prompt || isGenerating.value || !canSend.value) return

  // Include complete turns only; interrupted/error responses are not model context.
  const history: AiChatMessage[] = []
  for (let i = 0; i + 1 < messages.value.length; i += 2) {
    const user = messages.value[i]!
    const assistant = messages.value[i + 1]!
    if (user.role === 'user' && assistant.role === 'assistant' && assistant.status === 'complete') {
      history.push({ role: 'user', content: user.content }, { role: 'assistant', content: assistant.content.slice(0, 32000) })
    }
  }
  while (history.length > 20 || history.reduce((sum, msg) => sum + msg.content.length, 0) > 64000) history.splice(0, 2)
  const request = new AbortController()
  activeRequest = request
  const docId = props.docId
  const isCurrent = () => activeRequest === request && props.docId === docId && !request.signal.aborted
  const userMsgId = String(++messageSequence)
  messages.value.push({
    id: userMsgId,
    role: 'user',
    content: prompt
  })
  inputPrompt.value = ''

  // 放入 AI 占位消息
  const aiMsgId = String(++messageSequence)
  const currentModelName = selectedModel.value?.name || 'AI'
  messages.value.push({
    id: aiMsgId,
    role: 'assistant',
    content: '',
    modelName: currentModelName,
    loading: true
  })
  isGenerating.value = true
  persist()
  await scrollToBottom()

  try {
    const aiMsg = messages.value.find(m => m.id === aiMsgId)
    await aiCompletionStream({
      modelId: currentModelId.value || undefined,
      context: props.documentContext || '',
      prompt: prompt,
      history,
    }, {
      onModel: (model) => {
        if (isCurrent() && aiMsg && model) {
          aiMsg.modelName = model
        }
      },
      onChunk: (chunk) => {
        if (isCurrent() && aiMsg) {
          aiMsg.loading = false
          aiMsg.content += chunk
          scrollToBottom()
        }
      },
      onDone: () => {
        if (isCurrent() && aiMsg) {
          aiMsg.status = 'complete'
          aiMsg.loading = false
        }
      }
    }, { signal: request.signal })
  } catch (err: any) {
    if (activeRequest !== request) return
    const interrupted = request.signal.aborted
    if (!interrupted) message.error(err?.message || t('aiDrawer.interrupted'))
    const aiMsg = messages.value.find(m => m.id === aiMsgId)
    if (aiMsg) {
      aiMsg.status = interrupted ? 'stopped' : 'error'
      aiMsg.loading = false
      if (!aiMsg.content) aiMsg.content = interrupted ? t('aiDrawer.stopped') : t('aiDrawer.generationError', { error: err?.message || t('aiDrawer.networkError') })
    }
  } finally {
    if (activeRequest === request) {
      activeRequest = null
      isGenerating.value = false
      persist()
      await scrollToBottom()
    }
  }
}

// 快速应用建议
const applySuggestion = (suggestion: string) => {
  inputPrompt.value = suggestion
  handleSend()
}

// 复制消息
const copyContent = async (text: string) => {
  try {
    await navigator.clipboard.writeText(text)
    message.success(t('aiDrawer.copied'))
  } catch {
    message.error(t('aiDrawer.copyFailed'))
  }
}

// 插入到文档中
const insertToDoc = (text: string) => {
  if (props.isReadOnly || isGenerating.value) return
  const formatted = formatChineseMarkdown(text)
  emit('insert-to-doc', formatted, props.docId)
}

watch(() => props.visible, (val) => {
  if (val) {
    void refreshModels()
    void loadHistory()
    scrollToBottom()
  } else {
    stopGeneration()
  }
})
</script>

<template>
  <div>
    <!-- 侧边抽屉面板 -->
    <transition
      enter-active-class="transform transition ease-in-out duration-300"
      enter-from-class="translate-x-full"
      enter-to-class="translate-x-0"
      leave-active-class="transform transition ease-in-out duration-300"
      leave-from-class="translate-x-0"
      leave-to-class="translate-x-full"
    >
      <aside
        v-if="visible"
        class="kb-ai-drawer fixed inset-y-0 right-0 z-50 w-full sm:w-[500px] md:w-[560px] bg-white dark:bg-[#161b22] shadow-2xl border-l border-gray-200 dark:border-gray-800 flex flex-col overflow-hidden"
      >
        <!-- 抽屉头部与方案 A 分段胶囊 Tab -->
        <div class="px-4 pt-3.5 pb-3 border-b border-gray-200 dark:border-gray-800 flex-shrink-0 bg-gray-50/80 dark:bg-gray-800/40 backdrop-blur-sm space-y-3">
          <div class="flex items-center justify-between">
            <div class="flex items-center gap-2">
              <div class="w-8 h-8 rounded-xl bg-gradient-to-tr from-indigo-500 to-blue-600 flex items-center justify-center text-white shadow-sm">
                <svg xmlns="http://www.w3.org/2000/svg" class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                  <path d="M12 2v8"/><path d="m4.93 10.93 1.41 1.41"/><path d="M2 18h2"/><path d="M20 18h2"/><path d="m19.07 10.93-1.41 1.41"/><path d="M22 22H2"/><path d="m8 22 4-10 4 10"/>
                </svg>
              </div>
              <div>
                <h3 class="text-sm font-bold text-gray-900 dark:text-white flex items-center gap-1.5">
                  {{ t('aiDrawer.title') }}
                </h3>
                <p class="text-[11px] text-gray-400">{{ t('aiDrawer.subtitle') }}</p>
              </div>
            </div>

            <div class="flex items-center gap-2">
              <!-- 内置对话模式下显示模型切换与清空历史 -->
              <template v-if="activeTab === 'chat'">
                <select
                  v-if="modelState === 'ready'"
                  :value="currentModelId"
                  :disabled="isGenerating"
                  @change="selectModel(($event.target as HTMLSelectElement).value)"
                  class="text-xs font-medium bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-300 rounded-lg px-2.5 py-1.5 border border-gray-200 dark:border-gray-700 focus:outline-none focus:ring-1 focus:ring-blue-500 max-w-[150px] truncate shadow-sm"
                  :title="t('aiDrawer.switchModel')"
                >
                  <option
                    v-for="model in activeModels"
                    :key="model.id"
                    :value="model.id"
                  >
                    {{ model.name }}{{ model.isDefault ? ` (${t('aiDrawer.default')})` : '' }}
                  </option>
                </select>

                <span v-else class="text-xs text-gray-500 dark:text-gray-400 whitespace-nowrap">{{ statusText }}</span>

                <button
                  @click="clearHistory"
                  :disabled="isGenerating || historyLoading || historyLoadFailed"
                  class="p-1.5 text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors"
                  :title="t('aiDrawer.clearChat')"
                >
                  <svg xmlns="http://www.w3.org/2000/svg" class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                    <path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/>
                  </svg>
                </button>
              </template>

              <!-- 关闭抽屉 -->
              <button
                @click="handleClose"
                class="p-1.5 text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors"
              >
                <svg xmlns="http://www.w3.org/2000/svg" class="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                  <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
                </svg>
              </button>
            </div>
          </div>

          <!-- 方案 A：极简分段胶囊 Tab -->
          <div class="grid grid-cols-2 p-1 rounded-xl bg-slate-100 dark:bg-[#0d1117] border border-slate-200/70 dark:border-gray-800">
            <button
              type="button"
              @click="activeTab = 'mcp'"
              class="py-1.5 px-3 rounded-lg text-xs transition-all flex items-center justify-center gap-1.5"
              :class="activeTab === 'mcp'
                ? 'bg-white dark:bg-[#1e242c] text-slate-900 dark:text-white font-bold shadow-sm'
                : 'text-slate-500 dark:text-gray-400 font-semibold hover:text-slate-800 dark:hover:text-gray-200'"
            >
              <span>{{ t('editor.aiSync.tabMcp') }}</span>
              <span v-if="waitingForAiSync" class="h-2 w-2 rounded-full bg-emerald-500 animate-pulse"></span>
            </button>
            <button
              type="button"
              @click="activeTab = 'chat'"
              class="py-1.5 px-3 rounded-lg text-xs transition-all"
              :class="activeTab === 'chat'
                ? 'bg-white dark:bg-[#1e242c] text-slate-900 dark:text-white font-bold shadow-sm'
                : 'text-slate-500 dark:text-gray-400 font-semibold hover:text-slate-800 dark:hover:text-gray-200'"
            >
              {{ t('editor.aiSync.tabChat') }}
            </button>
          </div>
        </div>

        <!-- Tab 1：外部 AI 协作面板 -->
        <div v-if="activeTab === 'mcp'" class="flex-1 flex flex-col min-h-0 p-4 justify-between overflow-y-auto">
          <div class="space-y-4">
            <div v-if="isEncrypted" class="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 text-xs text-amber-800 dark:text-amber-200">
              {{ t('editor.aiSync.encryptedUnsupported') }}
            </div>

            <template v-else>
              <div>
                <label class="block text-xs font-bold text-slate-700 dark:text-gray-200 mb-1.5">
                  {{ t('editor.aiSync.intentLabel') }}
                </label>
                <textarea
                  v-model="localIntent"
                  rows="5"
                  @keydown.meta.enter.prevent="emit('copy-for-ai')"
                  @keydown.ctrl.enter.prevent="emit('copy-for-ai')"
                  class="w-full rounded-xl border border-slate-200 dark:border-gray-700 bg-slate-50/70 dark:bg-[#0d1117] px-3.5 py-2.5 text-xs text-slate-800 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-500"
                  :placeholder="t('editor.aiSync.intentPlaceholder')"
                />
                <div class="flex flex-wrap gap-1.5 mt-2.5">
                  <button
                    v-for="presetKey in ['editor.aiSync.preset1', 'editor.aiSync.preset2', 'editor.aiSync.preset3', 'editor.aiSync.preset4']"
                    :key="presetKey"
                    type="button"
                    @click="appendPresetIntent(t(presetKey))"
                    class="px-2.5 py-1 text-[11px] font-medium rounded-lg border border-slate-200 dark:border-gray-700 bg-white dark:bg-[#1e1e1e] text-slate-600 dark:text-gray-300 hover:border-indigo-400 hover:text-indigo-600 transition-colors"
                  >
                    + {{ t(presetKey) }}
                  </button>
                </div>
              </div>

              <div class="rounded-xl border border-slate-200/80 dark:border-gray-800 bg-slate-50/70 dark:bg-[#0d1117]/60 p-3 space-y-1.5 text-[11px]">
                <div class="font-bold text-slate-500 dark:text-gray-400 uppercase tracking-wider text-[10px]">
                  {{ t('editor.aiSync.mcpContextTitle') }}
                </div>
                <div v-if="currentOrigin" class="flex justify-between gap-2">
                  <span class="text-slate-500">Origin</span>
                  <code class="font-mono text-indigo-600 dark:text-indigo-400 truncate">{{ currentOrigin }}</code>
                </div>
                <div class="flex justify-between gap-2">
                  <span class="text-slate-500">Doc / Version</span>
                  <code class="font-mono text-slate-700 dark:text-gray-300">kb={{ kbId ?? '-' }} · doc={{ docId ?? '-' }} · v{{ docVersion ?? 0 }}</code>
                </div>
              </div>

              <div
                v-if="waitingForAiSync"
                class="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/60 flex items-center gap-2.5 text-xs text-emerald-700 dark:text-emerald-300"
              >
                <span class="h-2 w-2 rounded-full bg-emerald-500 animate-pulse shrink-0"></span>
                <span>{{ t('editor.aiSync.waitingBanner') }}</span>
              </div>
            </template>
          </div>

          <div v-if="!isEncrypted" class="pt-4 border-t border-slate-100 dark:border-gray-800 space-y-2 mt-4">
            <button
              type="button"
              :disabled="copyingForAi || !docId"
              @click="emit('copy-for-ai')"
              class="w-full py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold shadow-sm transition-colors disabled:opacity-50"
            >
              {{ t('editor.aiSync.confirmCopy') }}
            </button>
            <p class="text-[11px] text-center text-slate-400">{{ t('editor.aiSync.shortcutHint') }}</p>
          </div>
        </div>

        <!-- Tab 2：内置对话消息滚动区 -->
        <template v-if="activeTab === 'chat'">
        <div ref="messagesContainerRef" class="flex-1 p-4 overflow-y-auto space-y-4">
          <!-- 初始空状态引导 -->
          <div v-if="messages.length === 0" class="py-12 px-4 text-center">
            <div class="w-14 h-14 rounded-2xl bg-blue-50 dark:bg-blue-900/20 text-blue-600 dark:text-blue-400 mx-auto flex items-center justify-center mb-3">
              <svg xmlns="http://www.w3.org/2000/svg" class="w-7 h-7" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>
              </svg>
            </div>
            <h4 v-if="canSend" class="text-sm font-semibold text-gray-800 dark:text-gray-200 mb-1">{{ t('aiDrawer.greeting') }}</h4>
            <h4 v-else class="text-sm font-semibold text-gray-800 dark:text-gray-200 mb-1">{{ statusText }}</h4>
            <p v-if="canSend" class="text-xs text-gray-400 max-w-xs mx-auto mb-6">
              {{ modelState === 'fallback' ? t('aiDrawer.fallbackHint') : t('aiDrawer.ready', { model: selectedModel?.name || t('aiDrawer.defaultModel') }) }}
            </p>
            <p v-else-if="modelState === 'empty'" class="text-xs text-gray-400 max-w-xs mx-auto mb-6">{{ t('aiDrawer.noModelHint') }}</p>
            <button v-else-if="modelState === 'error'" @click="refreshModels" class="mt-3 text-xs text-blue-600 dark:text-blue-400">{{ t('aiDrawer.retryModels') }}</button>

            <div v-if="canSend" class="grid grid-cols-1 gap-2 text-left">
              <button
                v-for="s in quickSuggestions"
                :key="s"
                @click="applySuggestion(s)"
                class="p-2.5 rounded-xl border border-gray-200 dark:border-gray-800 text-xs text-gray-600 dark:text-gray-300 hover:border-blue-300 dark:hover:border-blue-700 hover:bg-blue-50/50 dark:hover:bg-blue-900/10 transition-colors flex items-center justify-between group"
              >
                <span>{{ s }}</span>
                <svg xmlns="http://www.w3.org/2000/svg" class="w-3.5 h-3.5 text-gray-400 group-hover:text-blue-500 transition-colors" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                  <path d="m9 18 6-6-6-6"/>
                </svg>
              </button>
            </div>
          </div>

          <!-- 消息流 -->
          <div
            v-for="msg in messages"
            :key="msg.id"
            class="flex flex-col"
            :class="msg.role === 'user' ? 'items-end' : 'items-start'"
          >
            <!-- 角色与模型标识 -->
            <div class="text-[11px] text-gray-400 mb-1 px-1 flex items-center gap-1.5">
              <span>{{ msg.role === 'user' ? t('aiDrawer.you') : (msg.modelName || t('aiDrawer.title')) }}</span>
            </div>

            <!-- 消息气泡 -->
            <div
              class="max-w-[90%] rounded-2xl p-3.5 text-xs leading-relaxed transition-all"
              :class="[
                msg.role === 'user'
                  ? 'bg-blue-600 text-white rounded-tr-sm shadow-sm'
                  : 'bg-gray-100 dark:bg-gray-800 text-gray-800 dark:text-gray-100 rounded-tl-sm border border-gray-200/60 dark:border-gray-700/60'
              ]"
            >
              <!-- 加载中的脉冲状态 -->
              <div v-if="msg.loading && !msg.content" class="flex items-center gap-1 py-1">
                <span class="w-1.5 h-1.5 rounded-full bg-blue-500 animate-bounce"></span>
                <span class="w-1.5 h-1.5 rounded-full bg-blue-500 animate-bounce [animation-delay:0.2s]"></span>
                <span class="w-1.5 h-1.5 rounded-full bg-blue-500 animate-bounce [animation-delay:0.4s]"></span>
              </div>
              <!-- AI 回复：完整渲染为排版优雅的 Markdown + KaTeX 数学公式 -->
              <div
                v-else-if="msg.role === 'assistant'"
                class="ai-markdown-content text-xs leading-relaxed break-words"
                v-html="renderMarkdownToHtml(msg.content)"
              ></div>
              <!-- 用户提问：文本换行展示 -->
              <div v-else class="whitespace-pre-wrap break-words">{{ msg.content }}</div>

              <!-- AI 回复工具条 -->
              <div
                v-if="msg.role === 'assistant' && msg.content && !msg.loading"
                class="mt-2 pt-2 border-t border-gray-200 dark:border-gray-700/80 flex items-center justify-end gap-2 text-[11px]"
              >
                <button
                  @click="copyContent(msg.content)"
                  class="text-gray-500 hover:text-blue-600 dark:hover:text-blue-400 transition-colors flex items-center gap-1"
                >
                  <svg xmlns="http://www.w3.org/2000/svg" class="w-3 h-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                    <rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>
                  </svg>
                  {{ t('aiDrawer.copy') }}
                </button>
                <button
                  v-if="msg.status === 'complete'"
                  :disabled="isReadOnly || isGenerating"
                  @click="insertToDoc(msg.content)"
                  class="text-blue-600 dark:text-blue-400 hover:underline flex items-center gap-1 font-medium"
                >
                  <svg xmlns="http://www.w3.org/2000/svg" class="w-3 h-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                    <path d="M12 5v14"/><path d="m19 12-7 7-7-7"/>
                  </svg>
                  {{ t('aiDrawer.insert') }}
                </button>
              </div>
            </div>
          </div>
        </div>

        <!-- 底部输入框（仅内置对话 Tab 显示） -->
        <div class="p-4 border-t border-gray-200 dark:border-gray-800 bg-white dark:bg-[#161b22] flex-shrink-0">
          <div class="relative rounded-2xl border border-gray-200 dark:border-gray-700 focus-within:border-blue-500 focus-within:ring-2 focus-within:ring-blue-500/20 bg-gray-50 dark:bg-gray-800/60 p-2 transition-all">
            <textarea
              v-model="inputPrompt"
              maxlength="32000"
              rows="3"
              :disabled="isGenerating || !canSend"
              @keydown.enter.exact.prevent="handleSend"
              :placeholder="t('aiDrawer.placeholder')"
              class="w-full bg-transparent text-xs text-gray-800 dark:text-gray-100 placeholder-gray-400 focus:outline-none resize-none px-1 py-1"
            ></textarea>
            <div class="flex items-center justify-between pt-1 px-1">
              <span class="text-[10px] text-gray-400">{{ canSend ? t('aiDrawer.currentModel', { model: selectedModel?.name || t('aiDrawer.defaultModel') }) : '' }}</span>
              <button v-if="isGenerating" @click="stopGeneration()" class="text-xs text-red-600 px-3 py-1.5">{{ t('aiDrawer.stop') }}</button>
              <button v-else
                @click="handleSend"
                :disabled="!inputPrompt.trim() || isGenerating || !canSend"
                class="inline-flex items-center justify-center px-3.5 py-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-xl shadow-sm transition-all disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <svg v-if="isGenerating" class="animate-spin -ml-0.5 mr-1.5 h-3.5 w-3.5 text-white" fill="none" viewBox="0 0 24 24">
                  <circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"></circle>
                  <path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                </svg>
                <svg v-else xmlns="http://www.w3.org/2000/svg" class="w-3.5 h-3.5 mr-1" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                  <line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/>
                </svg>
                {{ isGenerating ? t('aiDrawer.thinking') : t('aiDrawer.send') }}
              </button>
            </div>
          </div>
        </div>
        </template>
      </aside>
    </transition>
  </div>
</template>

<style scoped>
.ai-markdown-content :deep(h1) {
  font-size: 0.95rem;
  font-weight: 700;
  margin-top: 0.6rem;
  margin-bottom: 0.35rem;
  padding-bottom: 0.2rem;
  border-bottom: 1px solid rgba(156, 163, 175, 0.2);
  color: inherit;
}
.ai-markdown-content :deep(h2) {
  font-size: 0.875rem;
  font-weight: 700;
  margin-top: 0.55rem;
  margin-bottom: 0.3rem;
  color: inherit;
}
.ai-markdown-content :deep(h3) {
  font-size: 0.8125rem;
  font-weight: 600;
  margin-top: 0.45rem;
  margin-bottom: 0.25rem;
  color: inherit;
}
.ai-markdown-content :deep(p) {
  margin-bottom: 0.45rem;
  line-height: 1.6;
}
.ai-markdown-content :deep(p:last-child) {
  margin-bottom: 0;
}
.ai-markdown-content :deep(strong),
.ai-markdown-content :deep(b) {
  font-weight: 600;
  color: inherit;
}
.ai-markdown-content :deep(ul) {
  list-style-type: disc;
  padding-left: 1.2rem;
  margin-top: 0.3rem;
  margin-bottom: 0.45rem;
}
.ai-markdown-content :deep(ol) {
  list-style-type: decimal;
  padding-left: 1.2rem;
  margin-top: 0.3rem;
  margin-bottom: 0.45rem;
}
.ai-markdown-content :deep(li) {
  margin-top: 0.15rem;
  margin-bottom: 0.15rem;
  line-height: 1.5;
}
.ai-markdown-content :deep(blockquote) {
  border-left: 3px solid #6366f1;
  padding-left: 0.6rem;
  margin-top: 0.4rem;
  margin-bottom: 0.4rem;
  opacity: 0.85;
  font-style: italic;
}
.ai-markdown-content :deep(code) {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 0.72rem;
  padding: 0.1rem 0.3rem;
  border-radius: 0.35rem;
  background-color: rgba(156, 163, 175, 0.18);
  color: #db2777;
}
.dark .ai-markdown-content :deep(code) {
  color: #f472b6;
  background-color: rgba(255, 255, 255, 0.12);
}
.ai-markdown-content :deep(pre) {
  margin-top: 0.45rem;
  margin-bottom: 0.45rem;
  padding: 0.65rem 0.8rem;
  border-radius: 0.75rem;
  background-color: #1e293b;
  color: #f8fafc;
  overflow-x: auto;
}
.dark .ai-markdown-content :deep(pre) {
  background-color: #0d1117;
}
.ai-markdown-content :deep(pre code) {
  padding: 0;
  background-color: transparent;
  color: inherit;
  font-size: 0.72rem;
}
.ai-markdown-content :deep(table) {
  width: 100%;
  margin-top: 0.45rem;
  margin-bottom: 0.45rem;
  border-collapse: collapse;
  font-size: 0.72rem;
}
.ai-markdown-content :deep(th),
.ai-markdown-content :deep(td) {
  border: 1px solid rgba(156, 163, 175, 0.25);
  padding: 0.3rem 0.5rem;
}
.ai-markdown-content :deep(th) {
  background-color: rgba(156, 163, 175, 0.08);
  font-weight: 600;
}
.ai-markdown-content :deep(.katex-display-wrapper) {
  margin: 0.6rem 0;
  padding: 0.4rem 0.6rem;
  background-color: rgba(156, 163, 175, 0.07);
  border-radius: 0.5rem;
}
.dark .ai-markdown-content :deep(.katex-display-wrapper) {
  background-color: rgba(255, 255, 255, 0.04);
}
.ai-markdown-content :deep(.katex-display) {
  margin: 0.2rem 0;
  overflow-x: auto;
  overflow-y: hidden;
}
.ai-markdown-content :deep(.katex) {
  font-size: 1.05em;
  text-rendering: auto;
}
</style>

