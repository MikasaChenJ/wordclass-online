export type Word = {
  id: string
  word: string
  phonetic: string
  pos: string
  meaning: string
  /** 第一次出现的单元 */
  unit: string
  /** 这个词条出现过的所有单元（导入时同词同词性同意思的重复行会合并成一条） */
  units?: string[]
}

export type Stage =
  | 'pretest'
  | 'training'
  | 'group-review'
  | 'listening'
  | 'eliminate'
  | 'segment-mix'
  | 'all-mix'
  | 'posttest'
  | 'done'

export const STAGE_LABEL: Record<Stage, string> = {
  pretest: '学前检测',
  training: '单词识记',
  'group-review': '本组复习',
  listening: '听音识词',
  eliminate: '快乐消词',
  'segment-mix': '混组检查',
  'all-mix': '全部混组',
  posttest: '学后检测',
  done: '本课小结',
}
