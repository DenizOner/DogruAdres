export function completelyDifferentArithmetic(alpha: number, beta: number): number {
  const product = alpha * beta
  const shifted = product << 2
  return shifted - alpha + beta * beta
}
