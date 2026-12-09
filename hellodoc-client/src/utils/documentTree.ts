export interface TreeDocument {
    id: number
    name: string
    type: string
    parentId: number | null
    orderNum: number | null
}

export const sortDocuments = <T extends TreeDocument>(a: T, b: T) => {
    // 文件夹永远排在文档前面
    const typeA = a.type === 'folder' ? 0 : 1
    const typeB = b.type === 'folder' ? 0 : 1
    if (typeA !== typeB) return typeA - typeB
    if (a.orderNum == null && b.orderNum != null) return 1
    if (a.orderNum != null && b.orderNum == null) return -1
    if (a.orderNum != null && b.orderNum != null && a.orderNum !== b.orderNum) return a.orderNum - b.orderNum
    return a.id - b.id
}

const ORDER_SPACING = 10000

/**
 * 估算新建节点用于前端乐观更新的 orderNum：
 * 紧接在同级最后一个已有文件夹之后（若无文件夹则在同级最前面）。
 */
export const estimateInsertOrderNum = <T extends TreeDocument>(
    documents: T[],
    parentId: number | null
): number => {
    const siblings = documents.filter(d => d.parentId === parentId).sort(sortDocuments)
    if (siblings.length === 0) {
        return ORDER_SPACING
    }

    const folders = siblings.filter(d => d.type === 'folder')
    const files = siblings.filter(d => d.type !== 'folder')

    if (folders.length === 0) {
        const minOrder = files[0]?.orderNum ?? 0
        return minOrder - ORDER_SPACING
    }

    const lastFolderOrder = folders[folders.length - 1]?.orderNum ?? 0
    if (files.length === 0) {
        return lastFolderOrder + ORDER_SPACING
    }

    const firstFileOrder = files[0]?.orderNum ?? 0
    if (firstFileOrder - lastFolderOrder > 1) {
        return Math.floor((lastFolderOrder + firstFileOrder) / 2)
    }
    // 间隙不足时先取 lastFolderOrder + 1 占位，随后由后端重排结果同步
    return lastFolderOrder + 1
}

/**
 * 获取指定文件夹在当前展开状态下的最后一个可见子孙节点 ID（未展开或无子节点时返回自身 ID）。
 */
export const getLastVisibleNodeIdInSubtree = <T extends TreeDocument>(
    documents: T[],
    expandedFolders: Set<number>,
    folderId: number
): number => {
    let currentId = folderId
    while (expandedFolders.has(currentId)) {
        const children = documents.filter(d => d.parentId === currentId).sort(sortDocuments)
        if (children.length === 0) break
        const lastChild = children[children.length - 1]
        if (!lastChild) break
        currentId = lastChild.id
        if (lastChild.type !== 'folder') break
    }
    return currentId
}

/**
 * 计算内联新建输入框应该紧接在哪个节点 ID 之后渲染；返回 null 表示渲染在根目录最顶部。
 */
export const resolveInlineCreateInsertAfterId = <T extends TreeDocument>(
    documents: T[],
    expandedFolders: Set<number>,
    parentId: number | null
): number | null => {
    const folders = documents
        .filter(d => d.parentId === parentId && d.type === 'folder')
        .sort(sortDocuments)
    if (folders.length > 0) {
        const lastFolder = folders[folders.length - 1]
        if (lastFolder) {
            return getLastVisibleNodeIdInSubtree(documents, expandedFolders, lastFolder.id)
        }
    }
    return parentId
}

/**
 * 保持各组内部相对顺序不变，将文件夹统一排在文档前面。
 */
export const partitionFoldersFirst = <T extends TreeDocument>(items: T[]): T[] => {
    const folders = items.filter(item => item.type === 'folder')
    const files = items.filter(item => item.type !== 'folder')
    return [...folders, ...files]
}

/**
 * 拖拽排序边界就近约束：
 * - 文件夹不允许落在文档之后（自动归位到同级最后一个文件夹之后，或第一个文档之前）
 * - 文档不允许落在文件夹之前（自动归位到同级第一个文档之前，或最后一个文件夹之后）
 */
export const resolveConstrainedDropTarget = <T extends TreeDocument>(
    documents: T[],
    draggingType: string,
    targetDoc: T,
    rawPosition: 'before' | 'after' | 'inside',
    excludedIds: Set<number> = new Set()
): { targetDoc: T; position: 'before' | 'after' | 'inside' } => {
    if (rawPosition === 'inside' && targetDoc.type === 'folder') {
        return { targetDoc, position: 'inside' }
    }

    const siblings = documents
        .filter(d => d.parentId === targetDoc.parentId && !excludedIds.has(d.id))
        .sort(sortDocuments)

    const folders = siblings.filter(d => d.type === 'folder')
    const files = siblings.filter(d => d.type !== 'folder')

    if (draggingType === 'folder') {
        if (targetDoc.type !== 'folder') {
            const lastFolder = folders[folders.length - 1]
            if (lastFolder) {
                return { targetDoc: lastFolder, position: 'after' }
            }
            const firstFile = files[0]
            if (firstFile) {
                return { targetDoc: firstFile, position: 'before' }
            }
        }
        return { targetDoc, position: rawPosition }
    }

    // 拖动文档时：不允许放到文件夹之前，也不允许插在两个文件夹之间
    if (targetDoc.type === 'folder') {
        const lastFolder = folders[folders.length - 1]
        if (rawPosition === 'before' || (lastFolder && targetDoc.id !== lastFolder.id)) {
            const firstFile = files[0]
            if (firstFile) {
                return { targetDoc: firstFile, position: 'before' }
            }
            if (lastFolder) {
                return { targetDoc: lastFolder, position: 'after' }
            }
        }
    }

    return { targetDoc, position: rawPosition }
}

export const expandAncestorFolders = <T extends TreeDocument>(
    expandedFolders: Set<number>,
    documents: T[],
    targetDocId: number
) => {
    const map = new Map<number, T>()
    documents.forEach(doc => map.set(doc.id, doc))
    let current = map.get(targetDocId)
    while (current && current.parentId !== null) {
        expandedFolders.add(current.parentId)
        current = map.get(current.parentId)
    }
}

export const buildOrderedDocuments = <T extends TreeDocument>(
    documents: T[],
    expandedFolders: Set<number>,
    rawSearchQuery: string
): Array<T & { depth: number }> => {
    const result: Array<T & { depth: number }> = []
    const searchQuery = rawSearchQuery.toLowerCase().trim()
    const docMap = new Map<number, T>()
    documents.forEach(doc => docMap.set(doc.id, doc))
    const itemsToShow = new Set<number>()

    if (searchQuery) {
        documents.forEach(doc => {
            if (!doc.name.toLowerCase().includes(searchQuery)) return
            itemsToShow.add(doc.id)
            let parentId = doc.parentId
            while (parentId !== null) {
                itemsToShow.add(parentId)
                const parent = docMap.get(parentId)
                parentId = parent ? parent.parentId : null
            }
        })
    }

    const build = (parentId: number | null, depth: number) => {
        let children = documents.filter(d => d.parentId === parentId)
        if (searchQuery) {
            children = children.filter(child => itemsToShow.has(child.id))
        }
        children.sort(sortDocuments)

        children.forEach(child => {
            result.push({ ...child, depth })
            const shouldExpand = searchQuery
                ? itemsToShow.has(child.id)
                : expandedFolders.has(child.id)
            if (child.type === 'folder' && shouldExpand) {
                build(child.id, depth + 1)
            }
        })
    }

    build(null, 0)
    return result
}
