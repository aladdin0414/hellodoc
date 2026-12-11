package com.nopkg.hellodoc.services.impl;

import com.nopkg.hellodoc.audit.AuditAction;
import com.nopkg.hellodoc.audit.AuditTargetType;
import com.nopkg.hellodoc.audit.Auditable;
import com.nopkg.hellodoc.entities.KbDocument;
import com.nopkg.hellodoc.entities.KbDocumentContent;
import com.nopkg.hellodoc.entities.KbDocumentRevision;
import com.nopkg.hellodoc.entities.KbKnowledgeBase;
import com.nopkg.hellodoc.entities.KbAsset;
import com.nopkg.hellodoc.enums.DocStatus;
import com.nopkg.hellodoc.enums.DocType;
import com.nopkg.hellodoc.exceptions.BusinessException;
import com.nopkg.hellodoc.exceptions.ResourceNotFoundException;
import com.nopkg.hellodoc.repositories.KbDocRelationRepository;
import com.nopkg.hellodoc.repositories.KbDocumentContentRepository;
import com.nopkg.hellodoc.repositories.KbDocumentRepository;
import com.nopkg.hellodoc.services.DocumentService;
import com.nopkg.hellodoc.services.KbService;
import com.nopkg.hellodoc.services.PermissionChecker;
import com.nopkg.hellodoc.services.RevisionService;
import com.nopkg.hellodoc.services.SearchService;
import com.nopkg.hellodoc.services.AssetService;
import com.nopkg.hellodoc.services.relation.DocumentSavedEvent;
import com.nopkg.hellodoc.web.ApiResponse;
import com.nopkg.hellodoc.web.dto.kb.DocCreateDTO;
import com.nopkg.hellodoc.web.dto.kb.DocUpdateDTO;
import java.util.Map;
import lombok.RequiredArgsConstructor;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.data.domain.Pageable;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.util.StringUtils;

import java.time.OffsetDateTime;
import java.util.Comparator;
import java.util.List;
import java.util.HashSet;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.springframework.security.crypto.password.PasswordEncoder;
import lombok.extern.slf4j.Slf4j;

@Service
@RequiredArgsConstructor
@Slf4j
public class DocumentServiceImpl implements DocumentService {

    @jakarta.persistence.PersistenceContext
    private jakarta.persistence.EntityManager entityManager;

    @org.springframework.beans.factory.annotation.Autowired
    private com.nopkg.hellodoc.services.DocumentWriteLockGuard writeLockGuard;

    private final KbDocumentRepository documentRepository;
    private final KbDocumentContentRepository contentRepository;
    private final KbService kbService;
    private final PermissionChecker permissionChecker;
    private final RevisionService revisionService;
    private final SearchService searchService;
    private final ApplicationEventPublisher eventPublisher;
    private final KbDocRelationRepository docRelationRepository;
    private final PasswordEncoder passwordEncoder;
    private final AssetService assetService;
    private final com.nopkg.hellodoc.mcp.DirectoryRevision directoryRevision;

    private static final Pattern MANAGED_MARKDOWN_IMAGE = Pattern.compile(
            "(!\\[(?:\\\\.|[^\\]\\\\])*\\]\\()\\s*(?:<)?(?:https?://[^\\s)>\"']+)?/api/assets/(\\d+)/(?:raw|download)(?:[?#][^\\s)>\"']*)?(?:>)?((?:\\s+(?:\"[^\"]*\"|'[^']*'))?\\s*\\))",
            Pattern.CASE_INSENSITIVE);

    private static final Pattern MANAGED_HTML_IMAGE = Pattern.compile(
            "<img\\b([^>]*?)\\bsrc\\s*=\\s*([\"'])(?:https?://[^\"'\\s>]+)?/api/assets/(\\d+)/(?:raw|download)(?:[?#][^\"'\\s>]*)?\\2([^>]*)>",
            Pattern.CASE_INSENSITIVE);

    private static final Pattern HTML_ALT_ATTR = Pattern.compile(
            "\\balt\\s*=\\s*(?:\"([^\"]*)\"|'([^']*)')",
            Pattern.CASE_INSENSITIVE);

    private static final Pattern HTML_TITLE_ATTR = Pattern.compile(
            "\\btitle\\s*=\\s*(?:\"([^\"]*)\"|'([^']*)')",
            Pattern.CASE_INSENSITIVE);

    private static final String MISSING_ASSET_MARKER = "";

    private static final int ORDER_SPACING = 10000;

    /**
     * 计算新建节点默认 orderNum：
     * 紧接在同级最后一个已有文件夹之后（若无文件夹则放在同级最前面）。
     * 当最后一个文件夹与第一个文档之间间隙不足时，先按“文件夹在前、文档在后”重排同级 orderNum 再插入。
     */
    private int computeDefaultInsertOrderNum(Long kbId, Long parentId) {
        List<KbDocument> siblings = new java.util.ArrayList<>(
                parentId != null
                        ? documentRepository.findByKbIdAndParentIdAndDeletedAtIsNull(kbId, parentId)
                        : documentRepository.findByKbIdAndParentIsNullAndDeletedAtIsNull(kbId)
        );
        if (siblings.isEmpty()) {
            return ORDER_SPACING;
        }

        siblings.sort(Comparator
                .comparing((KbDocument d) -> d.getType() == DocType.FOLDER ? 0 : 1)
                .thenComparing(d -> d.getOrderNum() == null ? Integer.MAX_VALUE : d.getOrderNum())
                .thenComparing(KbDocument::getId));

        int lastFolderIndex = -1;
        for (int i = 0; i < siblings.size(); i++) {
            if (siblings.get(i).getType() == DocType.FOLDER) {
                lastFolderIndex = i;
            }
        }

        if (lastFolderIndex == -1) {
            int firstOrder = siblings.get(0).getOrderNum() == null ? 0 : siblings.get(0).getOrderNum();
            return firstOrder - ORDER_SPACING;
        }

        if (lastFolderIndex == siblings.size() - 1) {
            int lastFolderOrder = siblings.get(lastFolderIndex).getOrderNum() == null
                    ? 0
                    : siblings.get(lastFolderIndex).getOrderNum();
            return lastFolderOrder + ORDER_SPACING;
        }

        int lastFolderOrder = siblings.get(lastFolderIndex).getOrderNum() == null
                ? 0
                : siblings.get(lastFolderIndex).getOrderNum();
        int firstFileOrder = siblings.get(lastFolderIndex + 1).getOrderNum() == null
                ? 0
                : siblings.get(lastFolderIndex + 1).getOrderNum();

        if ((long) firstFileOrder - (long) lastFolderOrder > 1L) {
            return (int) (((long) lastFolderOrder + (long) firstFileOrder) / 2L);
        }

        // 间隙不足或历史数据倒挂/相等时，按当前同级顺序以 10000 为步长重排
        List<KbDocument> changed = new java.util.ArrayList<>();
        for (int i = 0; i < siblings.size(); i++) {
            int desiredOrder = (i + 1) * ORDER_SPACING;
            KbDocument sibling = siblings.get(i);
            if (!Integer.valueOf(desiredOrder).equals(sibling.getOrderNum())) {
                sibling.setOrderNum(desiredOrder);
                changed.add(sibling);
            }
        }
        if (!changed.isEmpty()) {
            documentRepository.saveAll(changed);
        }
        return (lastFolderIndex + 1) * ORDER_SPACING + (ORDER_SPACING / 2);
    }

