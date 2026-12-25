# 阶段 1：使用支持 amd64/arm64 双架构的 Corretto Alpine JDK 构建后端 JAR
FROM amazoncorretto:17-alpine AS build
WORKDIR /app

# 复制 Gradle 构建脚本与依赖声明
COPY gradlew .
COPY gradle gradle
COPY build.gradle .
COPY settings.gradle .

RUN chmod +x gradlew
RUN ./gradlew dependencies --no-daemon

# 复制源码并打包，随后按 Spring Boot 分层解包
COPY src src
RUN ./gradlew bootJar --no-daemon -x test && \
    cp /app/build/libs/hellodoc.jar /app/app.jar && \
    java -Djarmode=tools -jar /app/app.jar extract --layers --destination /extracted

# 使用 jlink 裁剪最小可用 JRE
RUN apk add --no-cache binutils && jlink \
    --add-modules java.base,java.compiler,java.desktop,java.instrument,java.logging,java.management,java.naming,java.net.http,java.prefs,java.rmi,java.scripting,java.security.jgss,java.sql,java.sql.rowset,java.xml,jdk.crypto.ec,jdk.jfr,jdk.unsupported,jdk.zipfs \
    --strip-debug \
    --no-man-pages \
    --no-header-files \
    --compress=2 \
    --output /custom-jre

# 阶段 2：轻量 Alpine 运行时镜像（按依赖与业务分层）
FROM alpine:3.20
WORKDIR /app

# 安装时区数据与健康检查工具 curl
RUN apk add --no-cache tzdata curl && mkdir -p /app/data /app/logs

COPY --from=build /custom-jre /opt/jre
COPY --from=build /extracted/dependencies/ ./
COPY --from=build /extracted/spring-boot-loader/ ./
COPY --from=build /extracted/snapshot-dependencies/ ./
COPY --from=build /extracted/application/ ./

EXPOSE 8080

ENV TZ=Asia/Shanghai \
    JAVA_HOME=/opt/jre \
    PATH="/opt/jre/bin:$PATH" \
    SPRING_PROFILES_ACTIVE=prod \
    JAVA_OPTS="-Xms64m -Xmx256m -XX:+UseSerialGC -XX:MinHeapFreeRatio=10 -XX:MaxHeapFreeRatio=20 -Xss256k -XX:MaxMetaspaceSize=160m -Djava.net.preferIPv4Stack=true"

# 使用 exec 确保 java 作为 PID 1 接收 SIGTERM 实现优雅停机
ENTRYPOINT ["sh", "-c", "exec java $JAVA_OPTS -jar app.jar"]