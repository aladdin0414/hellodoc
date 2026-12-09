package com.nopkg.hellodoc.services;

import com.nopkg.hellodoc.entities.KbDocument;
import com.nopkg.hellodoc.entities.KbDocumentContent;
import com.nopkg.hellodoc.entities.KbDocumentRevision;
import com.nopkg.hellodoc.entities.KbKnowledgeBase;
import com.nopkg.hellodoc.entities.KbAsset;
import com.nopkg.hellodoc.enums.DocType;
import com.nopkg.hellodoc.repositories.KbDocumentContentRepository;
import com.nopkg.hellodoc.repositories.KbDocumentRepository;
import com.nopkg.hellodoc.repositories.KbDocRelationRepository;
import com.nopkg.hellodoc.services.impl.DocumentServiceImpl;
import com.nopkg.hellodoc.web.dto.kb.DocCreateDTO;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.MockitoAnnotations;
import org.springframework.context.ApplicationEventPublisher;

import java.util.List;
import java.util.Optional;
import java.util.ArrayList;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.atomic.AtomicLong;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

public class DocumentServiceTest {

    @Mock
    private jakarta.persistence.EntityManager entityManager;
    @Mock
    private KbDocumentRepository documentRepository;
    @Mock
    private KbDocumentContentRepository contentRepository;
    @Mock
    private KbService kbService;
    @Mock
    private PermissionChecker permissionChecker;
    @Mock
    private RevisionService revisionService;
    @Mock
    private SearchService searchService;
    @Mock
    private ApplicationEventPublisher eventPublisher;
    @Mock
    private KbDocRelationRepository docRelationRepository;
    @Mock
    private AssetService assetService;
    @Mock
    private com.nopkg.hellodoc.mcp.DirectoryRevision directoryRevision;

    @InjectMocks
    private DocumentServiceImpl documentService;

    @BeforeEach
    public void setup() {
        MockitoAnnotations.openMocks(this);
    }

    @Test
    public void testCreateDocument() {
        Long userId = 1L;
        Long kbId = 1L;
        DocCreateDTO dto = new DocCreateDTO();
        dto.setName("Test Doc");
        dto.setType(DocType.FILE);
        dto.setContent("Hello world");

        KbKnowledgeBase kb = new KbKnowledgeBase();
        kb.setId(kbId);

        when(kbService.getKnowledgeBase(kbId)).thenReturn(kb);
        when(contentRepository.findById(any(Long.class))).thenReturn(Optional.empty());
        when(documentRepository.findByKbIdAndParentIdAndDeletedAtIsNull(kbId, null)).thenReturn(List.of());
        KbDocumentRevision mockRevision = new KbDocumentRevision();
        mockRevision.setVersion(1);
        when(revisionService.autoSave(any(), any(), any())).thenReturn(mockRevision);
        when(documentRepository.save(any(KbDocument.class))).thenAnswer(i -> {
            KbDocument d = i.getArgument(0);
            d.setId(100L);
            return d;
        });

        KbDocument doc = documentService.create(userId, kbId, dto);

        assertNotNull(doc);
        assertEquals("Test Doc", doc.getName());
        assertEquals(DocType.FILE, doc.getType());
        verify(contentRepository, times(1)).save(any());
        verify(documentRepository, times(2)).save(any(KbDocument.class));
        verify(eventPublisher, times(1)).publishEvent(any(Object.class));
    }

    @Test
    public void testMoveRejectsCrossKnowledgeBaseDestination() {
        KbKnowledgeBase source = new KbKnowledgeBase(); source.setId(1L);
        KbKnowledgeBase target = new KbKnowledgeBase(); target.setId(2L);
        KbDocument doc = new KbDocument(); doc.setId(100L); doc.setKb(source);
        KbDocument folder = new KbDocument(); folder.setId(200L); folder.setKb(target); folder.setType(DocType.FOLDER);
        when(directoryRevision.lock(1L)).thenReturn(source);
        when(documentRepository.findByIdAndDeletedAtIsNull(100L)).thenReturn(Optional.of(doc));
        when(documentRepository.findByIdAndDeletedAtIsNull(200L)).thenReturn(Optional.of(folder));
        assertThrows(RuntimeException.class, () -> documentService.move(1L, 100L, 200L));
        verify(documentRepository, never()).save(any(KbDocument.class));
    }

