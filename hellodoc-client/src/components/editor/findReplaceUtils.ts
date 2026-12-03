export interface SearchOptions {
    caseSensitive: boolean
    wholeWord: boolean
    regex: boolean
}

export interface TextMatchRange {
    start: number
    end: number
}

const REGEX_SPECIAL_CHARS = /[.*+?^${}()|[\]\\]/g

/**
 * 根据查询词和匹配选项构造用于全局匹配的正则表达式。
 * 若正则表达式非法，返回 error 信息而不抛出异常。
 */
export function buildSearchRegex(
    term: string,
    options: SearchOptions
): { regex: RegExp | null; error: string | null } {
    if (!term) {
        return { regex: null, error: null }
    }

    const flags = options.caseSensitive ? 'g' : 'gi'
    let pattern = options.regex ? term : term.replace(REGEX_SPECIAL_CHARS, '\\$&')

    if (options.wholeWord) {
        pattern = `\\b(?:${pattern})\\b`
    }

    try {
        const regex = new RegExp(pattern, flags)
        return { regex, error: null }
    } catch (err: any) {
        return {
            regex: null,
            error: err?.message || 'Invalid regular expression',
        }
    }
}

/**
 * 在纯文本中查找所有非空匹配区间。
 * 对零长度匹配（如正则 `a*`）强制推进游标，避免死循环。
 */
export function findMatchesInText(text: string, regex: RegExp | null): TextMatchRange[] {
    if (!regex || !text) {
        return []
    }

    const matches: TextMatchRange[] = []
    regex.lastIndex = 0
    let match: RegExpExecArray | null

    while ((match = regex.exec(text)) !== null) {
        const matchedText = match[0]
        if (matchedText.length === 0) {
            if (regex.lastIndex >= text.length) break
            regex.lastIndex += 1
            continue
        }
        matches.push({
            start: match.index,
            end: match.index + matchedText.length,
        })
    }

    return matches
}

/**
 * 计算替换后的文本内容。
 * 启用正则模式时支持 `$1`、`$2`、`$n`、`$&` 等替换语法。
 */
export function resolveReplacementText(
    matchedSlice: string,
    replaceTerm: string,
    regex: RegExp | null,
    isRegexMode: boolean
): string {
    if (!isRegexMode || !regex) {
        return replaceTerm
    }
    const singleFlags = regex.flags.replace('g', '')
    const singleRegex = new RegExp(regex.source, singleFlags)
    return matchedSlice.replace(singleRegex, replaceTerm)
}

/**
 * 在纯文本中替换单个匹配区间，返回新文本与插入文本长度。
 */
export function replacePlainTextAt(
    text: string,
    match: TextMatchRange,
    replaceTerm: string,
    regex: RegExp | null,
    isRegexMode: boolean
): { nextText: string; insertedLength: number } {
    const slice = text.slice(match.start, match.end)
    const replacement = resolveReplacementText(slice, replaceTerm, regex, isRegexMode)
    const nextText = text.slice(0, match.start) + replacement + text.slice(match.end)
    return {
        nextText,
        insertedLength: replacement.length,
    }
}

/**
 * 在纯文本中从后往前批量替换所有匹配区间，保证索引不偏移。
 */
export function replaceAllPlainText(
    text: string,
    matches: TextMatchRange[],
    replaceTerm: string,
    regex: RegExp | null,
    isRegexMode: boolean
): string {
    if (matches.length === 0) return text
    let result = text
    for (let i = matches.length - 1; i >= 0; i -= 1) {
        const m = matches[i]
        if (!m) continue
        const slice = result.slice(m.start, m.end)
        const replacement = resolveReplacementText(slice, replaceTerm, regex, isRegexMode)
        result = result.slice(0, m.start) + replacement + result.slice(m.end)
    }
    return result
}
