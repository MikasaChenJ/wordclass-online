/** 点的是不是"空白处"：不在词行、按钮、输入框、底栏、弹窗里。用来取消词行的高亮。 */
export function isBlankClick(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false
  return target.closest('.row, button, a, input, select, textarea, label, .stage-footer, .dialog, .dialog-backdrop, .note-sheet') === null
}
