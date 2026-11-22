let context: AudioContext | undefined

export function stopVoice() {
  window.speechSynthesis?.cancel()
}

export function playVoice(word: string) {
  const synthesis = window.speechSynthesis
  const voice = synthesis?.getVoices().find((item) => item.localService && /^en(?:-|$)/i.test(item.lang))
  if (!voice) return
  stopVoice()
  const utterance = new SpeechSynthesisUtterance(word)
  utterance.voice = voice
  utterance.lang = voice.lang
  synthesis.speak(utterance)
}

export function playMarkTone(correct: boolean) {
  if (!window.AudioContext) return
  context ??= new AudioContext()
  const oscillator = context.createOscillator()
  const gain = context.createGain()
  const start = context.currentTime
  oscillator.frequency.setValueAtTime(correct ? 740 : 320, start)
  gain.gain.setValueAtTime(0.08, start)
  gain.gain.exponentialRampToValueAtTime(0.001, start + 0.12)
  oscillator.connect(gain).connect(context.destination)
  oscillator.start(start)
  oscillator.stop(start + 0.12)
}
