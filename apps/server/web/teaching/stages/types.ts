import type { LessonAction, LessonState } from '../../../src/lesson-engine/reducer'

export type StageProps = {
  state: LessonState
  dispatch: (action: LessonAction) => void
  /** 剪刀：跳到下一环节前先确认 */
  onCut: () => void
}
