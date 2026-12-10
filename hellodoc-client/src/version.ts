// 本文件由 scripts/release.js 自动生成，请勿手动修改
export const APP_VERSION = '3.9.0';
export const BUILD_TIME = '2026/12/10 13:50:56';
export const GIT_COMMIT = '02739be';
export const RELEASE_NOTES: string[] = [
  "feat: 有序列表按 Tab 缩进生成的下一级列表默认转为无序列表，并支持单次撤销；已指定多级编号格式的有序列表保持嵌套有序",
  "feat: 重构可视化编辑器工具栏布局与下拉交互，新增文字颜色、多色荧光高亮、清除格式、上下标收纳、统一「+ 插入」菜单及「导入/导出」合并下拉",
  "feat: 新增标准 GFM Callout 提示块（信息/技巧/重要/警告）、<details> 折叠块、Mermaid 图表与 KaTeX 公式快捷插入，并支持链接弹窗一键移除链接"
];

export default {
  version: APP_VERSION,
  buildTime: BUILD_TIME,
  gitCommit: GIT_COMMIT,
  releaseNotes: RELEASE_NOTES,
};