    @Override
    @Transactional
    @Auditable(targetType = AuditTargetType.DOCUMENT, action = AuditAction.CREATE, targetIdExpression = "#result.id")
    public KbDocument create(Long userId, Long kbId, DocCreateDTO dto) {
        if (kbId == null) {
            throw new BusinessException(ApiResponse.Code.PARAM_ERROR, "kbId is required");
        }
        KbKnowledgeBase lockedDirectory = directoryRevision.lock(kbId);
        permissionChecker.checkKbRole(userId, java.util.Objects.requireNonNull(kbId),
                com.nopkg.hellodoc.enums.KbRole.EDITOR);
        KbKnowledgeBase kb = kbService.getKnowledgeBase(kbId);

        KbDocument doc = new KbDocument();
        doc.setKb(kb);
        doc.setName(dto.getName());
        doc.setType(dto.getType());
        doc.setSlug(dto.getSlug());
        doc.setPaperBgColor(dto.getPaperBgColor());
        if (dto.getExtraMeta() != null) {
            doc.setExtraMeta(new java.util.HashMap<>(dto.getExtraMeta()));
        }
        doc.setPaperBgImage(dto.getPaperBgImage());
        if (dto.getParentId() != null) {
            KbDocument parent = documentRepository.findByIdAndDeletedAtIsNull(dto.getParentId())
                    .orElseThrow(() -> new ResourceNotFoundException("Document", dto.getParentId()));
            if (parent.getKb() == null || !java.util.Objects.equals(parent.getKb().getId(), kbId)
                    || parent.getType() != DocType.FOLDER) {
                throw new BusinessException(ApiResponse.Code.PARAM_ERROR, "Parent must be a folder in this knowledge base");
            }
            permissionChecker.checkDocRole(userId, parent.getId(), com.nopkg.hellodoc.enums.DocRole.EDITOR);
            doc.setParent(parent);
        }

        if (dto.getOrderNum() != null) {
            doc.setOrderNum(dto.getOrderNum());
        } else {
            doc.setOrderNum(computeDefaultInsertOrderNum(kbId, dto.getParentId()));
        }
        doc.setStatus(DocStatus.DRAFT);
        doc.setIsOpen(true);
        doc.setIsCover(false);
        doc.setAuthorId(userId);
        doc.setLastEditorId(userId);
        if (StringUtils.hasText(dto.getPassword())) {
            doc.setIsEncrypted(true);
            doc.setPassword(passwordEncoder.encode(dto.getPassword()));
        } else {
            doc.setIsEncrypted(false);
        }
        doc.setCreatedAt(OffsetDateTime.now());
        doc.setUpdatedAt(OffsetDateTime.now());

        KbDocument saved = documentRepository.save(doc);
        directoryRevision.bump(lockedDirectory);

        if (StringUtils.hasText(dto.getContent())) {
            updateContent(userId, saved.getId(), dto.getContent());
            KbDocumentRevision revision = revisionService.autoSave(saved.getId(), dto.getContent(), userId);
            saved.setCurrentVersion(revision.getVersion());
            saved = documentRepository.save(saved);
            eventPublisher.publishEvent(new DocumentSavedEvent(saved.getId(), dto.getContent()));
        }

        searchService.updateIndex(saved.getId());
        return saved;
    }

