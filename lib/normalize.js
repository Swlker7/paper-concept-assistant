/** Text normalization used for concept matching, with an offset map back to the original text. */

const SEGMENTER = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
const DASHES = new Set([
  '-', '\u2010', '\u2011', '\u2012', '\u2013', '\u2014', '\u2015', '\u2212', '\ufe58', '\ufe63', '\uff0d',
])
const WHITESPACE = /^\s$/u
const LETTER = /\p{L}/u
const SOFT_HYPHEN = '\u00ad'

/**
 * Normalize text for matching: NFKC, lowercase, dashes to spaces, soft-hyphen removal,
 * hyphenated line-break joining, and whitespace collapsing.
 * `starts[i]`/`ends[i]` are UTF-16 offsets in the original text for normalized character `i`.
 *
 * @param {string} input
 * @returns {{ text: string, starts: number[], ends: number[] }}
 */
export function normalizeForMatch(input) {
  const original = input == null ? '' : String(input)
  const segments = Array.from(SEGMENTER.segment(original), part => ({ text: part.segment, index: part.index }))

  let text = ''
  const starts = []
  const ends = []
  let pendingStart = -1
  let pendingEnd = -1

  const flushPending = nextChar => {
    if (pendingStart < 0) return
    if (text.length > 0) {
      const previous = text.charAt(text.length - 1)
      // A line break or space between two CJK characters is not a word separator;
      // dropping it lets line-wrapped Chinese/Japanese/Korean phrases still match.
      if (!(isCjk(previous) && isCjk(nextChar))) {
        text += ' '
        starts.push(pendingStart)
        ends.push(pendingEnd)
      }
    }
    pendingStart = -1
    pendingEnd = -1
  }
  const markPending = (start, end) => {
    if (pendingStart < 0) pendingStart = start
    pendingEnd = end
  }
  const emit = (value, start, end) => {
    for (let i = 0; i < value.length; i += 1) {
      starts.push(start)
      ends.push(end)
    }
    text += value
  }

  let i = 0
  while (i < segments.length) {
    const { text: grapheme, index } = segments[i]
    const end = index + grapheme.length

    if (grapheme === SOFT_HYPHEN) {
      i += 1
      continue
    }

    if (DASHES.has(grapheme)) {
      const after = original.slice(end)
      const lineBreak = /^(?:\r\n|\n|\r)[ \t]*/.exec(after)
      if (lineBreak !== null && LETTER.test(after.charAt(lineBreak[0].length))) {
        // A hyphen at the end of a line joins the two halves of a word.
        const skipUntil = end + lineBreak[0].length
        i += 1
        while (i < segments.length && segments[i].index < skipUntil) i += 1
        continue
      }
      markPending(index, end)
      i += 1
      continue
    }

    if (WHITESPACE.test(grapheme)) {
      markPending(index, end)
      i += 1
      continue
    }

    const transformed = grapheme.normalize('NFKC').toLowerCase()
    if (transformed.length === 0) {
      i += 1
      continue
    }
    if (/^\s+$/u.test(transformed)) {
      markPending(index, end)
      i += 1
      continue
    }

    flushPending(transformed.charAt(0))
    emit(transformed, index, end)
    i += 1
  }

  return { text, starts, ends }
}

/** Normalize a term without retaining its offset map. */
export function normalizeTerm(input) {
  return normalizeForMatch(input).text
}

/** Escape a literal string for use inside a RegExp constructor call. */
export function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** True when a character is a Han/Hiragana/Katakana/Hangul letter (no word-boundary check should apply). */
export function isCjk(ch) {
  return /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(ch)
}

/** True when a character is a Unicode letter or number. */
export function isWordLike(ch) {
  return /[\p{L}\p{N}]/u.test(ch)
}
