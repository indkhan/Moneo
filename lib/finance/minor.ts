export function absMinor(value: string | bigint): bigint {
  const minor = BigInt(value), negative = minor < 0n;
  return negative ? -minor : minor;
}