    @Override
    @Transactional
    @Auditable(targetType = AuditTargetType.DOCUMENT, action = AuditAction.UPDATE, targetIdExpression = "#docId")
    public KbDocument update(Long userId, Long kbId, Long docId, DocUpdateDTO dto) {
        if (docId == null) {
            throw new BusinessException(ApiResponse.Code.PARAM_ERROR, "docId is required");
        }
        boolean mayAffectTree = dto.getParentId() != null || dto.getOrderNum() != null || dto.getType() != null || dto.getPassword() != null;
        KbKnowledgeBase lockedDirectory = mayAffectTree ? directoryRevision.lock(java.util.Objects.requireNonNull(kbId)) : null;
        KbKnowledgeBase kb = kbService.getKnowledgeBase(java.util.Objects.requireNonNull(kbId));

        KbDocument doc = documentRepository.findByIdForUpdate(docId)
                .orElseThrow(() -> new ResourceNotFoundException("Document", docId));
        entityManager.refresh(doc, jakarta.persistence.LockModeType.PESSIMISTIC_WRITE);
        Long previousParent = doc.getParent() == null ? null : doc.getParent().getId();
        Integer previousOrder = doc.getOrderNum();
        DocType previousType = doc.getType();
        boolean previousEncrypted = Boolean.TRUE.equals(doc.getIsEncrypted());
        permissionChecker.checkDocRole(userId, docId, com.nopkg.hellodoc.enums.DocRole.EDITOR);
        if (!doc.getKb().getId().equals(kb.getId())) {
            throw new BusinessException(ApiResponse.Code.RESOURCE_NOT_FOUND, "Document not found in kb");
        }

        if (dto.getContent() != null) writeLockGuard.check(docId, userId, dto.getCollabSessionId());
        if (dto.getContent() != null && dto.getExpectedVersion() == null) {
            throw new BusinessException(ApiResponse.Code.VERSION_REQUIRED);
        }
        if (dto.getContent() != null
                && !dto.getExpectedVersion().equals(doc.getCurrentVersion() == null ? 0 : doc.getCurrentVersion())) {
            throw new BusinessException(ApiResponse.Code.VERSION_CONFLICT, "VERSION_CONFLICT");
        }

        if (StringUtils.hasText(dto.getName())) {
            doc.setName(dto.getName());
        }
        if (dto.getType() != null) {
            doc.setType(dto.getType());
        }
        if (dto.getStatus() != null) {
            doc.setStatus(dto.getStatus());
        }
        if (dto.getSlug() != null) {
            doc.setSlug(dto.getSlug());
        }
        if (dto.getPaperBgColor() != null) {
            doc.setPaperBgColor(dto.getPaperBgColor());
        }
        if (dto.getExtraMeta() != null) {
            Map<String, Object> currentMeta = doc.getExtraMeta() != null ? new java.util.HashMap<>(doc.getExtraMeta()) : new java.util.HashMap<>();
            currentMeta.putAll(dto.getExtraMeta());
            doc.setExtraMeta(currentMeta);
        }
        if (dto.getPaperBgImage() != null) {
            doc.setPaperBgImage(dto.getPaperBgImage());
        }
        if (dto.getParentId() != null) {
            if (dto.getParentId().equals(-1L)) {
                // 哨兵值 -1 表示移动到根目录
                doc.setParent(null);
            } else {
                if (dto.getParentId().equals(docId)) {
                    throw new BusinessException(ApiResponse.Code.PARAM_ERROR, "parentId cannot be self");
                }
                KbDocument parent = documentRepository.findByIdAndDeletedAtIsNull(dto.getParentId())
                        .orElseThrow(() -> new ResourceNotFoundException("Document", dto.getParentId()));
                if (!parent.getKb().getId().equals(kb.getId())) {
                    throw new BusinessException(ApiResponse.Code.PARAM_ERROR, "parentId not in kb");
                }
                if (parent.getType() != DocType.FOLDER || Boolean.TRUE.equals(parent.getIsEncrypted())) {
                    throw new BusinessException(ApiResponse.Code.PARAM_ERROR, "parentId must be an accessible folder");
                }
                permissionChecker.checkDocRole(userId, parent.getId(), com.nopkg.hellodoc.enums.DocRole.EDITOR);
                for (KbDocument ancestor = parent; ancestor != null; ancestor = ancestor.getParent()) {
                    if (java.util.Objects.equals(ancestor.getId(), docId))
                        throw new BusinessException(ApiResponse.Code.PARAM_ERROR, "parentId cannot be a descendant");
                }
                doc.setParent(parent);
            }
        }
        if (dto.getOrderNum() != null) {
            doc.setOrderNum(dto.getOrderNum());
        }
        if (dto.getIsOpen() != null) {
            doc.setIsOpen(dto.getIsOpen());
        }
        if (dto.getIsCover() != null) {
            if (dto.getIsCover()) {
                // Ensure mutual exclusivity for cover
                documentRepository.findByKbIdAndIsCoverTrue(kbId).forEach(existingCover -> {
                    if (!existingCover.getId().equals(docId)) {
                        existingCover.setIsCover(false);
                        documentRepository.save(existingCover);
                    }
                });
            }
            doc.setIsCover(dto.getIsCover());
        }

        doc.setLastEditorId(userId);
        if (dto.getPassword() != null) {
            if (StringUtils.hasText(dto.getPassword())) {
                doc.setIsEncrypted(true);
                doc.setPassword(passwordEncoder.encode(dto.getPassword()));
            } else {
                doc.setIsEncrypted(false);
                doc.setPassword(null);
            }
        }
        doc.setUpdatedAt(OffsetDateTime.now());

        if (dto.getContent() != null) {
            updateContent(userId, docId, dto.getContent());
            KbDocumentRevision revision = revisionService.autoSave(docId, dto.getContent(), userId, dto.getRevisionMessage());
            doc.setCurrentVersion(revision.getVersion());
            eventPublisher.publishEvent(new DocumentSavedEvent(docId, dto.getContent()));
        }

        KbDocument saved = documentRepository.save(doc);
        Long nextParent = doc.getParent() == null ? null : doc.getParent().getId();
        if (mayAffectTree && (!java.util.Objects.equals(previousParent, nextParent)
                || !java.util.Objects.equals(previousOrder, doc.getOrderNum()) || previousType != doc.getType()
                || previousEncrypted != Boolean.TRUE.equals(doc.getIsEncrypted()))) directoryRevision.bump(lockedDirectory);
        searchService.updateIndex(saved.getId());
        return saved;
    }

    @Override
    @Transactional
    @Auditable(targetType = AuditTargetType.DOCUMENT, action = AuditAction.DELETE, targetIdExpression = "#docId")
    public void delete(Long userId, Long kbId, Long docId) {
        if (docId == null) {
            throw new BusinessException(ApiResponse.Code.PARAM_ERROR, "docId is required");
        }
        KbKnowledgeBase lockedDirectory = directoryRevision.lock(java.util.Objects.requireNonNull(kbId));
        permissionChecker.checkDocRole(userId, docId, com.nopkg.hellodoc.enums.DocRole.EDITOR);
        kbService.getKnowledgeBase(kbId);

        OffsetDateTime now = OffsetDateTime.now();
        java.util.ArrayDeque<Long> stack = new java.util.ArrayDeque<>();
        stack.push(docId);

        while (!stack.isEmpty()) {
            Long currentId = stack.pop();
            KbDocument doc = documentRepository.findByIdAndDeletedAtIsNull(currentId).orElse(null);
            if (doc == null) {
                continue;
            }
            if (!doc.getKb().getId().equals(kbId)) {
                throw new BusinessException(ApiResponse.Code.RESOURCE_NOT_FOUND, "Document not found in kb");
            }

            doc.setDeletedAt(now);
            documentRepository.save(doc);
            searchService.deleteIndex(currentId);
            docRelationRepository.deleteByIdSourceDocIdOrIdTargetDocId(currentId, currentId);

            List<KbDocument> children = documentRepository.findByKbIdAndParentIdAndDeletedAtIsNull(kbId, currentId);
            for (KbDocument child : children) {
                if (child != null && child.getId() != null) {
                    stack.push(child.getId());
                }
            }
        }
        directoryRevision.bump(lockedDirectory);
    }