    @Test
    public void testMoveDocument() {
        Long userId = 1L;
        Long docId = 100L;
        Long newParentId = 200L;

        KbKnowledgeBase kb = new KbKnowledgeBase();
        kb.setId(1L);

        KbDocument doc = new KbDocument();
        doc.setId(docId);
        doc.setKb(kb);

        KbDocument newParent = new KbDocument();
        newParent.setId(newParentId);
        newParent.setKb(kb);
        newParent.setType(DocType.FOLDER);
        newParent.setPath("200");

        when(documentRepository.findByIdAndDeletedAtIsNull(docId)).thenReturn(Optional.of(doc));
        when(documentRepository.findByIdAndDeletedAtIsNull(newParentId)).thenReturn(Optional.of(newParent));
        when(directoryRevision.lock(1L)).thenReturn(kb);

        documentService.move(userId, docId, newParentId);

        assertEquals(newParent, doc.getParent());
        verify(documentRepository, times(1)).save(doc);
        verify(directoryRevision).lock(1L);
        verify(directoryRevision).bump(kb);
    }

    @Test
    public void testDuplicateFolderRecursivelyCopiesChildren() {
        Long userId = 1L;
        Long kbId = 1L;
        Long rootId = 10L;
        Long subFolderId = 11L;
        Long fileAId = 12L;
        Long nestedFileId = 13L;

        KbKnowledgeBase kb = new KbKnowledgeBase();
        kb.setId(kbId);

        KbDocument root = new KbDocument();
        root.setId(rootId);
        root.setKb(kb);
        root.setName("Root");
        root.setType(DocType.FOLDER);
        root.setParent(null);
        root.setOrderNum(10000);
        root.setIsOpen(true);

        KbDocument subFolder = new KbDocument();
        subFolder.setId(subFolderId);
        subFolder.setKb(kb);
        subFolder.setName("SubFolder");
        subFolder.setType(DocType.FOLDER);
        subFolder.setParent(root);
        subFolder.setOrderNum(10000);
        subFolder.setIsOpen(true);

        KbDocument fileA = new KbDocument();
        fileA.setId(fileAId);
        fileA.setKb(kb);
        fileA.setName("FileA");
        fileA.setType(DocType.FILE);
        fileA.setParent(root);
        fileA.setOrderNum(20000);
        fileA.setIsOpen(true);

        KbDocument nestedFile = new KbDocument();
        nestedFile.setId(nestedFileId);
        nestedFile.setKb(kb);
        nestedFile.setName("NestedFile");
        nestedFile.setType(DocType.FILE);
        nestedFile.setParent(subFolder);
        nestedFile.setOrderNum(10000);
        nestedFile.setIsOpen(true);

        KbDocumentContent fileAContent = new KbDocumentContent();
        fileAContent.setDocId(fileAId);
        fileAContent.setContent("content-a");
        KbDocumentContent nestedFileContent = new KbDocumentContent();
        nestedFileContent.setDocId(nestedFileId);
        nestedFileContent.setContent("content-nested");

        when(kbService.getKnowledgeBase(kbId)).thenReturn(kb);
        when(documentRepository.findByIdAndDeletedAtIsNull(rootId)).thenReturn(Optional.of(root));
        when(documentRepository.findByIdAndDeletedAtIsNull(fileAId)).thenReturn(Optional.of(fileA));
        when(documentRepository.findByIdAndDeletedAtIsNull(nestedFileId)).thenReturn(Optional.of(nestedFile));
        when(documentRepository.findMaxOrderNumByKbIdAndParentIsNull(kbId)).thenReturn(30000);
        when(documentRepository.findByKbIdAndParentIdAndDeletedAtIsNull(kbId, rootId))
                .thenReturn(new ArrayList<>(List.of(fileA, subFolder)));
        when(documentRepository.findByKbIdAndParentIdAndDeletedAtIsNull(kbId, subFolderId))
                .thenReturn(new ArrayList<>(List.of(nestedFile)));
        when(contentRepository.findById(any(Long.class))).thenReturn(Optional.empty());
        when(contentRepository.findById(fileAId)).thenReturn(Optional.of(fileAContent));
        when(contentRepository.findById(nestedFileId)).thenReturn(Optional.of(nestedFileContent));

        AtomicLong idGen = new AtomicLong(1000L);
        when(documentRepository.save(any(KbDocument.class))).thenAnswer(invocation -> {
            KbDocument d = invocation.getArgument(0);
            if (d.getId() == null) {
                d.setId(idGen.incrementAndGet());
            }
            return d;
        });

        KbDocument duplicatedRoot;
        try (var messages = mockStatic(com.nopkg.hellodoc.utils.MessageUtils.class)) {
            messages.when(() -> com.nopkg.hellodoc.utils.MessageUtils.get("doc.copy_suffix", "Copy"))
                    .thenReturn("副本");
            duplicatedRoot = documentService.duplicate(userId, kbId, rootId);
        }

        assertNotNull(duplicatedRoot);
        assertEquals("Root (副本)", duplicatedRoot.getName());
        assertEquals(DocType.FOLDER, duplicatedRoot.getType());
        assertEquals(30001, duplicatedRoot.getOrderNum());

        verify(documentRepository, times(4)).save(any(KbDocument.class));
        verify(contentRepository, times(2)).save(any(KbDocumentContent.class));
        verify(searchService, times(4)).updateIndex(any(Long.class));
    }

