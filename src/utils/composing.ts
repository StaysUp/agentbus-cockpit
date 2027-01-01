// A key pressed while an input method composes (Japanese, Chinese, Korean) is
// the input method's: its Escape drops the candidates and its Enter takes one.
// Safari reports the Enter that ends it as keyCode 229. Every handler of Escape
// or Enter asks this first.
export const composing = (e: KeyboardEvent): boolean => e.isComposing || e.keyCode === 229;