    @Override
    @Transactional
    @Auditable(targetType = AuditTargetType.DOCUMENT, action = AuditAction.RESTORE, targetIdExpression = "#docId")
    public void restore(Long userId, Long kbId, Long docId) {
        if (kbId == null) {
            throw new BusinessException(ApiResponse.Code.PARAM_ERROR, "kbId is required");
        }
        KbKnowledgeBase lockedDirectory = directoryRevision.lock(kbId);
        permissionChecker.checkKbRole(userId, kbId, com.nopkg.hellodoc.enums.KbRole.EDITOR);

        KbDocument doc = documentRepository.findById(docId)
                .orElseThrow(() -> new ResourceNotFoundException("Document", docId));

        if (!doc.getKb().getId().equals(kbId)) {
            throw new BusinessException(ApiResponse.Code.RESOURCE_NOT_FOUND, "Document not found in kb");
        }

        if (doc.getParent() != null && doc.getParent().getDeletedAt() != null) {
            doc.setParent(null);
        }

        java.util.ArrayDeque<Long> stack = new java.util.ArrayDeque<>();
        stack.push(docId);

        while (!stack.isEmpty()) {
            Long currentId = stack.pop();
            KbDocument current = documentRepository.findById(currentId).orElse(null);
            if (current == null) continue;

            current.setDeletedAt(null);
            documentRepository.save(current);
            searchService.rebuildIndexForRestoredDoc(currentId);

            List<KbDocument> children = documentRepository.findByKbIdAndParentId(kbId, currentId);
            for (KbDocument child : children) {
                if (child != null && child.getDeletedAt() != null) {
                    stack.push(child.getId());
                }
            }
        }
        directoryRevision.bump(lockedDirectory);
    }

    @Override
    public List<KbDocument> getTrashList(Long userId, Long kbId) {
        if (kbId == null) {
            throw new BusinessException(ApiResponse.Code.PARAM_ERROR, "kbId is required");
        }
        permissionChecker.checkKbRole(userId, kbId, com.nopkg.hellodoc.enums.KbRole.VIEWER);
        return documentRepository.findTrashTopItems(kbId);
    }

    @Override
    @Transactional
    @Auditable(targetType = AuditTargetType.DOCUMENT, action = AuditAction.DELETE, targetIdExpression = "#docId")
    public void permanentlyDelete(Long userId, Long kbId, Long docId) {
        if (docId == null || kbId == null) {
            throw new BusinessException(ApiResponse.Code.PARAM_ERROR, "docId and kbId are required");
        }
        KbKnowledgeBase lockedDirectory = directoryRevision.lock(kbId);
        permissionChecker.checkKbRole(userId, kbId, com.nopkg.hellodoc.enums.KbRole.ADMIN);

        java.util.ArrayDeque<Long> stack = new java.util.ArrayDeque<>();
        stack.push(docId);
        java.util.List<Long> idsToDelete = new java.util.ArrayList<>();

        while (!stack.isEmpty()) {
            Long currentId = stack.pop();
            KbDocument doc = documentRepository.findById(currentId).orElse(null);
            if (doc == null || !doc.getKb().getId().equals(kbId)) continue;

            idsToDelete.add(currentId);

            List<KbDocument> children = documentRepository.findByKbIdAndParentId(kbId, currentId);
            for (KbDocument child : children) {
                if (child != null && child.getId() != null) {
                    stack.push(child.getId());
                }
            }
        }

        if (!idsToDelete.isEmpty()) {
            documentRepository.clearParentByIds(idsToDelete);
            for (Long id : idsToDelete) {
                searchService.deleteIndex(id);
                docRelationRepository.deleteByIdSourceDocIdOrIdTargetDocId(id, id);
                contentRepository.deleteById(id);
                documentRepository.deleteById(id);
            }
            directoryRevision.bump(lockedDirectory);
        }
    }

    @Override
    @Transactional
    public void clearTrash(Long userId, Long kbId) {
        if (kbId == null) {
            throw new BusinessException(ApiResponse.Code.PARAM_ERROR, "kbId is required");
        }
        KbKnowledgeBase lockedDirectory = directoryRevision.lock(kbId);
        permissionChecker.checkKbRole(userId, kbId, com.nopkg.hellodoc.enums.KbRole.ADMIN);

        List<KbDocument> trashDocs = documentRepository.findAllTrashItems(kbId);
        if (trashDocs.isEmpty()) return;

        documentRepository.clearTrashParent(kbId);

        for (KbDocument doc : trashDocs) {
            Long id = doc.getId();
            searchService.deleteIndex(id);
            docRelationRepository.deleteByIdSourceDocIdOrIdTargetDocId(id, id);
            contentRepository.deleteById(id);
            documentRepository.deleteById(id);
        }
        directoryRevision.bump(lockedDirectory);
    }

    @Override
    public KbDocument getById(Long docId) {
        return documentRepository.findByIdAndDeletedAtIsNull(docId)
                .orElseThrow(() -> new ResourceNotFoundException("Document", docId));
    }

    @Override
    public KbDocument getBySlug(Long kbId, String slug) {
        return documentRepository.findByKbIdAndSlugAndDeletedAtIsNull(kbId, slug)
                .orElseThrow(() -> new ResourceNotFoundException("Document slug", slug));
    }

    @Override
    public List<KbDocument> getTree(Long kbId) {
        return documentRepository.findByKbIdAndDeletedAtIsNull(java.util.Objects.requireNonNull(kbId));
    }

    @Override
    @Transactional
    public void move(Long userId, Long docId, Long newParentId) {
        if (docId == null) {
            throw new BusinessException(ApiResponse.Code.PARAM_ERROR, "docId is required");
        }
        KbDocument initial = getById(docId);
        KbKnowledgeBase lockedDirectory = directoryRevision.lock(initial.getKb().getId());
        permissionChecker.checkDocRole(userId, docId, com.nopkg.hellodoc.enums.DocRole.EDITOR);
        KbDocument doc = getById(docId);

        if (newParentId != null) {
            KbDocument newParent = getById(newParentId);
            if (newParent.getKb() == null || !newParent.getKb().getId().equals(doc.getKb().getId())
                    || newParent.getType() != DocType.FOLDER) {
                throw new BusinessException(ApiResponse.Code.PARAM_ERROR, "Destination is not a folder in this knowledge base");
            }
            for (KbDocument ancestor = newParent; ancestor != null; ancestor = ancestor.getParent()) {
                if (java.util.Objects.equals(ancestor.getId(), docId))
                    throw new BusinessException(ApiResponse.Code.PARAM_ERROR, "Destination cannot be inside the moved document");
            }
            permissionChecker.checkDocRole(userId, newParentId, com.nopkg.hellodoc.enums.DocRole.EDITOR);
            doc.setParent(newParent);
        } else {
            doc.setParent(null);
        }

        doc.setUpdatedAt(OffsetDateTime.now());
        documentRepository.save(doc);
        directoryRevision.bump(lockedDirectory);
    }