    @Test
    public void testExportIncludesManagedMarkdownImage() throws Exception {
        Long userId = 1L;
        Long kbId = 2L;
        Long docId = 3L;
        KbKnowledgeBase kb = new KbKnowledgeBase();
        kb.setId(kbId);
        KbDocument doc = new KbDocument();
        doc.setId(docId);
        doc.setKb(kb);
        doc.setName("Guide");
        doc.setType(DocType.FILE);

        KbDocumentContent content = new KbDocumentContent();
        content.setDocId(docId);
        content.setContent("![diagram](/api/assets/42/raw)");
        when(documentRepository.findSubtree(kbId, docId)).thenReturn(List.of(doc));
        when(contentRepository.findByDocId(docId)).thenReturn(Optional.of(content));
        KbAsset asset = new KbAsset();
        asset.setFileName("diagram.png");
        when(assetService.getAssetPublic(42L)).thenReturn(asset);
        when(assetService.getAssetContentPublic(42L))
                .thenReturn(new ByteArrayInputStream("image-bytes".getBytes(StandardCharsets.UTF_8)));

        ByteArrayOutputStream output = new ByteArrayOutputStream();
        documentService.exportToZip(userId, kbId, docId, output);

        java.util.Map<String, byte[]> entries = new java.util.HashMap<>();
        try (ZipInputStream zip = new ZipInputStream(new ByteArrayInputStream(output.toByteArray()))) {
            ZipEntry entry;
            while ((entry = zip.getNextEntry()) != null) {
                entries.put(entry.getName(), zip.readAllBytes());
            }
        }
        assertArrayEquals("image-bytes".getBytes(StandardCharsets.UTF_8), entries.get("assets/42_diagram.png"));
        assertEquals("![diagram](assets/42_diagram.png)",
                new String(entries.get("Guide.md"), StandardCharsets.UTF_8));
    }

    @Test
    public void testCreatePlacesNewItemAfterLastFolderAndBeforeFirstFile() {
        Long userId = 1L;
        Long kbId = 2L;
        KbKnowledgeBase kb = new KbKnowledgeBase();
        kb.setId(kbId);

        KbDocument folder = new KbDocument();
        folder.setId(10L);
        folder.setType(DocType.FOLDER);
        folder.setOrderNum(10000);

        KbDocument file = new KbDocument();
        file.setId(11L);
        file.setType(DocType.FILE);
        file.setOrderNum(20000);

        when(kbService.getKnowledgeBase(kbId)).thenReturn(kb);
        when(documentRepository.findByKbIdAndParentIsNullAndDeletedAtIsNull(kbId))
                .thenReturn(List.of(file, folder));
        when(documentRepository.save(any(KbDocument.class))).thenAnswer(i -> {
            KbDocument d = i.getArgument(0);
            d.setId(99L);
            return d;
        });

        DocCreateDTO dto = new DocCreateDTO();
        dto.setName("New Doc");
        dto.setType(DocType.FILE);

        KbDocument created = documentService.create(userId, kbId, dto);
        assertEquals(15000, created.getOrderNum());
    }

    @Test
    public void testCreateRebalancesWhenGapBetweenFolderAndFileIsInsufficient() {
        Long userId = 1L;
        Long kbId = 2L;
        KbKnowledgeBase kb = new KbKnowledgeBase();
        kb.setId(kbId);

        KbDocument folder = new KbDocument();
        folder.setId(10L);
        folder.setType(DocType.FOLDER);
        folder.setOrderNum(100);

        KbDocument file = new KbDocument();
        file.setId(11L);
        file.setType(DocType.FILE);
        file.setOrderNum(101);

        when(kbService.getKnowledgeBase(kbId)).thenReturn(kb);
        when(documentRepository.findByKbIdAndParentIsNullAndDeletedAtIsNull(kbId))
                .thenReturn(List.of(file, folder));
        when(documentRepository.save(any(KbDocument.class))).thenAnswer(i -> {
            KbDocument d = i.getArgument(0);
            d.setId(99L);
            return d;
        });

        DocCreateDTO dto = new DocCreateDTO();
        dto.setName("New Folder");
        dto.setType(DocType.FOLDER);

        KbDocument created = documentService.create(userId, kbId, dto);
        assertEquals(15000, created.getOrderNum());
        assertEquals(10000, folder.getOrderNum());
        assertEquals(20000, file.getOrderNum());
        verify(documentRepository, times(1)).saveAll(any());
    }
}
