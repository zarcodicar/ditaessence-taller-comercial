export const MIN_VOID_REASON = 10;

export function hasDescriptiveVoidReason(reason: string) {
  return (reason.match(/[\p{L}\p{N}]/gu)?.length ?? 0) >= MIN_VOID_REASON;
}
