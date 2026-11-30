package com.nopkg.hellodoc.mcp;

import java.time.OffsetDateTime;

/**
 * MCP 文档更新事件，用于在数据库事务提交后通知在线编辑器客户端。
 */
public record McpDocumentUpdatedEvent(Long docId, Integer version, String source, OffsetDateTime updatedAt) {
}
