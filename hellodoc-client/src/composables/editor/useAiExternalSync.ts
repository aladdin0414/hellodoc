import { onMounted, onUnmounted, ref, watch, type Ref } from 'vue'
import { getDocumentDetail } from '../../api/document'
import { message } from '../../utils/message'
import { i18n } from '../../i18n'

export interface ExternalDocUpdateInfo {
    docId: number
    baseVersion: number
    version: number
    source: string
}

export interface AiSyncPromptInput {
    kbId: number
    docId: number
    title: string
    version: number
    content: string
    origin?: string
    instruction?: string
}

/**
 * 组装可直接粘贴给 Codex / Antigravity 的结构化提示词，包含用户意图、文档正文与 MCP 更新参数。
 */
export function buildAiSyncPrompt(input: AiSyncPromptInput): string {
    const safeTitle = (input.title || '').trim() || '未命名文档'
    const customInstruction = (input.instruction || '').trim()
    const leadParagraph = customInstruction
        ? `请按以下要求处理这篇 HelloDoc 文档，并在完成后直接调用 HelloDoc MCP 的 \`update_document\` 工具将结果写回文档：\n\n### 我的修改意图\n${customInstruction}`
        : '请帮我优化以下 HelloDoc 文档，并在优化完成后直接调用 HelloDoc MCP 的 `update_document` 工具将结果写回文档。'
    const originLine = input.origin ? `- serverOrigin: ${input.origin}` : ''
    const routeHint = input.origin
        ? '- 环境路由：请根据 `serverOrigin` 的域名或 IP 选择匹配的 HelloDoc MCP 服务（如 `localhost` / `127.0.0.1` 对应本地开发 MCP 如 `hellodoc-dev`，勿跨环境误写）。'
        : ''
    return [
        leadParagraph,
        '',
        '### HelloDoc MCP 更新参数',
        originLine,
        `- knowledgeBaseId: ${input.kbId}`,
        `- documentId: ${input.docId}`,
        `- expectedVersion: ${input.version}`,
        '- mode: "replace"',
        routeHint,
        '- 约束：写回时请使用 `update_document`（`mode: "replace"`）；若返回 `VERSION_CONFLICT`，请先调用 `read_document` 获取最新正文与版本号后再合并写回，不要直接丢弃已有内容。',
        '- 排版规范：加粗语法 `**...**` 请勿紧邻中文引号或全角标点，如需加粗带引号内容请写成 `“**内容**”` 而非 `**“内容”**`。',
        '',
        `### 文档标题：${safeTitle}`,
        '=== 文档正文开始 ===',
        input.content || '',
        '=== 文档正文结束 ==='
    ].filter(Boolean).join('\n')
}

async function copyTextToClipboard(text: string): Promise<boolean> {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        try {
            await navigator.clipboard.writeText(text)
            return true
        } catch {
            // 降级到 execCommand
        }
    }
    if (typeof document === 'undefined') return false
    const textarea = document.createElement('textarea')
    textarea.value = text
    textarea.style.position = 'fixed'
    textarea.style.opacity = '0'
    document.body.appendChild(textarea)
    textarea.select()
    let ok = false
    try {
        ok = document.execCommand('copy')
    } catch {
        ok = false
    } finally {
        document.body.removeChild(textarea)
    }
    return ok
}

interface UseAiExternalSyncOptions {
    kbId: Ref<number>
    currentDoc: Ref<any | null>
    hasUnsavedChanges: Ref<boolean>
    docLoading: Ref<boolean>
    saveBeforeCopy: () => Promise<boolean>
    onApplyServerDoc: (serverDoc: any) => Promise<boolean> | boolean
}

