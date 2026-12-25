// 本文件由 scripts/release.js 自动生成，请勿手动修改
export const APP_VERSION = '3.9.3';
export const BUILD_TIME = '2026/12/25 16:14:11';
export const GIT_COMMIT = 'ffda983';
export const RELEASE_NOTES: string[] = [
  "feat: 目录右键菜单新增文档信息/目录信息查看弹窗，支持查看创建人、创建时间、最后修改人、最后修改时间、版本、字数、浏览次数及一键复制文档 ID（支持中英文国际化）",
  "style: 优化 Geist 主题编辑体验，柔和目录选中态与侧栏图标降噪，统一工具栏颜色图标，精简顶栏次要按钮并移除冗余 AI 悬浮球，调优正文排版层级与纸张质感，精简页面宽度版式选项文案",
  "fix: 修复 Geist 主题任务清单复选框与文字错位，以及表格聚焦编辑时单元格内容左右跳动问题",
  "docs: 优化英文 README 首屏结构与 MCP 核心卖点"
];

export default {
  version: APP_VERSION,
  buildTime: BUILD_TIME,
  gitCommit: GIT_COMMIT,
  releaseNotes: RELEASE_NOTES,
};