    private void updateContent(Long userId, Long docId, String content) {
        int updated = contentRepository.updateContent(docId, content, OffsetDateTime.now());
        if (updated == 0) {
            KbDocumentContent c = new KbDocumentContent();
            c.setDocId(docId);
            c.setContent(content);
            c.setUpdatedAt(OffsetDateTime.now());
            contentRepository.save(c);
        }
    }

    @Override
    public String getContent(Long docId) {
        KbDocument doc = getById(docId);
        if (Boolean.TRUE.equals(doc.getIsEncrypted())) {
            return "";
        }
        return getUnprotectedContent(docId);
    }

    @Override
    public String getUnprotectedContent(Long docId) {
        return contentRepository.findById(docId)
                .map(KbDocumentContent::getContent)
                .orElse("");
    }

    @Override
    @Transactional(readOnly = true)
    public KbDocument unlockDocument(Long userId, Long docId, String password) {
        KbDocument doc = getById(docId);
        if (!Boolean.TRUE.equals(doc.getIsEncrypted())) {
            return doc;
        }
        if (passwordEncoder.matches(password, doc.getPassword())) {
            // Success
            return doc;
        } else {
            throw new BusinessException(ApiResponse.Code.PARAM_ERROR, com.nopkg.hellodoc.utils.MessageUtils.get("auth.password_incorrect", "Incorrect password"));
        }
    }

    @Override
    public List<KbDocumentRevision> listRevisions(Long userId, Long kbId, Long docId) {
        if (docId == null) {
            throw new BusinessException(ApiResponse.Code.PARAM_ERROR, "docId is required");
        }
        permissionChecker.checkDocRole(userId, docId, com.nopkg.hellodoc.enums.DocRole.VIEWER);
        KbDocument doc = getById(docId);
        if (!doc.getKb().getId().equals(kbId)) {
            throw new BusinessException(ApiResponse.Code.RESOURCE_NOT_FOUND, "Document not found in kb");
        }
        return revisionService.getRevisionHistory(docId, Pageable.unpaged()).getContent();
    }

    @Override
    @Transactional
    @Auditable(targetType = AuditTargetType.DOCUMENT, action = AuditAction.UPDATE, targetIdExpression = "#docId")
    public KbDocumentRevision createRevision(Long userId, Long kbId, Long docId, String content, String message, Integer expectedVersion, String collabSessionId) {
        if (docId == null) {
            throw new BusinessException(ApiResponse.Code.PARAM_ERROR, "docId is required");
        }
        KbDocument doc = documentRepository.findByIdForUpdate(docId)
                .orElseThrow(() -> new ResourceNotFoundException("Document", docId));
        entityManager.refresh(doc, jakarta.persistence.LockModeType.PESSIMISTIC_WRITE);
        permissionChecker.checkDocRole(userId, docId, com.nopkg.hellodoc.enums.DocRole.EDITOR);
        writeLockGuard.check(docId, userId, collabSessionId);
        if (expectedVersion == null) throw new BusinessException(ApiResponse.Code.VERSION_REQUIRED);
        if (!expectedVersion.equals(doc.getCurrentVersion() == null ? 0 : doc.getCurrentVersion()))
            throw new BusinessException(ApiResponse.Code.VERSION_CONFLICT);
        if (!doc.getKb().getId().equals(kbId)) {
            throw new BusinessException(ApiResponse.Code.RESOURCE_NOT_FOUND, "Document not found in kb");
        }

        KbDocumentRevision saved = revisionService.createRevision(docId, content,
                com.nopkg.hellodoc.enums.RevisionType.MANUAL, message, userId);

        updateContent(userId, docId, content);
        doc.setCurrentVersion(saved.getVersion());
        doc.setLastEditorId(userId);
        doc.setUpdatedAt(OffsetDateTime.now());
        documentRepository.save(doc);

        searchService.updateIndex(docId);
        return saved;
    }

    @Override
    @Transactional
    @Auditable(targetType = AuditTargetType.DOCUMENT, action = AuditAction.CREATE, targetIdExpression = "#result.id")
    public KbDocument duplicate(Long userId, Long kbId, Long docId) {
        if (docId == null) {
            throw new BusinessException(ApiResponse.Code.PARAM_ERROR, "docId is required");
        }
        KbKnowledgeBase lockedDirectory = directoryRevision.lock(java.util.Objects.requireNonNull(kbId));
        permissionChecker.checkDocRole(java.util.Objects.requireNonNull(userId), docId,
                com.nopkg.hellodoc.enums.DocRole.EDITOR);
        KbKnowledgeBase kb = kbService.getKnowledgeBase(java.util.Objects.requireNonNull(kbId));

        KbDocument original = getById(docId);
        if (!original.getKb().getId().equals(kb.getId())) {
            throw new BusinessException(ApiResponse.Code.RESOURCE_NOT_FOUND, "Document not found in kb");
        }

        // Find max orderNum among siblings to place duplicate at the end
        Integer maxOrderNum;
        if (original.getParent() != null) {
            maxOrderNum = documentRepository.findMaxOrderNumByKbIdAndParentId(kbId, original.getParent().getId());
        } else {
            maxOrderNum = documentRepository.findMaxOrderNumByKbIdAndParentIsNull(kbId);
        }

        KbDocument result = recursiveDuplicate(
                userId,
                original,
                kb,
                original.getParent(),
                original.getName() + " (" + com.nopkg.hellodoc.utils.MessageUtils.get("doc.copy_suffix", "Copy") + ")",
                maxOrderNum == null ? 0 : maxOrderNum + 1);
        directoryRevision.bump(lockedDirectory);
        return result;
    }

