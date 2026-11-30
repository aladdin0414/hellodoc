package com.nopkg.hellodoc.websocket;

import com.nopkg.hellodoc.mcp.McpDocumentUpdatedEvent;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Component;
import org.springframework.transaction.event.TransactionPhase;
import org.springframework.transaction.event.TransactionalEventListener;

/**
 * 监听 MCP 文档更新事件，并在数据库事务提交后向在线 WebSocket 会话广播变更通知。
 */
@Component
@RequiredArgsConstructor
public class DocUpdateBroadcastListener {

    private final DocCollabHandler docCollabHandler;

    @TransactionalEventListener(phase = TransactionPhase.AFTER_COMMIT)
    public void onMcpDocumentUpdated(McpDocumentUpdatedEvent event) {
        if (event == null || event.docId() == null) {
            return;
        }
        docCollabHandler.broadcastDocUpdated(
                event.docId(),
                event.version(),
                event.source(),
                event.updatedAt()
        );
    }
}
