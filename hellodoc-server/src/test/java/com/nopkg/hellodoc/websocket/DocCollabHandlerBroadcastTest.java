package com.nopkg.hellodoc.websocket;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.nopkg.hellodoc.entities.DocSession;
import com.nopkg.hellodoc.enums.DocRole;
import com.nopkg.hellodoc.services.PermissionChecker;
import com.nopkg.hellodoc.services.DocLockService;
import com.nopkg.hellodoc.services.DocSessionService;
import org.junit.jupiter.api.Test;
import org.springframework.web.socket.TextMessage;
import org.springframework.web.socket.WebSocketSession;

import java.net.URI;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class DocCollabHandlerBroadcastTest {

    private final ObjectMapper objectMapper = new ObjectMapper();

    @Test
    void broadcastDocUpdatedSendsOnlyToTargetDocumentSessions() throws Exception {
        DocSessionService sessionService = mock(DocSessionService.class);
        DocLockService lockService = mock(DocLockService.class);
        PermissionChecker permissionChecker = mock(PermissionChecker.class);
        when(sessionService.joinSession(any(), any(), any())).thenReturn(new DocSession());

        DocCollabHandler handler = new DocCollabHandler(sessionService, lockService, permissionChecker, objectMapper);

        List<String> doc1Messages = new ArrayList<>();
        List<String> doc2Messages = new ArrayList<>();

        WebSocketSession sessionDoc1 = mockSession(101L, "s-1", 1L, "alice", doc1Messages);
        WebSocketSession sessionDoc2 = mockSession(202L, "s-2", 2L, "bob", doc2Messages);

        handler.afterConnectionEstablished(sessionDoc1);
        handler.afterConnectionEstablished(sessionDoc2);

        doc1Messages.clear();
        doc2Messages.clear();

        OffsetDateTime updatedAt = OffsetDateTime.parse("2026-11-30T15:30:00Z");
        handler.broadcastDocUpdated(101L, 13, "mcp", updatedAt);

        assertEquals(1, doc1Messages.size());
        assertTrue(doc2Messages.isEmpty());

        JsonNode node = objectMapper.readTree(doc1Messages.get(0));
        assertEquals("doc_updated", node.get("type").asText());
        assertEquals(101L, node.get("data").get("docId").asLong());
        assertEquals(13, node.get("data").get("version").asInt());
        assertEquals("mcp", node.get("data").get("source").asText());
        assertEquals("2026-11-30T15:30:00Z", node.get("data").get("updatedAt").asText());
        // 确认权限检查在连接建立时被调用
        org.mockito.Mockito.verify(permissionChecker).checkDocRole(1L, 101L, DocRole.VIEWER);
    }

    private WebSocketSession mockSession(Long docId, String sessionId, Long userId, String username, List<String> sent) throws Exception {
        WebSocketSession session = mock(WebSocketSession.class);
        Map<String, Object> attrs = new HashMap<>();
        attrs.put("userId", userId);
        attrs.put("sessionId", sessionId);
        attrs.put("username", username);
        when(session.getId()).thenReturn(sessionId);
        when(session.getAttributes()).thenReturn(attrs);
        when(session.getUri()).thenReturn(new URI("ws://localhost:8080/ws/collab/" + docId));
        when(session.isOpen()).thenReturn(true);
        doAnswer(inv -> {
            TextMessage msg = inv.getArgument(0);
            sent.add(msg.getPayload());
            return null;
        }).when(session).sendMessage(any(TextMessage.class));
        return session;
    }
}