    private KbDocument recursiveDuplicate(Long userId, KbDocument source, KbKnowledgeBase kb, KbDocument targetParent,
            String targetName, Integer targetOrderNum) {
        permissionChecker.checkDocRole(userId, source.getId(), com.nopkg.hellodoc.enums.DocRole.EDITOR);
        KbDocument copy = new KbDocument();
        copy.setKb(kb);
        copy.setName(targetName);
        copy.setType(source.getType());
        copy.setParent(targetParent);
        copy.setOrderNum(targetOrderNum == null ? 0 : targetOrderNum);
        copy.setStatus(DocStatus.DRAFT);
        copy.setPaperBgColor(source.getPaperBgColor());
        if (source.getExtraMeta() != null) {
            copy.setExtraMeta(new java.util.HashMap<>(source.getExtraMeta()));
        }
        copy.setPaperBgImage(source.getPaperBgImage());
        copy.setIsOpen(source.getIsOpen());
        copy.setIsCover(false);
        copy.setAuthorId(userId);
        copy.setLastEditorId(userId);
        copy.setCreatedAt(OffsetDateTime.now());
        copy.setUpdatedAt(OffsetDateTime.now());

        KbDocument saved = documentRepository.save(copy);

        if (source.getType() == DocType.FOLDER) {
            List<KbDocument> children = documentRepository
                    .findByKbIdAndParentIdAndDeletedAtIsNull(source.getKb().getId(), source.getId());
            children.sort(Comparator
                    .comparing((KbDocument d) -> d.getOrderNum() == null ? Integer.MAX_VALUE : d.getOrderNum())
                    .thenComparing((KbDocument d) -> d.getType() == DocType.FOLDER ? 0 : 1)
                    .thenComparing(KbDocument::getName, Comparator.nullsFirst(String::compareToIgnoreCase))
                    .thenComparing(KbDocument::getId));
            for (KbDocument child : children) {
                Integer childOrderNum = child.getOrderNum();
                recursiveDuplicate(userId, child, kb, saved, child.getName(), childOrderNum);
            }
        } else {
            String sourceContent = getContent(source.getId());
            if (StringUtils.hasText(sourceContent)) {
                updateContent(userId, saved.getId(), sourceContent);
            }
        }

        searchService.updateIndex(saved.getId());
        return saved;
    }

    @Override
    @Transactional
    @Auditable(targetType = AuditTargetType.DOCUMENT, action = AuditAction.CREATE, targetIdExpression = "#result.id")
    public KbDocument copyToKb(Long userId, Long sourceDocId, Long targetKbId) {
        if (sourceDocId == null || targetKbId == null) {
            throw new BusinessException(ApiResponse.Code.PARAM_ERROR, "sourceDocId and targetKbId are required");
        }
        KbDocument initial = getById(sourceDocId);
        long sourceKbId = initial.getKb().getId();
        long first = Math.min(sourceKbId, targetKbId);
        long second = Math.max(sourceKbId, targetKbId);
        KbKnowledgeBase firstLocked = directoryRevision.lock(first);
        KbKnowledgeBase secondLocked = first == second ? firstLocked : directoryRevision.lock(second);
        KbKnowledgeBase targetLocked = targetKbId == first ? firstLocked : secondLocked;
        // 校验目标知识库编辑权限
        permissionChecker.checkKbRole(userId, targetKbId, com.nopkg.hellodoc.enums.KbRole.EDITOR);
        KbKnowledgeBase targetKb = kbService.getKnowledgeBase(targetKbId);

        // 获取源文档
        KbDocument sourceDoc = getById(sourceDocId);
        String sourceKbTitle = sourceDoc.getKb().getTitle();

        // 递归拷贝逻辑
        KbDocument result = recursiveCopy(userId, sourceDoc, targetKb, null, sourceKbTitle, false);
        directoryRevision.bump(targetLocked);
        return result;
    }

    private KbDocument recursiveCopy(Long userId, KbDocument source, KbKnowledgeBase targetKb, KbDocument targetParent,
            String sourceKbTitle, boolean preserveSourceOrderNum) {
        permissionChecker.checkDocRole(userId, source.getId(), com.nopkg.hellodoc.enums.DocRole.VIEWER);
        KbDocument copy = new KbDocument();
        copy.setKb(targetKb);
        copy.setName(source.getName());
        copy.setType(source.getType());
        copy.setParent(targetParent);
        copy.setStatus(source.getStatus());
        copy.setPaperBgColor(source.getPaperBgColor());
        if (source.getExtraMeta() != null) {
            copy.setExtraMeta(new java.util.HashMap<>(source.getExtraMeta()));
        }
        copy.setPaperBgImage(source.getPaperBgImage());
        copy.setIsOpen(source.getIsOpen());
        copy.setIsCover(false); // 拷贝不作为封面
        copy.setAuthorId(userId);
        copy.setLastEditorId(userId);
        copy.setCreatedAt(OffsetDateTime.now());
        copy.setUpdatedAt(OffsetDateTime.now());

        // 计算 orderNum：如果是根目录，取目标知识库根目录最大值；如果是子目录，取父节点下最大值
        Integer sourceOrderNum = source.getOrderNum();
        if (preserveSourceOrderNum && sourceOrderNum != null) {
            copy.setOrderNum(sourceOrderNum);
        } else {
            Integer maxOrderNum;
            if (targetParent != null) {
                maxOrderNum = documentRepository.findMaxOrderNumByKbIdAndParentId(targetKb.getId(), targetParent.getId());
            } else {
                maxOrderNum = documentRepository.findMaxOrderNumByKbIdAndParentIsNull(targetKb.getId());
            }
            copy.setOrderNum(maxOrderNum == null ? 0 : maxOrderNum + 1);
        }

        KbDocument saved = documentRepository.save(copy);

        // 如果是文件，拷贝内容
        if (source.getType() == com.nopkg.hellodoc.enums.DocType.FILE) {
            String content = contentRepository.findById(source.getId())
                    .map(KbDocumentContent::getContent)
                    .orElse("");
            if (StringUtils.hasText(content)) {
                updateContent(userId, saved.getId(), content);
                // 增加修订记录
                var initialRevision = revisionService.createRevision(saved.getId(), content, com.nopkg.hellodoc.enums.RevisionType.MANUAL,
                        com.nopkg.hellodoc.utils.MessageUtils.get("doc.copy_from_kb", "Copy from Knowledge Base: ") + "【" + sourceKbTitle + "】", userId);
                saved.setCurrentVersion(initialRevision.getVersion());
                saved = documentRepository.save(saved);
            }
        } else {
            // 如果是文件夹，递归拷贝子节点
            List<KbDocument> children = documentRepository
                    .findByKbIdAndParentIdAndDeletedAtIsNull(source.getKb().getId(), source.getId());
            children.sort(Comparator
                    .comparing((KbDocument d) -> d.getOrderNum() == null ? Integer.MAX_VALUE : d.getOrderNum())
                    .thenComparing((KbDocument d) -> d.getType() == DocType.FOLDER ? 0 : 1)
                    .thenComparing(KbDocument::getName, Comparator.nullsFirst(String::compareToIgnoreCase))
                    .thenComparing(KbDocument::getId));
            for (KbDocument child : children) {
                recursiveCopy(userId, child, targetKb, saved, sourceKbTitle, true);
            }
        }

        searchService.updateIndex(saved.getId());
        return saved;
    }

