const width = 720
const margin = 38
const contentWidth = width - margin * 2
const segmenter = new Intl.Segmenter('zh-CN', { granularity: 'word' })

function wrap(context, text) {
  const lines = []
  for (const paragraph of text.split(/\r?\n/)) {
    let line = ''
    for (const { segment } of segmenter.segment(paragraph)) {
      if (context.measureText(line + segment).width <= contentWidth) {
        line += segment
        continue
      }
      if (line.trim()) lines.push(line.trimEnd())
      line = segment.trimStart()
      if (context.measureText(line).width <= contentWidth) continue
      const characters = [...line]
      line = ''
      for (const character of characters) {
        if (context.measureText(line + character).width > contentWidth) {
          lines.push(line)
          line = ''
        }
        line += character
      }
    }
    lines.push(line.trimEnd())
  }
  return lines
}

export async function feedbackPng(report, comment) {
  const canvas = document.createElement('canvas')
  const context = canvas.getContext('2d')
  if (!context) throw new Error('当前浏览器无法生成反馈图片。')
  const theme = getComputedStyle(document.documentElement)
  const color = (name) => theme.getPropertyValue(name).trim()
  const styles = {
    title: [30, 750, color('--green-hover')],
    section: [21, 700, color('--ink')],
    heading: [17, 700, color('--ink')],
    body: [16, 400, color('--ink')],
    muted: [15, 400, color('--muted')],
  }
  const lines = []
  let y = margin

  function add(text, kind, gap = 0) {
    const [size, weight, fill] = styles[kind]
    const font = `${weight} ${size}px ${theme.fontFamily}`
    context.font = font
    y += gap
    for (const line of wrap(context, text)) {
      lines.push({ line, font, fill, y })
      y += Math.ceil(size * 1.55)
    }
  }

  const summary = (stats) => stats.map(([label, count, unit]) => `${label} ${count} ${unit}`).join('   ·   ')
  add(report.title, 'title')
  add(report.profile, 'heading', 4)
  add(report.period, 'muted')
  add(summary(report.stats), 'heading', 14)
  if (report.progress) {
    add(report.progressTitle, 'section', 24)
    add(summary(report.progress), 'body')
  } else {
    add('逐次复习', 'section', 24)
    if (!report.details.length) add('这个日期范围内没有已完成的抗遗忘复习。', 'muted')
    for (const detail of report.details) {
      add(detail.title, 'heading', 10)
      add(detail.context, 'muted')
      add(detail.stats, 'body')
      if (detail.words.length) add('遗忘的单词', 'heading', 4)
      for (const { word, meaning } of detail.words) add(`${word}    ${meaning}`, 'body')
    }

    add('需加强发音的单词', 'section', 24)
    if (!report.pronunciation.length) add('这个日期范围内没有标记发音待加强的单词。', 'muted')
    for (const { title, words } of report.pronunciation) {
      add(title, 'heading', 8)
      for (const { word, meaning } of words) add(`${word}    ${meaning}`, 'body')
    }
  }
  if (comment) {
    add('老师点评', 'section', 24)
    add(comment, 'body')
  }

  const height = y + margin
  // Keep the image within common browser canvas limits while preserving legibility.
  const scale = Math.min(2, 16384 / height, Math.sqrt(16_000_000 / (height * width)))
  if (scale < 1) throw new Error('反馈内容太长，无法复制为一张图片。请缩小日期范围。')
  canvas.width = Math.floor(width * scale)
  canvas.height = Math.floor(height * scale)
  context.scale(scale, scale)
  context.fillStyle = color('--surface')
  context.fillRect(0, 0, width, height)
  context.fillStyle = color('--green')
  context.fillRect(0, 0, width, 6)
  context.textBaseline = 'top'
  for (const { line, font, fill, y } of lines) {
    context.font = font
    context.fillStyle = fill
    context.fillText(line, margin, y)
  }
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob)
      else reject(new Error('反馈图片生成失败，请重试。'))
    }, 'image/png')
  })
}
