/** First match wins: Edge and Opera also say Chrome, Chrome also says Safari, iPads say Mac OS X. */
const BROWSERS: [RegExp, string][] = [
  [/Edg(?:e|A|iOS)?\//, 'Edge'],
  [/OPR\//, 'Opera'],
  [/Firefox\/|FxiOS\//, 'Firefox'],
  [/Chrome\/|CriOS\//, 'Chrome'],
  [/Safari\//, 'Safari']
]

const SYSTEMS: [RegExp, string][] = [
  [/iPhone/, 'iPhone'],
  [/iPad/, 'iPad'],
  [/Android/, 'Android'],
  [/Windows/, 'Windows'],
  [/Mac OS X/, 'Mac'],
  [/Linux|CrOS/, 'Linux']
]

/** "Chrome · Windows" from a User-Agent, or null when it says nothing we know. */
export function deviceName(
  userAgent: string | null | undefined
): string | null {
  const names = [BROWSERS, SYSTEMS]
    .map((list) => list.find(([re]) => re.test(userAgent ?? ''))?.[1])
    .filter(Boolean)

  return names.join(' · ') || null
}