    @Override
    @Transactional
    public void incrementViewCount(Long docId) {
        documentRepository.incrementViewCount(docId);
    }

    @Override
    @Transactional(readOnly = true)
    public void exportToZip(Long userId, Long kbId, Long docId, java.io.OutputStream outputStream) {
        permissionChecker.checkDocRole(userId, docId, com.nopkg.hellodoc.enums.DocRole.EDITOR);

        List<KbDocument> docs = documentRepository.findSubtree(kbId, docId);
        if (docs.isEmpty()) {
            throw new ResourceNotFoundException("Document", docId);
        }

        // Find root document to calculate relative paths
        KbDocument rootDoc = docs.stream()
                .filter(d -> d.getId().equals(docId))
                .findFirst()
                .orElseThrow(() -> new ResourceNotFoundException("Document", docId));

        // For root folder/file, path is empty string (at root of zip)
        // If export root is a folder, we might want its name as root folder?
        // Usually export folder 'foo' -> zip contains 'foo/...' or just contents?
        // Let's assume zip contains the item itself at root if it's a folder, or just
        // the file.
        // Actually, improved logic:
        // If root is folder, we base everything relative to root's parent (so root
        // folder name is in zip).
        // If root is file, just file in zip.

        // Let's use simple logic: paths are relative to the *parent* of the root doc.
        // effectively root doc name is the first path segment.

        // We need to build the hierarchy map.
        // Pre-fill paths for all docs (they are consistent with ltree path ideally but
        // we might not have 'path' field mapped in entity fully reachable or readable
        // easily if it's string)
        // Since we fetched subtree, we can reconstruct paths based on parent
        // relationships.
        // The list is not guaranteed to be ordered by depth, so we sort or multi-pass.

        // Better: recursively build paths starting from root.

        // 目录导出时将 assets 目录放在导出根目录内部，确保解压后的目录完全自包含；
        // 单文档导出时保持 assets 目录在 ZIP 根级。
        String rootFolderPrefix = rootDoc.getType() == DocType.FOLDER
                ? safeEntryName(rootDoc.getName())
                : "";
        Set<String> usedEntryPaths = new HashSet<>();
        if (StringUtils.hasText(rootFolderPrefix)) {
            // 预占根目录下的 assets 路径，避免与同名子目录冲突
            usedEntryPaths.add((rootFolderPrefix + "/assets").toLowerCase(java.util.Locale.ROOT));
        }

        try (java.util.zip.ZipOutputStream zos = new java.util.zip.ZipOutputStream(outputStream)) {
            buildZipEntries(docs, rootDoc, "", rootFolderPrefix, zos, new java.util.HashMap<>(), usedEntryPaths);
        } catch (java.io.IOException e) {
            throw new BusinessException(ApiResponse.Code.SYSTEM_ERROR, "Failed to generate zip");
        }
    }

    private void buildZipEntries(List<KbDocument> allDocs, KbDocument current, String currentPath,
            String assetsRootPrefix, java.util.zip.ZipOutputStream zos,
            Map<Long, String> exportedAssetFileNames, Set<String> usedEntryPaths) throws java.io.IOException {
        String baseName = safeEntryName(current.getName());

        if (current.getType() == DocType.FILE) {
            String entryPath = uniqueEntryPath(currentPath, baseName, ".md", usedEntryPaths);
            String content = contentRepository.findByDocId(current.getId())
                    .map(KbDocumentContent::getContent)
                    .orElse("");
            content = exportManagedMarkdownImages(content, currentPath, assetsRootPrefix, zos, exportedAssetFileNames);
            zos.putNextEntry(new java.util.zip.ZipEntry(entryPath));
            zos.write(content.getBytes(java.nio.charset.StandardCharsets.UTF_8));
            zos.closeEntry();
        } else {
            // 目录条目：保持空目录可见，且同级重名目录自动去重
            String entryPath = uniqueEntryPath(currentPath, baseName, "", usedEntryPaths);
            zos.putNextEntry(new java.util.zip.ZipEntry(entryPath + "/"));
            zos.closeEntry();

            // 按目录树顺序稳定遍历子节点
            List<KbDocument> children = allDocs.stream()
                    .filter(doc -> doc.getParent() != null && doc.getParent().getId().equals(current.getId()))
                    .sorted(Comparator
                            .comparing((KbDocument d) -> d.getOrderNum() == null ? Integer.MAX_VALUE : d.getOrderNum())
                            .thenComparing(d -> d.getId() == null ? Long.MAX_VALUE : d.getId()))
                    .toList();

            for (KbDocument doc : children) {
                buildZipEntries(allDocs, doc, entryPath, assetsRootPrefix, zos, exportedAssetFileNames, usedEntryPaths);
            }
        }
    }

    private String exportManagedMarkdownImages(String content, String documentDirectory, String assetsRootPrefix,
            java.util.zip.ZipOutputStream zos, Map<Long, String> exportedAssetFileNames) throws java.io.IOException {
        if (!StringUtils.hasText(content)) {
            return content == null ? "" : content;
        }
        String rewritten = rewriteManagedImages(content, MANAGED_MARKDOWN_IMAGE, 1, 2, 3,
                documentDirectory, assetsRootPrefix, zos, exportedAssetFileNames);
        rewritten = rewriteManagedHtmlImagesToMarkdown(rewritten, documentDirectory, assetsRootPrefix,
                zos, exportedAssetFileNames);
        return rewritten;
    }

