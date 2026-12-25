# 阶段 1：使用支持 amd64/arm64 双架构的 Corretto Alpine JDK + jlink 裁剪最小可用 JRE 并分层解包 JAR
FROM amazoncorretto:17-alpine AS jre-builder

RUN apk add --no-cache binutils && jlink \
    --add-modules java.base,java.compiler,java.desktop,java.instrument,java.logging,java.management,java.naming,java.net.http,java.prefs,java.rmi,java.scripting,java.security.jgss,java.sql,java.sql.rowset,java.xml,jdk.crypto.ec,jdk.jfr,jdk.unsupported,jdk.zipfs \
    --strip-debug \
    --no-man-pages \
    --no-header-files \
    --compress=2 \
    --output /custom-jre

WORKDIR /extract
ARG JAR_FILE=hellodoc.jar
COPY ${JAR_FILE} app.jar
RUN java -Djarmode=tools -jar app.jar extract --layers --destination /extracted

# 阶段 2：轻量 Alpine 运行时镜像（按依赖与业务分层，降低版本升级拉取体积）
FROM alpine:3.20

# 安装时区数据以保证 TZ=Asia/Shanghai 生效
RUN apk add --no-cache tzdata && mkdir -p /app/data /app/logs

WORKDIR /app

ENV TZ=Asia/Shanghai \
    JAVA_HOME=/opt/jre \
    PATH="/opt/jre/bin:$PATH" \
    SERVER_SERVLET_CONTEXT_PATH=/ \
    JAVA_OPTS="-Xms64m -Xmx256m -XX:+UseSerialGC -XX:MinHeapFreeRatio=10 -XX:MaxHeapFreeRatio=20 -Xss256k -XX:MaxMetaspaceSize=160m"

COPY --from=jre-builder /custom-jre /opt/jre
COPY --from=jre-builder /extracted/dependencies/ ./
COPY --from=jre-builder /extracted/spring-boot-loader/ ./
COPY --from=jre-builder /extracted/snapshot-dependencies/ ./
COPY --from=jre-builder /extracted/application/ ./

EXPOSE 8080

# 使用 exec 确保 java 作为 PID 1 接收 SIGTERM 实现优雅停机
ENTRYPOINT ["sh", "-c", "exec java $JAVA_OPTS -Djava.security.egd=file:/dev/./urandom -Dspring.profiles.active=prod -jar app.jar"]
