import { computed, ref, watch, type Ref } from 'vue'
import { getDocumentDetail, updateDocument } from '../../api/document'
import { message } from '../../utils/message'
import { recordRecentDoc } from '../../utils/recentDocs'
import { i18n } from '../../i18n'

export interface EditorDocListItem {
    id: number
    __key?: number
    name: string
    type: string
    parentId: number | null
    orderNum: number
    status?: string
    isCover?: boolean
    paperBgColor?: string
    paperBgImage?: string
}

export interface EditorDocDetail extends EditorDocListItem {
    content: string
    version: number
}

export type SaveReason = 'manual' | 'auto' | 'lifecycle'

interface LocalDraftPayload {
    name: string
    content: string
    paperBgColor?: string
    paperBgImage?: string
    savedAt: number
    version?: number
}

interface UseDocumentEditorCoreOptions {
    kbId: Ref<number>
    routeDocId: Ref<number | undefined>
    documents: Ref<EditorDocListItem[]>
    currentDoc: Ref<EditorDocDetail | null>
    activeDocId: Ref<number | null>
    selectedDocIds: Ref<Set<number>>
    lastClickedId: Ref<number | null>
    kbTitle: Ref<string | undefined>
    isSidebarVisible: Ref<boolean>
    isMobile: Ref<boolean>
    showDiffModal: Ref<boolean>
    showRevisions: Ref<boolean>
    getCollabSessionId?: () => string | null
    canSave?: () => boolean
    navigateToDoc: (docId: number) => void
}

