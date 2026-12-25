// 本文件由 scripts/release.js 自动生成，请勿手动修改
export const APP_VERSION = '3.9.4';
export const BUILD_TIME = '2026/12/25 16:53:35';
export const GIT_COMMIT = '4c96753';
export const RELEASE_NOTES: string[] = [
  "perf: 清理后端未使用的 Redis、Flexmark、Jsoup 与 AWS S3 异步 Netty 依赖，并将 Docker 镜像改造为 Alpine 3.20 + jlink 精简 JRE 与 Spring Boot 分层打包，同时调优默认 JVM 内存、GC 与 Tomcat/HikariCP 线程连接池配置"
];

export default {
  version: APP_VERSION,
  buildTime: BUILD_TIME,
  gitCommit: GIT_COMMIT,
  releaseNotes: RELEASE_NOTES,
};
