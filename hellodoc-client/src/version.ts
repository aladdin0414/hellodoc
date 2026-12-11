// 本文件由 scripts/release.js 自动生成，请勿手动修改
export const APP_VERSION = '3.9.1';
export const BUILD_TIME = '2026/12/11 10:58:17';
export const GIT_COMMIT = '6ab8202';
export const RELEASE_NOTES: string[] = [
  "fix: 修复目录导出 ZIP 时因子树查询依赖 path 导致子目录与文档缺失为空的问题",
  "feat: 目录右键菜单新增导出 ZIP 功能并完善本地图片资源打包与相对路径替换"
];

export default {
  version: APP_VERSION,
  buildTime: BUILD_TIME,
  gitCommit: GIT_COMMIT,
  releaseNotes: RELEASE_NOTES,
};
