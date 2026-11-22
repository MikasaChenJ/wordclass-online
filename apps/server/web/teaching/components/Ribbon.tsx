export type RibbonTone = 'green' | 'light' | 'amber'

/** 面板顶部的梯形丝带标题（上课页和学生名单页共用）。 */
export function Ribbon({ label, tone }: { label: string; tone: RibbonTone }) {
  return (
    <div className={`ribbon rb-${tone}`}>
      <svg className="ribbon-bg" viewBox="0 0 384 80" preserveAspectRatio="none" overflow="visible" aria-hidden="true">
        <defs>
          <linearGradient id="ribbon-fill" x1="0" y1="0" x2="0" y2="1">
            <stop className="stop-a" offset="0" />
            <stop className="stop-b" offset="1" />
          </linearGradient>
        </defs>
        <path className="ribbon-ear" d="M10 6L-10 6L-2 30L22 30Z" />
        <path className="ribbon-ear" d="M374 6L394 6L386 30L362 30Z" />
        <path fill="url(#ribbon-fill)" d="M0 8Q0 0 8 0H376Q384 0 384 8L368 66Q364 80 350 80H34Q20 80 16 66Z" />
      </svg>
      <h1>{label}</h1>
    </div>
  )
}