export const useDocumentEditorCore = (options: UseDocumentEditorCoreOptions) => {
    const docLoading = ref(false)
    const saving = ref(false)
    const originalDocContent = ref('')
    const originalDocName = ref('')
    const originalDocPaperBgColor = ref('')
    const originalDocPaperBgImage = ref('')
    const latestDocLoadRequestId = ref(0)
    const latestDocSyncRequestId = ref(0)
    const lastSavedAt = ref<number | null>(null)
    const lastSaveReason = ref<SaveReason | null>(null)
    const AUTO_SAVE_DELAY_MS = 1500
    const LOCAL_DRAFT_DELAY_MS = 500
    let autoSaveTimer: ReturnType<typeof setTimeout> | null = null
    let localDraftTimer: ReturnType<typeof setTimeout> | null = null
    let disposed = false
    let retryDelayMs = 5000
    const conflictedDocId = ref<number | null>(null)
    let conflictedBaseVersion: number | undefined
    let pendingSaveReason: 'manual' | 'auto' | null = null
    let suppressFormattingDirtyUntil = 0
    let suppressedDocId: number | null = null

    const hasUnsavedChanges = computed(() => {
        if (!options.currentDoc.value) return false
        return options.currentDoc.value.content !== originalDocContent.value ||
            options.currentDoc.value.name !== originalDocName.value ||
            (options.currentDoc.value.paperBgColor || '') !== originalDocPaperBgColor.value ||
            (options.currentDoc.value.paperBgImage || '') !== originalDocPaperBgImage.value
    })

    const lastSavedLabel = computed(() => {
        if (!lastSavedAt.value || !lastSaveReason.value) return ''
        const time = new Date(lastSavedAt.value).toLocaleTimeString([], { hour12: false })
        const reasonText = lastSaveReason.value === 'manual' ? i18n.global.t('editor.manualSave') : i18n.global.t('editor.autoSave')
        return i18n.global.t('editor.savedAt', { reason: reasonText, time })
    })

    const setOriginalFromDoc = (doc: EditorDocDetail | null) => {
        originalDocContent.value = doc?.content || ''
        originalDocName.value = doc?.name || ''
        originalDocPaperBgColor.value = doc?.paperBgColor || ''
        originalDocPaperBgImage.value = doc?.paperBgImage || ''
    }

    const getLocalDraftKey = (docId: number) => `hellodoc:editor-draft:${options.kbId.value}:${docId}`

    const saveDraftToLocal = (doc: Pick<EditorDocDetail, 'id' | 'name' | 'content' | 'paperBgColor' | 'paperBgImage'> | null = options.currentDoc.value) => {
        if (!doc || !doc.id) return
        try {
            const payload: LocalDraftPayload = {
                name: doc.name || '',
                content: doc.content || '',
                paperBgColor: doc.paperBgColor || '',
                paperBgImage: doc.paperBgImage || '',
                savedAt: Date.now(),
                version: conflictedDocId.value === doc.id ? conflictedBaseVersion : (doc as EditorDocDetail).version
            }
            localStorage.setItem(getLocalDraftKey(doc.id), JSON.stringify(payload))
        } catch (error) {
            console.error('Save local draft failed:', error)
        }
    }

    const clearLocalDraft = (docId?: number) => {
        const targetId = docId ?? options.currentDoc.value?.id
        if (!targetId) return
        try {
            localStorage.removeItem(getLocalDraftKey(targetId))
        } catch (error) {
            console.error('Clear local draft failed:', error)
        }
    }

    const restoreLocalDraftIfNeeded = (doc: EditorDocDetail) => {
        try {
            const raw = localStorage.getItem(getLocalDraftKey(doc.id))
            if (!raw) return
            const payload = JSON.parse(raw) as LocalDraftPayload
            const localName = payload?.name ?? ''
            const localContent = payload?.content ?? ''
            const hasPaperBgColor = Object.prototype.hasOwnProperty.call(payload, 'paperBgColor')
            const hasPaperBgImage = Object.prototype.hasOwnProperty.call(payload, 'paperBgImage')
            const localPaperBgColor = hasPaperBgColor ? (payload?.paperBgColor ?? '') : (doc.paperBgColor || '')
            const localPaperBgImage = hasPaperBgImage ? (payload?.paperBgImage ?? '') : (doc.paperBgImage || '')
            const hasDiff = localName !== (doc.name || '') ||
                localContent !== (doc.content || '') ||
                localPaperBgColor !== (doc.paperBgColor || '') ||
                localPaperBgImage !== (doc.paperBgImage || '')
            if (!hasDiff) {
                clearLocalDraft(doc.id)
                return
            }
            doc.name = localName
            doc.content = localContent
            doc.paperBgColor = localPaperBgColor
            doc.paperBgImage = localPaperBgImage
            if (payload.version !== doc.version) {
                conflictedDocId.value = doc.id
                conflictedBaseVersion = payload.version
                message.warning(i18n.global.t('error.versionConflict'))
            } else {
                message.warning(i18n.global.t('editor.localDraftRestored'))
            }
        } catch (error) {
            console.error('Restore local draft failed:', error)
        }
    }

    const saveDocument = async (optionsArg?: { silent?: boolean; reason?: SaveReason }) => {
        const silent = optionsArg?.silent ?? false
        const reason = optionsArg?.reason ?? 'manual'
        const doc = options.currentDoc.value
        if (!doc) return false
        if (docLoading.value) return false
        if (options.canSave && !options.canSave()) {
            if (hasUnsavedChanges.value) saveDraftToLocal(doc)
            if (!silent) message.warning(i18n.global.t('editor.collabNotReady'))
            return false
        }
        if (conflictedDocId.value === doc.id) {
            saveDraftToLocal(doc)
            if (!silent) message.error(i18n.global.t('error.versionConflict'))
            return false
        }
        if (!hasUnsavedChanges.value) {
            clearLocalDraft(doc.id)
            return true
        }
        if (saving.value) {
            if (reason === 'manual' || !pendingSaveReason) {
                pendingSaveReason = reason === 'lifecycle' ? 'auto' : reason
            }
            return false
        }

        const snapshot = {
            id: doc.id,
            name: doc.name,
            content: doc.content,
            type: doc.type,
            version: doc.version,
            paperBgColor: doc.paperBgColor,
            paperBgImage: doc.paperBgImage
        }

        saveDraftToLocal(doc)
        saving.value = true
        try {
            const saved: any = await updateDocument(options.kbId.value, snapshot.id, {
                expectedVersion: snapshot.version,
                collabSessionId: options.getCollabSessionId?.() || undefined,
                name: snapshot.name,
                content: snapshot.content,
                type: snapshot.type,
                paperBgColor: snapshot.paperBgColor,
                paperBgImage: snapshot.paperBgImage
            })

            if (typeof saved?.version !== 'number') throw new Error('Server returned no document version')
            const index = options.documents.value.findIndex(d => d.id === snapshot.id)
            if (index !== -1 && options.documents.value[index]) {
                options.documents.value[index].name = snapshot.name
            }

            if (options.currentDoc.value && options.currentDoc.value.id === snapshot.id) {
                options.currentDoc.value.version = saved.version
                originalDocContent.value = snapshot.content || ''
                originalDocName.value = snapshot.name
                originalDocPaperBgColor.value = snapshot.paperBgColor || ''
                originalDocPaperBgImage.value = snapshot.paperBgImage || ''
            }
            lastSavedAt.value = Date.now()
            lastSaveReason.value = reason
            retryDelayMs = 5000
            if (options.currentDoc.value?.id === snapshot.id && hasUnsavedChanges.value) {
                saveDraftToLocal(options.currentDoc.value)
            } else {
                // A different document may be active now; preserve any newer draft.
                try {
                    const raw = localStorage.getItem(getLocalDraftKey(snapshot.id))
                    const draft = raw ? JSON.parse(raw) as LocalDraftPayload : null
                    if (draft && draft.name === snapshot.name && draft.content === snapshot.content &&
                        (draft.paperBgColor || '') === (snapshot.paperBgColor || '') &&
                        (draft.paperBgImage || '') === (snapshot.paperBgImage || '')) {
                        clearLocalDraft(snapshot.id)
                    }
                } catch (error) {
                    console.error('Check saved draft failed:', error)
                }
            }
            return true
        } catch (error) {
            console.error('Save failed:', error)
            if (options.currentDoc.value?.id === snapshot.id) {
                saveDraftToLocal(options.currentDoc.value)
                if ((error as { code?: number })?.code === 1014 || (error as { code?: number })?.code === 1015) {
                    conflictedDocId.value = snapshot.id
                    conflictedBaseVersion = snapshot.version
                    pendingSaveReason = null
                    message.warning(i18n.global.t('error.versionConflict'))
                } else if ((error as { code?: number })?.code === 1016) {
                    pendingSaveReason = null
                    message.warning(i18n.global.t('editor.collabNotReady'))
                } else if (!disposed) {
                    if (autoSaveTimer) clearTimeout(autoSaveTimer)
                    autoSaveTimer = setTimeout(() => {
                        void saveDocument({ silent: true, reason: 'auto' })
                    }, retryDelayMs)
                    retryDelayMs = Math.min(retryDelayMs * 2, 30000)
                }
            }
            if (!silent) {
                message.error(i18n.global.t('editor.saveFailed'))
            }
            return false
        } finally {
            saving.value = false
            if (pendingSaveReason) {
                const nextReason = pendingSaveReason
                pendingSaveReason = null
                void saveDocument({ silent: true, reason: nextReason })
            }
        }
    }

    const loadDocumentById = async (docId: number, loadOptions?: { navigate?: boolean; optimisticActive?: boolean }) => {
        const navigate = loadOptions?.navigate ?? true
        const optimisticActive = loadOptions?.optimisticActive ?? true

        if (optimisticActive) {
            options.activeDocId.value = docId
        }
        if (navigate) {
            options.navigateToDoc(docId)
        }

        const requestId = ++latestDocLoadRequestId.value
        docLoading.value = true
        try {
            const data: any = await getDocumentDetail(options.kbId.value, docId)
            if (requestId !== latestDocLoadRequestId.value) return null
            options.currentDoc.value = data
            conflictedDocId.value = null
            setOriginalFromDoc(data)
            lastSavedAt.value = null
            lastSaveReason.value = null
            recordRecentDoc({
                kbId: options.kbId.value,
                docId: Number(data.id),
                docName: String(data.name || ''),
                kbTitle: options.kbTitle.value,
                mode: 'edit'
            })
            if (options.currentDoc.value) {
                restoreLocalDraftIfNeeded(options.currentDoc.value)
            }
            return data as EditorDocDetail
        } catch (error) {
            console.error('Fetch document detail failed:', error)
            return null
        } finally {
            if (requestId === latestDocLoadRequestId.value) {
                docLoading.value = false
            }
        }
    }

    const selectDocument = async (doc: EditorDocListItem) => {
        if (doc.type === 'folder') {
            return false
        }

        if (options.activeDocId.value === doc.id && options.currentDoc.value?.id === doc.id) return true

        options.showDiffModal.value = false
        options.showRevisions.value = false

        if (options.currentDoc.value && options.currentDoc.value.id !== doc.id && hasUnsavedChanges.value) {
            saveDraftToLocal(options.currentDoc.value)
            await saveDocument({ silent: true, reason: 'lifecycle' })
        }

        options.activeDocId.value = doc.id
        if (!options.selectedDocIds.value.has(doc.id)) {
            options.selectedDocIds.value.clear()
            options.selectedDocIds.value.add(doc.id)
            options.lastClickedId.value = doc.id
        }
        if (options.isMobile.value) {
            options.isSidebarVisible.value = false
        }

        const shouldNavigate = options.routeDocId.value !== doc.id
        await loadDocumentById(doc.id, { navigate: shouldNavigate, optimisticActive: false })
        return true
    }

    const syncCurrentDocFromServer = async (syncOptions?: { silent?: boolean; force?: boolean }) => {
        const silent = syncOptions?.silent ?? true
        const force = syncOptions?.force ?? false
        const doc = options.currentDoc.value
        if (!doc || doc.type !== 'file') return false
        if (docLoading.value) return false
        if (hasUnsavedChanges.value) {
            saveDraftToLocal(doc)
            if (force) message.warning(i18n.global.t('error.versionConflict'))
            return false
        }

        const requestId = ++latestDocSyncRequestId.value
        try {
            const data: any = await getDocumentDetail(options.kbId.value, doc.id)
            if (requestId !== latestDocSyncRequestId.value) return false
            if (!options.currentDoc.value || options.currentDoc.value.id !== doc.id) return false
            options.currentDoc.value = data
            conflictedDocId.value = null
            setOriginalFromDoc(data)
            return true
        } catch (error) {
            console.error('Sync document failed:', error)
            if (!silent) {
                message.error(i18n.global.t('editor.syncFailed'))
            }
            return false
        }
    }

    const applyServerDocument = (data: any) => {
        const doc = options.currentDoc.value
        if (!doc || !data || data.id !== doc.id) return false
        clearSaveTimers()
        clearLocalDraft(doc.id)
        conflictedDocId.value = null
        conflictedBaseVersion = undefined
        // 编辑器接收外部内容后会做一次渲染序列化微调，短暂抑制误判为“用户未保存修改”
        suppressedDocId = doc.id
        suppressFormattingDirtyUntil = Date.now() + 800
        options.currentDoc.value = data
        setOriginalFromDoc(data)
        return true
    }

    watch(
        () => options.currentDoc.value?.content,
        (newContent: string | undefined) => {
            const doc = options.currentDoc.value
            if (!doc || doc.id !== suppressedDocId) return
            if (Date.now() <= suppressFormattingDirtyUntil) {
                originalDocContent.value = newContent || ''
                clearSaveTimers()
            } else {
                suppressedDocId = null
            }
        }
    )

    const versionConflict = computed(() => !!options.currentDoc.value && conflictedDocId.value === options.currentDoc.value.id)
    const discardConflictingDraftAndReload = async () => {
        const id = options.currentDoc.value?.id
        if (!id || !versionConflict.value || !options.currentDoc.value) return false
        const prior = { name: options.currentDoc.value.name, content: options.currentDoc.value.content,
            paperBgColor: options.currentDoc.value.paperBgColor, paperBgImage: options.currentDoc.value.paperBgImage }
        try {
            const data: any = await getDocumentDetail(options.kbId.value, id)
            const current = options.currentDoc.value
            if (current?.id !== id || !versionConflict.value) return false
            if (current.name !== prior.name || current.content !== prior.content ||
                current.paperBgColor !== prior.paperBgColor || current.paperBgImage !== prior.paperBgImage) {
                saveDraftToLocal(current)
                message.warning(i18n.global.t('error.versionConflict'))
                return false
            }
            clearLocalDraft(id)
            conflictedDocId.value = null
            conflictedBaseVersion = undefined
            options.currentDoc.value = data
            setOriginalFromDoc(data)
            return true
        } catch (error) {
            console.error('Reload failed:', error)
            message.error(i18n.global.t('editor.syncFailed'))
            return false
        }
    }

    const scheduleAutoSave = () => {
        if (autoSaveTimer) clearTimeout(autoSaveTimer)
        if (!options.currentDoc.value || !hasUnsavedChanges.value || conflictedDocId.value === options.currentDoc.value.id) return
        autoSaveTimer = setTimeout(() => {
            void saveDocument({ silent: true, reason: 'auto' })
        }, AUTO_SAVE_DELAY_MS)
    }

    const scheduleLocalDraftSave = () => {
        if (localDraftTimer) clearTimeout(localDraftTimer)
        if (!options.currentDoc.value || !hasUnsavedChanges.value) return
        localDraftTimer = setTimeout(() => {
            saveDraftToLocal(options.currentDoc.value)
        }, LOCAL_DRAFT_DELAY_MS)
    }

    const flushSaveAndDraft = () => {
        if (localDraftTimer) {
            clearTimeout(localDraftTimer)
            localDraftTimer = null
        }
        saveDraftToLocal(options.currentDoc.value)
        if (autoSaveTimer) {
            clearTimeout(autoSaveTimer)
            autoSaveTimer = null
        }
        void saveDocument({ silent: true, reason: 'lifecycle' })
    }

    const clearSaveTimers = () => {
        disposed = true
        if (localDraftTimer) {
            clearTimeout(localDraftTimer)
            localDraftTimer = null
        }
        if (autoSaveTimer) {
            clearTimeout(autoSaveTimer)
            autoSaveTimer = null
        }
    }

    return {
        docLoading,
        saving,
        originalDocContent,
        originalDocName,
        hasUnsavedChanges,
        versionConflict,
        discardConflictingDraftAndReload,
        lastSavedAt,
        lastSaveReason,
        lastSavedLabel,
        setOriginalFromDoc,
        saveDraftToLocal,
        clearLocalDraft,
        restoreLocalDraftIfNeeded,
        saveDocument,
        loadDocumentById,
        selectDocument,
        syncCurrentDocFromServer,
        applyServerDocument,
        scheduleAutoSave,
        scheduleLocalDraftSave,
        flushSaveAndDraft,
        clearSaveTimers
    }
}
