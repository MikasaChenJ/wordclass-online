/** 撤销快捷键的写法：Mac 是 ⌘Z，Windows 是 Ctrl+Z。 */
export function undoShortcutLabel(platform: string): string {
  return /mac|iphone|ipad/i.test(platform) ? '⌘Z' : 'Ctrl+Z'
}

export const undoShortcut = undoShortcutLabel(typeof navigator === 'undefined' ? '' : navigator.platform || navigator.userAgent)