    private String rewriteManagedHtmlImagesToMarkdown(String content, String documentDirectory,
            String assetsRootPrefix, java.util.zip.ZipOutputStream zos,
            Map<Long, String> exportedAssetFileNames) throws java.io.IOException {
        Matcher matcher = MANAGED_HTML_IMAGE.matcher(content);
        StringBuffer rewritten = new StringBuffer();
        while (matcher.find()) {
            Long assetId = Long.valueOf(matcher.group(3));
            String assetFileName = ensureAssetExported(assetId, assetsRootPrefix, zos, exportedAssetFileNames);
            if (!StringUtils.hasText(assetFileName)) {
                matcher.appendReplacement(rewritten, Matcher.quoteReplacement(matcher.group(0)));
                continue;
            }
            String relativePath = relativeAssetPath(documentDirectory, assetsRootPrefix, assetFileName);
            String attrs = (matcher.group(1) == null ? "" : matcher.group(1))
                    + " "
                    + (matcher.group(4) == null ? "" : matcher.group(4));
            String alt = unescapeHtmlAttr(extractHtmlAttr(attrs, HTML_ALT_ATTR)).replace("]", "\\]");
            String title = unescapeHtmlAttr(extractHtmlAttr(attrs, HTML_TITLE_ATTR)).replace("\"", "\\\"");
            String markdownImg = StringUtils.hasText(title)
                    ? "![" + alt + "](" + relativePath + " \"" + title + "\")"
                    : "![" + alt + "](" + relativePath + ")";
            matcher.appendReplacement(rewritten, Matcher.quoteReplacement(markdownImg));
        }
        matcher.appendTail(rewritten);
        return rewritten.toString();
    }

    private static String extractHtmlAttr(String attrs, Pattern attrPattern) {
        if (!StringUtils.hasText(attrs)) {
            return "";
        }
        Matcher m = attrPattern.matcher(attrs);
        if (!m.find()) {
            return "";
        }
        return m.group(1) != null ? m.group(1) : (m.group(2) != null ? m.group(2) : "");
    }

    private static String unescapeHtmlAttr(String value) {
        if (!StringUtils.hasText(value)) {
            return "";
        }
        return value
                .replace("&quot;", "\"")
                .replace("&#39;", "'")
                .replace("&lt;", "<")
                .replace("&gt;", ">")
                .replace("&amp;", "&");
    }

    private String rewriteManagedImages(String content, Pattern pattern, int prefixGroup, int assetIdGroup,
            int suffixGroup, String documentDirectory, String assetsRootPrefix,
            java.util.zip.ZipOutputStream zos, Map<Long, String> exportedAssetFileNames) throws java.io.IOException {
        Matcher matcher = pattern.matcher(content);
        StringBuffer rewritten = new StringBuffer();
        while (matcher.find()) {
            Long assetId = Long.valueOf(matcher.group(assetIdGroup));
            String assetFileName = ensureAssetExported(assetId, assetsRootPrefix, zos, exportedAssetFileNames);
            if (!StringUtils.hasText(assetFileName)) {
                // 资产缺失或读取失败时保留原始链接，避免中断整个目录导出
                matcher.appendReplacement(rewritten, Matcher.quoteReplacement(matcher.group(0)));
                continue;
            }
            String relativePath = relativeAssetPath(documentDirectory, assetsRootPrefix, assetFileName);
            matcher.appendReplacement(rewritten, Matcher.quoteReplacement(
                    matcher.group(prefixGroup) + relativePath + matcher.group(suffixGroup)));
        }
        matcher.appendTail(rewritten);
        return rewritten.toString();
    }

    private String ensureAssetExported(Long assetId, String assetsRootPrefix,
            java.util.zip.ZipOutputStream zos, Map<Long, String> exportedAssetFileNames) throws java.io.IOException {
        if (exportedAssetFileNames.containsKey(assetId)) {
            return exportedAssetFileNames.get(assetId);
        }

        KbAsset asset;
        try {
            asset = assetService.getAssetPublic(assetId);
        } catch (RuntimeException e) {
            log.warn("导出 ZIP 时跳过不存在或不可访问的资源: assetId={}", assetId, e);
            exportedAssetFileNames.put(assetId, MISSING_ASSET_MARKER);
            return MISSING_ASSET_MARKER;
        }

        String assetFileName = assetId + "_" + safeAssetFileName(asset.getFileName());
        String zipAssetPath = StringUtils.hasText(assetsRootPrefix)
                ? assetsRootPrefix + "/assets/" + assetFileName
                : "assets/" + assetFileName;

        byte[] assetBytes;
        try (java.io.InputStream input = assetService.getAssetContentPublic(assetId)) {
            assetBytes = input.readAllBytes();
        } catch (RuntimeException | java.io.IOException e) {
            log.warn("导出 ZIP 时读取资源内容失败，跳过该资源: assetId={}", assetId, e);
            exportedAssetFileNames.put(assetId, MISSING_ASSET_MARKER);
            return MISSING_ASSET_MARKER;
        }

        zos.putNextEntry(new java.util.zip.ZipEntry(zipAssetPath));
        zos.write(assetBytes);
        zos.closeEntry();
        exportedAssetFileNames.put(assetId, assetFileName);
        return assetFileName;
    }

    private static String relativeAssetPath(String documentDirectory, String assetsRootPrefix, String assetFileName) {
        String relativeDir = documentDirectory == null ? "" : documentDirectory;
        if (StringUtils.hasText(assetsRootPrefix)) {
            if (relativeDir.equals(assetsRootPrefix)) {
                relativeDir = "";
            } else if (relativeDir.startsWith(assetsRootPrefix + "/")) {
                relativeDir = relativeDir.substring(assetsRootPrefix.length() + 1);
            }
        }
        if (!StringUtils.hasText(relativeDir)) {
            return "assets/" + assetFileName;
        }
        int depth = relativeDir.split("/").length;
        return "../".repeat(depth) + "assets/" + assetFileName;
    }

    private static String safeEntryName(String rawName) {
        String cleaned = rawName == null ? "" : rawName.trim().replaceAll("[\\\\/:*?\"<>|]", "_");
        if (!StringUtils.hasText(cleaned) || ".".equals(cleaned) || "..".equals(cleaned)) {
            return "untitled";
        }
        return cleaned;
    }

    private static String uniqueEntryPath(String parentPath, String baseName, String extension,
            Set<String> usedEntryPaths) {
        String prefix = StringUtils.hasText(parentPath) ? parentPath + "/" : "";
        String candidate = prefix + baseName + extension;
        int suffix = 2;
        while (!usedEntryPaths.add(candidate.toLowerCase(java.util.Locale.ROOT))) {
            candidate = prefix + baseName + " (" + suffix + ")" + extension;
            suffix++;
        }
        return candidate;
    }

    private static String safeAssetFileName(String fileName) {
        String safeName = StringUtils.hasText(fileName) ? fileName.trim() : "asset";
        safeName = safeName.replaceAll("[\\\\/:*?\"<>|\\s()#?%]", "_");
        if (!StringUtils.hasText(safeName) || ".".equals(safeName) || "..".equals(safeName)) {
            return "asset";
        }
        return safeName;
    }
}
