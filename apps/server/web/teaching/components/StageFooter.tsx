import type { ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'

type Primary = { label: string; onClick: () => void; disabled?: boolean }

type Props = {
  info?: ReactNode
  /** 右侧的圆形小工具（播放、乱序、剪刀、翻页） */
  tools?: ReactNode
  secondary?: ReactNode
  primary?: Primary
}

/** 面板底部：居中的统计 + 按钮，工具钮靠右。 */
export function StageFooter({ info, tools, secondary, primary }: Props) {
  return (
    <footer className="stage-footer">
      {info && <div className="stage-footer-info">{info}</div>}
      {secondary}
      {primary && (
        <button type="button" className="btn-pill btn-green" disabled={primary.disabled} onClick={primary.onClick}>
          {primary.label}
        </button>
      )}
      {tools && <div className="stage-footer-tools">{tools}</div>}
    </footer>
  )
}

type ToolProps = { icon: LucideIcon; label: string; onClick: () => void; disabled?: boolean }

export function ToolButton({ icon: Icon, label, onClick, disabled }: ToolProps) {
  return (
    <button type="button" className="tool-btn" title={label} aria-label={label} disabled={disabled} onClick={onClick}>
      <Icon className="ico" strokeWidth={2.2} />
    </button>
  )
}

/** 底栏中间的宽胶囊工具钮（乱序、播放、剪刀），识记 / 复习 / 听音使用。 */
export function ToolPill({ icon: Icon, label, onClick, disabled }: ToolProps) {
  return (
    <button type="button" className="tool-pill" title={label} aria-label={label} disabled={disabled} onClick={onClick}>
      <Icon className="ico" strokeWidth={2.2} />
    </button>
  )
}