export function useAiExternalSync(options: UseAiExternalSyncOptions) {
    const copyingForAi = ref(false)
    const waitingForAiSync = ref(false)
    const showCopyAiModal = ref(false)
    const aiIntentInput = ref('')
    const pendingExternalUpdate = ref<ExternalDocUpdateInfo | null>(null)
    const showExternalDiffModal = ref(false)
    const externalDiffLoading = ref(false)
    const externalDiffData = ref({ prev: '', current: '' })
    const latestServerDoc = ref<any | null>(null)
    const applyingExternalUpdate = ref(false)

    let lastVisibilityCheckAt = 0

    const getDocVersion = (doc: any): number => {
        if (!doc) return 0
        const v = doc.currentVersion ?? doc.version ?? 0
        return typeof v === 'number' && Number.isFinite(v) ? v : 0
    }

    const applyServerDataDirectly = async (docId: number, serverData?: any): Promise<boolean> => {
        const doc = options.currentDoc.value
        if (!doc || doc.id !== docId || doc.type !== 'file') return false
        const data = serverData ?? await getDocumentDetail(options.kbId.value, docId)
        if (!options.currentDoc.value || options.currentDoc.value.id !== docId) return false
        const remoteVersion = getDocVersion(data)
        const localVersion = getDocVersion(options.currentDoc.value)
        if (remoteVersion <= localVersion) return false

        const ok = await options.onApplyServerDoc(data)
        if (ok) {
            pendingExternalUpdate.value = null
            waitingForAiSync.value = false
            showExternalDiffModal.value = false
            latestServerDoc.value = null
            message.success(i18n.global.t('editor.aiSync.autoSynced', { version: remoteVersion }))
        }
        return Boolean(ok)
    }

    const handleExternalVersionDetected = async (docId: number, newVersion: number, source = 'mcp', serverData?: any) => {
        const doc = options.currentDoc.value
        if (!doc || doc.id !== docId || doc.type !== 'file') return
        const localVersion = getDocVersion(doc)
        if (newVersion <= localVersion) return

        // 本地无未保存修改时直接静默同步，可在历史版本中随时对比与回退
        if (!options.hasUnsavedChanges.value) {
            try {
                await applyServerDataDirectly(docId, serverData)
                return
            } catch {
                // 拉取失败时回退到提示条
            }
        }

        const existingVersion = pendingExternalUpdate.value?.docId === docId
            ? pendingExternalUpdate.value.version
            : 0
        if (newVersion <= existingVersion) return

        if (serverData) {
            latestServerDoc.value = serverData
        }
        pendingExternalUpdate.value = {
            docId,
            baseVersion: localVersion,
            version: newVersion,
            source
        }
        waitingForAiSync.value = false
    }

    const handleRemoteDocUpdated = (payload: { docId: number; version?: number; source?: string }) => {
        const doc = options.currentDoc.value
        if (!doc || doc.id !== payload.docId || doc.type !== 'file') return
        const localVersion = getDocVersion(doc)
        const nextVersion = typeof payload.version === 'number' && payload.version > localVersion
            ? payload.version
            : localVersion + 1
        void handleExternalVersionDetected(payload.docId, nextVersion, payload.source || 'mcp')
    }

    const checkExternalUpdateNow = async (force = false) => {
        const doc = options.currentDoc.value
        if (!doc || doc.type !== 'file' || doc.isEncrypted || options.docLoading.value) return
        if (typeof navigator !== 'undefined' && navigator.onLine === false) return
        const now = Date.now()
        if (!force && now - lastVisibilityCheckAt < 1500) return
        lastVisibilityCheckAt = now

        try {
            const data: any = await getDocumentDetail(options.kbId.value, doc.id, { silent: true })
            if (!options.currentDoc.value || options.currentDoc.value.id !== doc.id) return
            const remoteVersion = getDocVersion(data)
            const localVersion = getDocVersion(options.currentDoc.value)
            if (remoteVersion > localVersion) {
                await handleExternalVersionDetected(doc.id, remoteVersion, 'external', data)
            }
        } catch {
            // 静默忽略切回检查失败，避免打扰正常编辑
        }
    }

    const openCopyForAiModal = () => {
        const doc = options.currentDoc.value
        if (!doc || doc.type !== 'file' || doc.isEncrypted) return
        showCopyAiModal.value = true
    }

    const closeCopyForAiModal = () => {
        showCopyAiModal.value = false
    }

    const copyForAi = async (customInstruction?: string) => {
        const doc = options.currentDoc.value
        if (!doc || doc.type !== 'file' || doc.isEncrypted || copyingForAi.value) return
        copyingForAi.value = true
        try {
            // 复制前确保本地修改已落库，拿到准确版本号防止 MCP VERSION_CONFLICT
            if (options.hasUnsavedChanges.value) {
                const saved = await options.saveBeforeCopy()
                if (!saved) {
                    message.warning(i18n.global.t('editor.aiSync.saveBeforeCopyFailed'))
                    return
                }
            }
            const latestDoc = options.currentDoc.value
            if (!latestDoc || latestDoc.id !== doc.id) return

            const instruction = typeof customInstruction === 'string' ? customInstruction : aiIntentInput.value
            const prompt = buildAiSyncPrompt({
                kbId: options.kbId.value,
                docId: latestDoc.id,
                title: latestDoc.name || '',
                version: getDocVersion(latestDoc),
                content: latestDoc.content || '',
                origin: typeof window !== 'undefined' ? window.location.origin : undefined,
                instruction
            })
            const copied = await copyTextToClipboard(prompt)
            if (!copied) {
                message.error(i18n.global.t('editor.aiSync.copyFailed'))
                return
            }
            waitingForAiSync.value = true
            showCopyAiModal.value = false
            message.success(i18n.global.t('editor.aiSync.copied'))
        } finally {
            copyingForAi.value = false
        }
    }

    const openExternalDiff = async () => {
        const doc = options.currentDoc.value
        if (!doc || doc.type !== 'file') return
        showExternalDiffModal.value = true
        externalDiffLoading.value = true
        try {
            const data: any = await getDocumentDetail(options.kbId.value, doc.id)
            if (!options.currentDoc.value || options.currentDoc.value.id !== doc.id) return
            latestServerDoc.value = data
            externalDiffData.value = {
                prev: options.currentDoc.value.content || '',
                current: data?.content || ''
            }
        } catch {
            message.error(i18n.global.t('editor.syncFailed'))
            showExternalDiffModal.value = false
        } finally {
            externalDiffLoading.value = false
        }
    }

    const closeExternalDiff = () => {
        showExternalDiffModal.value = false
    }

    const applyExternalUpdate = async () => {
        if (!latestServerDoc.value || applyingExternalUpdate.value) return
        applyingExternalUpdate.value = true
        try {
            const ok = await options.onApplyServerDoc(latestServerDoc.value)
            if (ok) {
                pendingExternalUpdate.value = null
                waitingForAiSync.value = false
                showExternalDiffModal.value = false
                latestServerDoc.value = null
                message.success(i18n.global.t('editor.aiSync.applied'))
            }
        } finally {
            applyingExternalUpdate.value = false
        }
    }

    const dismissExternalUpdate = () => {
        pendingExternalUpdate.value = null
        waitingForAiSync.value = false
    }

    const handleVisibilityOrFocus = () => {
        if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
        void checkExternalUpdateNow(false)
    }

    watch(
        () => options.currentDoc.value?.id,
        () => {
            pendingExternalUpdate.value = null
            waitingForAiSync.value = false
            showExternalDiffModal.value = false
            latestServerDoc.value = null
        }
    )

    onMounted(() => {
        if (typeof document !== 'undefined') {
            document.addEventListener('visibilitychange', handleVisibilityOrFocus)
        }
        if (typeof window !== 'undefined') {
            window.addEventListener('focus', handleVisibilityOrFocus)
        }
    })

    onUnmounted(() => {
        if (typeof document !== 'undefined') {
            document.removeEventListener('visibilitychange', handleVisibilityOrFocus)
        }
        if (typeof window !== 'undefined') {
            window.removeEventListener('focus', handleVisibilityOrFocus)
        }
    })

    return {
        copyingForAi,
        waitingForAiSync,
        showCopyAiModal,
        aiIntentInput,
        pendingExternalUpdate,
        showExternalDiffModal,
        externalDiffLoading,
        externalDiffData,
        applyingExternalUpdate,
        openCopyForAiModal,
        closeCopyForAiModal,
        copyForAi,
        handleRemoteDocUpdated,
        checkExternalUpdateNow,
        openExternalDiff,
        closeExternalDiff,
        applyExternalUpdate,
        dismissExternalUpdate
    }
}
