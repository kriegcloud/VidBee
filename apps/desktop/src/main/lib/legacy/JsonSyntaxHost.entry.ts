/** Supplies the process-native JSON parser and nothing else. */
export const parseNativeJson = (text: string): unknown => JSON.parse(text)
